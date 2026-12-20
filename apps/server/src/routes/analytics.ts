import {
  type AnalyticsChartResponse,
  cashFlowQuery,
  categoryTagQuery,
  netWorthQuery,
  UNTAGGED,
} from "@fin/schemas";
import { and, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";

import { db, schema } from "../db/index.js";
import { runCashFlow, runCategoryTag, runNetWorth } from "../lib/analytics.js";
import { findOwned } from "../lib/authz.js";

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
   *   - outCategories: all of out by category, plus the principal of
   *     loan payments and the set-asides as one item each. Adds up to
   *     net's `out`.
   *   - outExpenses: the expense stack, by category.
   *   - outExpensesByCategory: one category's subcategory breakdown
   *     (requires `categoryId`). With `subcategoryId`, restricted to
   *     that one subcategory (single series).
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
   *   - inByCategory: a single income category broken down by
   *     subcategory (requires `categoryId`). With `subcategoryId`,
   *     restricted to that one subcategory (single series).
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

    if (params.accountGroupIds && params.accountGroupIds.length > 0) {
      // Verify each selected group is workspace-owned. Reject the
      // whole request on the first miss — partial filtering would
      // silently drop the unowned IDs and confuse the caller.
      for (const id of params.accountGroupIds) {
        const group = await findOwned(
          schema.accountGroups,
          id,
          req.auth.workspaceId,
        );
        if (!group) {
          return reply.code(404).send({ error: "Account group not found" });
        }
      }
    }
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
   *   - `categoryId` set: GROUP BY subcategory, filtered to that
   *     category's lines. Lines with no subcategory roll up under
   *     `NO_SUBCATEGORY`.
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
        // Not `findOwned`, which skips deleted rows: a deleted category
        // can be drilled into too (see above).
        const [cat] = await db
          .select({ kind: schema.categories.kind })
          .from(schema.categories)
          .where(
            and(
              eq(schema.categories.id, params.categoryId),
              eq(schema.categories.workspaceId, req.auth.workspaceId),
            ),
          );
        if (!cat) {
          return reply.code(400).send({ error: "Category not found" });
        }
        if (cat.kind !== params.direction) {
          return reply.code(400).send({
            error: `Category must be ${params.direction}-kind`,
          });
        }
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
