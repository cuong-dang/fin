import {
  type AnalyticsChartResponse,
  cashFlowQuery,
  categoryTagQuery,
  netWorthQuery,
} from "@fin/schemas";
import { and, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";

import { db, schema } from "../db/index.js";
import { runCashFlow, runCategoryTag, runNetWorth } from "../lib/analytics.js";
import { findOwned } from "../lib/authz.js";

export const analyticsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", app.authenticate);

  /**
   * "Cash flow" chart data. Three directions, nine dimensions:
   *
   * **out**
   *   - outTop: 3 synthetic stacks per period (expense / loan / bill).
   *     Mutually exclusive (CASE order: bill > loan-transfer > expense).
   *   - outExpenses: stacked by category.
   *   - outExpensesByCategory: one category's subcategory breakdown
   *     (requires `categoryId`). With `subcategoryId`, restricted to
   *     that one subcategory (single series).
   *   - outLoans: per loan account. With `loanId`, restricted to one
   *     loan (single series).
   *   - outBills: stacked by bill type (utility / subscription /
   *     other).
   *   - outBillsByType: per-bill stacks within one bill type (requires
   *     `billType`). With `billId`, restricted to one specific bill
   *     (single series).
   *
   * **in**
   *   - inTop: income transactions grouped by income-kind category.
   *   - inByCategory: a single income category broken down by
   *     subcategory (requires `categoryId`). With `subcategoryId`,
   *     restricted to that one subcategory (single series).
   *
   * **net**
   *   - net: one signed value per period (sum of all CASA/CC leg
   *     amounts) → single series feeding Mantine `AreaChart` in split
   *     mode (positive teal, negative red). Internal transfers
   *     (CASA↔CASA, CC payments) cancel because both legs land on
   *     CASA/CC. Loan-account legs are excluded — financed purchases
   *     don't move cash today; their cash impact surfaces later as
   *     loan payments via the `out` direction.
   *
   * Excluded from every dimension: adjustments. The `out` direction
   * additionally excludes CASA→CASA transfers, CC payments, and
   * loan-account expenses (handled by the bucket CASE).
   *
   * Sums use the negative leg for outTop / outLoans / outBills* (cash
   * leaving the source). Drill modes sum line amounts directly so the
   * per-category breakdown is correct for split-line transactions.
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
   *     category's lines. Lines with a null subcategory roll up
   *     under "Other" with id=null.
   *   - `subcategoryId` set (with `categoryId`): leaf — a single
   *     series for that one subcategory.
   *
   * Deleted categories and subcategories count like any other: they're
   * soft-deleted, so their lines remain, and the chart shows them and
   * drills into them.
   *
   * Optional `tagId` filter: a UUID restricts to lines tagged with
   * that tag; the literal `"__none__"` restricts to untagged lines.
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

      if (params.tagIds && params.tagIds.length > 0) {
        for (const id of params.tagIds) {
          if (id === "__none__") continue;
          const tag = await findOwned(schema.tags, id, req.auth.workspaceId);
          if (!tag) return reply.code(400).send({ error: "Tag not found" });
        }
      }

      return runCategoryTag(params, req.auth.workspaceId);
    },
  );

  /**
   * Net worth chart data. For each period in the window, returns the
   * cumulative balance (running sum of leg amounts up to and including
   * the end of that period), split into Assets (checking/savings) and
   * Liabilities (credit_card + loan). Liabilities surface as negative
   * values — Recharts' stacked area splits them below zero.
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
