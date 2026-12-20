import { getCategoryTag } from "@/lib/endpoints";
import {
  isStringArray,
  oneOf,
  usePersistedState,
} from "@/lib/use-persisted-state";

import type { CategoryChartDirection, Granularity } from "@fin/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { type DrillSeg, resolveDrill } from "./category-tag-drill";
import { useChartCategories } from "./use-chart-categories";
import { useChartFilters } from "./use-chart-filters";

export const DIRECTION_LABEL: Record<CategoryChartDirection, string> = {
  expense: "Expense",
  income: "Income",
};

export const DIRECTION_OPTIONS: {
  value: CategoryChartDirection;
  label: string;
}[] = [
  { value: "expense", label: DIRECTION_LABEL.expense },
  { value: "income", label: DIRECTION_LABEL.income },
];

/** A saved drill: a category id, then optionally one subcategory id. */
function isDrillPath(v: unknown): v is string[] {
  return isStringArray(v) && v.length <= 2;
}

/**
 * Toolbar + drill state shared by the two "By category & tag" charts
 * (period and trend). Each chart mounts its own copy under its own
 * localStorage prefix, so the charts filter independently while the
 * filter semantics stay identical by construction.
 *
 * Direction, the drill and the filters all persist across reloads.
 */
export function useCategoryTagState(persistPrefix: string) {
  const [direction, setDirection] = usePersistedState<CategoryChartDirection>(
    `${persistPrefix}.direction`,
    "expense",
    oneOf(["expense", "income"]),
  );

  // The drill is saved as ids only. `resolveDrill` turns them into the
  // drill using all of the workspace's categories, deleted ones too
  // (their lines still count here), so names are current. A level
  // drops off when its id isn't one of the workspace's, as with a
  // drill saved under another account in the same browser, or names a
  // category without subcategories. Until the list loads, a saved
  // drill is pending and the chart waits, rather than loading the top
  // level first.
  const [drillPath, setDrillPath] = usePersistedState<string[]>(
    `${persistPrefix}.drill`,
    [],
    isDrillPath,
  );
  const categoriesQ = useChartCategories();
  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const drillPending = drillPath.length > 0 && categoriesQ.isPending;
  const drill = useMemo(
    () => resolveDrill(drillPath, categories, direction),
    [drillPath, categories, direction],
  );

  const filters = useChartFilters(persistPrefix, direction);

  const drillInto = (seg: DrillSeg) =>
    setDrillPath([...drill.map((s) => s.id), seg.id]);
  /** depth=0 resets drill; depth=N keeps the first N segments. */
  const popTo = (depth: number) =>
    setDrillPath(drill.slice(0, depth).map((s) => s.id));

  const categorySeg = drill.find((s) => s.kind === "category");
  const subcategorySeg = drill.find((s) => s.kind === "subcategory");

  // Direction change resets the drill: each kind has its own
  // categories. The filters stay, since they hold both kinds' rows.
  const onDirectionChange = (next: CategoryChartDirection) => {
    setDirection(next);
    setDrillPath([]);
  };

  return {
    direction,
    drill,
    /** The categories to drill by (`drillableItems`). */
    categories,
    // A saved drill or filter is waiting for its list, so the chart
    // holds its fetch and shows Loading.
    pending: drillPending || filters.pending,
    drillInto,
    popTo,
    filters,
    categorySeg,
    subcategorySeg,
    onDirectionChange,
  };
}

export type CategoryTagState = ReturnType<typeof useCategoryTagState>;

/**
 * Chart data for the current filter/drill state. Both charts derive
 * their query from the same state shape and key structure; they fetch
 * separately because their windows differ (current period vs trailing
 * trend window).
 */
export function useCategoryTagQuery(
  state: CategoryTagState,
  base: {
    granularity: Granularity;
    start: string;
    end: string;
    currency: string;
  },
) {
  const { direction, pending, categorySeg, subcategorySeg, filters } = state;
  const query = {
    ...base,
    ...filters.query,
    direction,
    ...(categorySeg && { categoryId: categorySeg.id }),
    ...(subcategorySeg && { subcategoryId: subcategorySeg.id }),
  };
  return useQuery({
    queryKey: ["category-tag", query],
    queryFn: () => getCategoryTag(query),
    enabled: !!base.currency && !filters.isEmpty && !pending,
  });
}
