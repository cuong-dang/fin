import {
  type AnalyticsChartResponse,
  type CashFlowDimension,
  cashFlowQuery,
  type CategoryKind,
  categoryTagQuery,
  netWorthQuery,
  UNTAGGED,
} from "@fin/schemas";
import { and, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";

import { db, schema } from "../db/index.js";
import { runCashFlow, runCategoryTag, runNetWorth } from "../lib/analytics.js";
import { findOwned } from "../lib/authz.js";
import { HttpError } from "../lib/http-error.js";

/**
 * Refuses a drill into a category the chart can't drill into. It must
 * be the workspace's, deleted ones too (their lines still count), of
 * `kind`, and have subcategories: without any, there's nothing under it
 * to show. A drilled subcategory must be one of them.
 */
async function checkDrill(
  drill: {
    categoryId?: string | undefined;
    subcategoryId?: string | undefined;
  },
  kind: CategoryKind,
  workspaceId: string,
): Promise<void> {
  if (!drill.categoryId) {
    throw new HttpError(400, "categoryId required for drilling");
  }
  // Not `findOwned`, which skips deleted rows.
  const [category] = await db
    .select({ kind: schema.categories.kind })
    .from(schema.categories)
    .where(
      and(
        eq(schema.categories.id, drill.categoryId),
        eq(schema.categories.workspaceId, workspaceId),
      ),
    );
  if (!category) throw new HttpError(400, "Category not found");
  if (category.kind !== kind) {
    throw new HttpError(400, `Category must be ${kind}-kind`);
  }
  const subcategories = await db
    .select({ id: schema.subcategories.id })
    .from(schema.subcategories)
    .where(eq(schema.subcategories.categoryId, drill.categoryId));
  if (subcategories.length === 0) {
    throw new HttpError(400, "Category has no subcategories to drill into");
  }
  if (
    drill.subcategoryId &&
    !subcategories.some((s) => s.id === drill.subcategoryId)
  ) {
    throw new HttpError(400, "Subcategory not found");
  }
}

/** The kind of category each of cash flow's drills goes into. */
const CASH_FLOW_DRILL_KIND: Partial<Record<CashFlowDimension, CategoryKind>> = {
  outExpensesByCategory: "expense",
  inByCategory: "income",
};

/** False if the tag filter names a tag the workspace doesn't have. */
async function tagsOwned(
  tagIds: readonly string[] | undefined,
  workspaceId: string,
): Promise<boolean> {
  for (const id of tagIds ?? []) {
    if (id === UNTAGGED.id) continue;
    if (!(await findOwned(schema.tags, id, workspaceId))) return false;
  }
  return true;
}

export const analyticsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", app.authenticate);

  /**
   * "Cash flow" chart data. Three directions, eleven dimensions. What
   * each direction counts, and how out and in add up to net, is on
   * `cashFlowQuery` in @fin/schemas.
   *
   * **out**
   *   - outTop: 4 stacks per period: expense, loan (the principal of
   *     loan payments), bill and set-aside (money moved into
   *     set-asides, less money moved back).
   *   - outExpenses: the expense stack, by category.
   *   - outExpensesByCategory: one category's subcategory breakdown
   *     (requires `categoryId`, a category with subcategories), lines
   *     with none under a made-up item. With `subcategoryId`,
   *     restricted to that one subcategory (single series).
   *   - outLoans: the loan stack, per loan account. With `loanId`,
   *     restricted to one loan (single series).
   *   - outSetAsides: the set-aside stack, per set-aside. With
   *     `setAsideId`, restricted to one set-aside (single series).
   *   - outBills: stacked by bill type (utility / subscription /
   *     other).
   *   - outBillsByType: per-bill stacks within one bill type (requires
   *     `billType`). With `billId`, restricted to one specific bill
   *     (single series).
   *
   * **in**
   *   - inTop: all of in by income category, plus loan disbursements
   *     as one item. Adds up to net's `in`.
   *   - inByCategory: a single income category broken down the same
   *     way (requires `categoryId`, a category with subcategories).
   *     With `subcategoryId`, restricted to that one subcategory
   *     (single series).
   *
   * **net**
   *   - net: per period, `in`, `out` (signed negative) and their sum,
   *     `net`.
   *
   * Every dimension reads one list of entries, `cashFlowEntries` in
   * lib/analytics.ts: the lines, and the transfers to and from loans
   * and set-asides, that move money on checking/savings and
   * credit-card accounts, through the chart filters (`hiddenIds`,
   * `tagIds`).
   */
  app.get("/cash-flow", async (req, reply): Promise<AnalyticsChartResponse> => {
    const params = cashFlowQuery.parse(req.query);
    const drillKind = CASH_FLOW_DRILL_KIND[params.dimension];
    if (drillKind) await checkDrill(params, drillKind, req.auth.workspaceId);
    if (!(await tagsOwned(params.tagIds, req.auth.workspaceId))) {
      return reply.code(400).send({ error: "Tag not found" });
    }
    return runCashFlow(params, req.auth.workspaceId);
  });

  /**
   * By-category-&-tag chart data. Sums `transaction_lines.amount` by
   * truncated period, filtered to one currency. Adjustments have no
   * lines by design (see AGENTS.md) and are excluded structurally by
   * the line-driven join.
   *
   * Drill levels (mirrors cash-flow's category branch):
   *   - default: GROUP BY category — stacks are top-level categories
   *     of the chosen `direction` (expense or income).
   *   - `categoryId` set, a category with subcategories: GROUP BY
   *     subcategory, filtered to that category's lines. Lines with no
   *     subcategory go under a made-up item.
   *   - `subcategoryId` set (with `categoryId`): leaf — a single
   *     series for that one subcategory.
   *
   * Deleted categories and subcategories count like any other: they're
   * soft-deleted, so their lines remain, and the chart shows them and
   * drills into them.
   *
   * The chart filters, `hiddenIds` and `tagIds`, narrow the lines at
   * every level.
   *
   * Buckets use ids as keys (not names) so the client can robustly
   * track stacks even if names contain special chars.
   */
  app.get(
    "/category-tag",
    async (req, reply): Promise<AnalyticsChartResponse> => {
      const params = categoryTagQuery.parse(req.query);
      if (params.categoryId) {
        await checkDrill(params, params.direction, req.auth.workspaceId);
      }
      if (!(await tagsOwned(params.tagIds, req.auth.workspaceId))) {
        return reply.code(400).send({ error: "Tag not found" });
      }

      return runCategoryTag(params, req.auth.workspaceId);
    },
  );

  /**
   * Net worth chart data. For each period in the window, returns the
   * cumulative balance (running sum of leg amounts up to and including
   * the end of that period), split into Assets (checking/savings and
   * set-asides) and Liabilities (credit_card + loan). Liabilities
   * surface as negative values — Recharts' stacked area splits them
   * below zero.
   *
   * Active accounts only. Excludes pending transactions (`date IS NULL`),
   * refunds included, until they post. A posted refund counts on its
   * original's date, so net worth doesn't dip and rebound for it.
   * Adjustments are *included* (real balance changes). Same-currency
   * transfers / CC payments / loan payments naturally net to 0 because
   * both legs land on the user's accounts.
   *
   * The query: a CTE pipeline that (1) labels each leg with its bucket,
   * (2) generates every period in the window via `generate_series` so
   * gaps render as flat segments, (3) computes an anchor balance per
   * bucket from legs *before* the window, (4) sums per-period deltas,
   * and (5) emits the running cumulative via a window function on top
   * of the anchor.
   */
  app.get("/net-worth", async (req): Promise<AnalyticsChartResponse> => {
    const params = netWorthQuery.parse(req.query);
    return runNetWorth(params, req.auth.workspaceId);
  });
};
