import {
  type BillType,
  type CashFlowQuery,
  type CategoryWithSubs,
  type ChartFilters,
  type ChartItem,
  type Granularity,
  OUT_STACKS,
  type OutStack,
} from "@fin/schemas";

import { canDrillInto } from "./category-tag-drill";

// ─── Types ────────────────────────────────────────────────────────────────

export type Direction = "out" | "in" | "net";

export type DrillSegment =
  | { kind: "bucket"; id: OutStack }
  | { kind: "category"; id: string; label: string }
  | { kind: "subcategory"; id: string; label: string }
  | { kind: "billType"; id: BillType }
  | { kind: "loanEntity"; id: string; label: string }
  | { kind: "setAsideEntity"; id: string; label: string }
  | { kind: "billEntity"; id: string; label: string };

export type ChartState = {
  direction: Direction;
  drill: DrillSegment[];
};

// ─── Labels ───────────────────────────────────────────────────────────────

export const DIRECTION_LABEL: Record<Direction, string> = {
  out: "Out",
  in: "In",
  net: "Net",
};

function isBucket(id: string): id is OutStack {
  return OUT_STACKS.some((s) => s.id === id);
}

function stackName(id: OutStack): string {
  const stack = OUT_STACKS.find((s) => s.id === id);
  if (!stack) throw new Error(`Invariant: ${id} is one of OUT_STACKS`);
  return stack.name;
}

const BILL_TYPE_LABEL: Record<BillType, string> = {
  utility: "Utility",
  subscription: "Subscription",
  other: "Other",
};

/** Label for a single breadcrumb crumb. */
export function crumbLabel(seg: DrillSegment): string {
  switch (seg.kind) {
    case "bucket":
      return stackName(seg.id);
    case "billType":
      return BILL_TYPE_LABEL[seg.id];
    case "category":
    case "subcategory":
    case "loanEntity":
    case "setAsideEntity":
    case "billEntity":
      return seg.label;
  }
}

/**
 * Display name for a server-returned ChartItem, given the current
 * drill state. Maps the bill types' raw ids (e.g., "utility") to
 * labels under Out › Bill, where the server returns the enum value as
 * both id and name. Everything else uses the server-provided name
 * verbatim.
 */
export function displayItemName(state: ChartState, item: ChartItem): string {
  const { direction, drill } = state;
  const bucket = drill[0];
  if (
    direction === "out" &&
    drill.length === 1 &&
    bucket?.kind === "bucket" &&
    bucket.id === "bill"
  ) {
    return BILL_TYPE_LABEL[item.id as BillType] ?? item.name;
  }
  return item.name;
}

// ─── State transitions ────────────────────────────────────────────────────

/** Pop the drill back to a given depth (0 = root). */
export function popToDepth(state: ChartState, depth: number): ChartState {
  if (depth >= state.drill.length) return state;
  return { ...state, drill: state.drill.slice(0, depth) };
}

/** Append a new drill segment. */
export function appendSegment(
  state: ChartState,
  seg: DrillSegment,
): ChartState {
  return { ...state, drill: [...state.drill, seg] };
}

// ─── Server-query mapping ────────────────────────────────────────────────

/**
 * Map a (direction, drill) state plus the toolbar's shared
 * granularity/range/currency and the chart's filters into the server's
 * `CashFlowQuery`. The server's `dimension` and drill params are
 * derived deterministically from the drill path; the filters apply at
 * every dimension.
 */
export function stateToQuery(
  state: ChartState,
  common: {
    granularity: Granularity;
    start: string;
    end: string;
    currency: string;
  } & ChartFilters,
): CashFlowQuery {
  const { direction, drill } = state;

  if (direction === "net") return { ...common, dimension: "net" };

  if (direction === "in") {
    const cat = drill.find((s) => s.kind === "category");
    if (cat && cat.kind === "category") {
      const sub = drill.find((s) => s.kind === "subcategory");
      return {
        ...common,
        dimension: "inByCategory",
        categoryId: cat.id,
        ...(sub && sub.kind === "subcategory" && { subcategoryId: sub.id }),
      };
    }
    return { ...common, dimension: "inTop" };
  }

  // direction === "out"
  const bucket = drill[0];
  if (!bucket || bucket.kind !== "bucket") {
    return { ...common, dimension: "outTop" };
  }

  if (bucket.id === "expense") {
    const cat = drill[1];
    if (cat && cat.kind === "category") {
      const sub = drill[2];
      return {
        ...common,
        dimension: "outExpensesByCategory",
        categoryId: cat.id,
        ...(sub && sub.kind === "subcategory" && { subcategoryId: sub.id }),
      };
    }
    return { ...common, dimension: "outExpenses" };
  }

  if (bucket.id === "loan") {
    const entity = drill[1];
    if (entity && entity.kind === "loanEntity") {
      return { ...common, dimension: "outLoans", loanId: entity.id };
    }
    return { ...common, dimension: "outLoans" };
  }

  if (bucket.id === "setAside") {
    const entity = drill[1];
    if (entity && entity.kind === "setAsideEntity") {
      return { ...common, dimension: "outSetAsides", setAsideId: entity.id };
    }
    return { ...common, dimension: "outSetAsides" };
  }

  // bucket.id === "bill"
  const typeSeg = drill[1];
  if (!typeSeg || typeSeg.kind !== "billType") {
    return { ...common, dimension: "outBills" };
  }
  const entity = drill[2];
  if (entity && entity.kind === "billEntity") {
    return {
      ...common,
      dimension: "outBillsByType",
      billType: typeSeg.id,
      billId: entity.id,
    };
  }
  return { ...common, dimension: "outBillsByType", billType: typeSeg.id };
}

// ─── Drill interpretation ─────────────────────────────────────────────────

/**
 * Given the current state and a server-returned ChartItem, return the
 * DrillSegment that "drilling into" that item would produce, or null
 * if the item isn't drillable: already at a leaf, or, where the drill
 * goes by category, not one of `categories` with subcategories
 * (`canDrillInto`), such as a made-up row.
 */
export function interpretItem(
  state: ChartState,
  item: ChartItem,
  categories: readonly CategoryWithSubs[],
): DrillSegment | null {
  if (isLeaf(state)) return null;

  const { direction, drill } = state;
  const category = (): DrillSegment | null =>
    canDrillInto(categories, item.id)
      ? { kind: "category", id: item.id, label: item.name }
      : null;

  if (direction === "in") {
    if (drill.length === 0) return category();
    if (drill.length === 1 && drill[0]?.kind === "category") {
      return { kind: "subcategory", id: item.id, label: item.name };
    }
    return null;
  }

  if (direction === "out") {
    if (drill.length === 0) {
      return isBucket(item.id) ? { kind: "bucket", id: item.id } : null;
    }
    const bucket = drill[0];
    if (bucket?.kind !== "bucket") return null;

    if (bucket.id === "expense") {
      if (drill.length === 1) return category();
      if (drill.length === 2 && drill[1]?.kind === "category") {
        return { kind: "subcategory", id: item.id, label: item.name };
      }
      return null;
    }
    if (bucket.id === "loan") {
      if (drill.length === 1) {
        return { kind: "loanEntity", id: item.id, label: item.name };
      }
      return null;
    }
    if (bucket.id === "setAside") {
      if (drill.length === 1) {
        return { kind: "setAsideEntity", id: item.id, label: item.name };
      }
      return null;
    }
    if (bucket.id === "bill") {
      if (drill.length === 1) {
        if (
          item.id === "utility" ||
          item.id === "subscription" ||
          item.id === "other"
        ) {
          return { kind: "billType", id: item.id };
        }
        return null;
      }
      if (drill.length === 2) {
        return { kind: "billEntity", id: item.id, label: item.name };
      }
      return null;
    }
  }

  return null;
}

/** True when the current state has no further drillable level. */
export function isLeaf(state: ChartState): boolean {
  const { direction, drill } = state;
  if (direction === "net") return true;
  if (direction === "in") {
    return drill.some((s) => s.kind === "subcategory");
  }
  // direction === "out"
  if (drill.length === 0) return false;
  const bucket = drill[0];
  if (bucket?.kind !== "bucket") return true;
  if (bucket.id === "expense") {
    return drill.some((s) => s.kind === "subcategory");
  }
  if (bucket.id === "loan") return drill.some((s) => s.kind === "loanEntity");
  if (bucket.id === "setAside") {
    return drill.some((s) => s.kind === "setAsideEntity");
  }
  if (bucket.id === "bill") return drill.some((s) => s.kind === "billEntity");
  return true;
}
