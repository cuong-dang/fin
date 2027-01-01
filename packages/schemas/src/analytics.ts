import { z } from "zod";

import { billType } from "./bills.js";
import { currencyField, dateString, optionalUuid } from "./common.js";

export const granularity = z.enum(["daily", "weekly", "monthly", "yearly"]);
export type Granularity = z.infer<typeof granularity>;

/**
 * Fields every analytics chart accepts on the wire: window + currency.
 * Each chart's query schema extends this with its own filter axes.
 * File-private — the chart-specific schemas below are the public API.
 */
const baseChartQuery = z.object({
  granularity,
  start: dateString,
  end: dateString,
  currency: currencyField,
});

/**
 * Multi-value query param. Fastify's querystring parser returns a
 * string for `?k=a` and an array for `?k=a&k=b`. Lift the singular
 * form into a one-element array so callers can rely on `string[]`.
 */
const queryArray = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess(
    (v) =>
      v === undefined || v === null ? undefined : Array.isArray(v) ? v : [v],
    z.array(item),
  );

// ─── Made-up rows ─────────────────────────────────────────────────────────

// The rows the charts make up for money with no real category,
// subcategory or tag to go under. Their names are in parentheses, so
// none reads as a real one of the same name, such as a category called
// "Loan principal".

/** The tag filter's value for lines with no tags. Not a chart item. */
export const UNTAGGED = { id: "__none__", name: "(Untagged)" } as const;

/** Cash flow's out: what payments to a loan put toward its balance. */
export const LOAN_PRINCIPAL = {
  id: "loanPrincipal",
  name: "(Loan principal)",
} as const satisfies ChartItem;

/** Cash flow's in: money moved from a loan into an everyday account. */
export const LOAN_DISBURSEMENTS = {
  id: "loanDisbursements",
  name: "(Loan disbursements)",
} as const satisfies ChartItem;

/**
 * Cash flow's out: money moved from an everyday account into a
 * set-aside, less money moved back.
 */
export const SET_ASIDES = {
  id: "setAsides",
  name: "(Set-aside)",
} as const satisfies ChartItem;

/**
 * The lines with no subcategory, in a category that has some. Each
 * category has its own row (`noSubcategory`), so the filter can hide
 * one's without the others'.
 */
export const NO_SUBCATEGORY = {
  /** A row's id is its category's, then this. */
  idSuffix: ":none",
  name: "(No subcategory)",
} as const;

/** The category's `NO_SUBCATEGORY` row. */
export const noSubcategory = (categoryId: string): ChartItem => ({
  id: `${categoryId}${NO_SUBCATEGORY.idSuffix}`,
  name: NO_SUBCATEGORY.name,
});

// ─── Chart filters ────────────────────────────────────────────────────────

/**
 * The filters Cash flow, Cash flow pace and By category & tag share.
 * They apply at every drill level.
 *
 * - `hiddenIds`: the rows of the filter's tree left unchecked. A
 *   category's id takes out its lines, a subcategory's its own, and a
 *   `noSubcategory` row's the category's lines with none. On cash flow,
 *   the other made-up rows' (`LOAN_PRINCIPAL`, `LOAN_DISBURSEMENTS`,
 *   `SET_ASIDES`) take out the transfers they stand for. An id the
 *   chart has no money under changes nothing.
 * - `tagIds`: the lines to keep, by tag. Omitted keeps every line; a
 *   list keeps the lines with any of its tags, and with `UNTAGGED.id`
 *   the lines with none. An empty list keeps nothing. A transfer to or
 *   from a loan or set-aside has no lines, and counts as untagged.
 */
const chartFilters = z.object({
  hiddenIds: queryArray(
    z.union([
      z.uuid(),
      z.templateLiteral([z.uuid(), NO_SUBCATEGORY.idSuffix]),
      z.enum([LOAN_PRINCIPAL.id, LOAN_DISBURSEMENTS.id, SET_ASIDES.id]),
    ]),
  ).optional(),
  tagIds: queryArray(z.union([z.uuid(), z.literal(UNTAGGED.id)])).optional(),
});
export type ChartFilters = z.infer<typeof chartFilters>;

// ─── Cash flow (out / in / net) ───────────────────────────────────────────

/**
 * Self-describing dimension keys. The prefix encodes the direction so
 * the server can switch on `dimension` alone — no separate direction
 * field on the wire. The naming convention `out<Thing>By<Filter>` =
 * "drilled into one `<Filter>` value, broken down by `<Thing>`".
 */
export const cashFlowDimension = z.enum([
  // direction=out
  "outTop", // the 4 OUT_STACKS
  "outExpenses", // the expense stack, by category
  "outExpensesByCategory", // one category → subcategory stack (requires categoryId; with subcategoryId → single series)
  "outLoans", // per-loan stacks (with loanId → single series)
  "outSetAsides", // per-set-aside stacks (with setAsideId → single series)
  "outBills", // 3 stacks: utility / subscription / other
  "outBillsByType", // one bill type → per-bill stack (requires billType; with billId → single series)
  // direction=in
  "inTop", // all of in by category, plus LOAN_DISBURSEMENTS
  "inByCategory", // one category → subcategory stack (requires categoryId; with subcategoryId → single series)
  // direction=net
  // Per period: `in` (positive sums), `out` (signed negative) and their
  // sum, `net`. The client renders in and out as diverging bars and net
  // as a line.
  "net",
]);
export type CashFlowDimension = z.infer<typeof cashFlowDimension>;

/**
 * Out's four stacks at the top of Cash flow, `outTop`'s items:
 *
 * - Spending: out's lines that aren't bill charges, a loan payment's
 *   interest and fees included. Not "Expense", which By category & tag
 *   uses for every expense, bills included.
 * - Loan: the principal of loan payments.
 * - Bill: bill charges, less their refunds.
 * - Set-aside: money moved into set-asides, less money moved back.
 *
 * No parentheses, unlike the made-up rows: these never sit among
 * categories.
 */
export const OUT_STACKS = [
  { id: "expense", name: "Spending" },
  { id: "loan", name: "Loan" },
  { id: "bill", name: "Bill" },
  { id: "setAside", name: "Set-aside" },
] as const satisfies readonly ChartItem[];
export type OutStack = (typeof OUT_STACKS)[number]["id"];

/**
 * "Cash flow" chart: money leaving and entering the user's pocket each
 * period. Only legs on checking/savings and credit-card accounts, the
 * everyday accounts, count.
 *
 * Out and in mirror each other. Each is its categories plus a made-up
 * row for each kind of money with no category, and each adds up to
 * its bar in `net`:
 *
 *   out = expense categories + (Loan principal) + (Set-aside)
 *   in  = income categories  + (Loan disbursements)
 *
 * - Expense categories: expenses and bill charges paid from an
 *   everyday account, less their refunds, and the lines of a transfer
 *   from one, such as a loan payment's interest and fees.
 * - (Loan principal), `LOAN_PRINCIPAL`: the rest of each payment from
 *   an everyday account to a loan.
 * - (Set-aside), `SET_ASIDES`: money moved from an everyday account
 *   into a set-aside, less money moved back. Money set aside is spoken
 *   for, so it counts as out when it goes in. Moving it back undoes
 *   that rather than counting as in, so a round trip cancels out, and
 *   a period where more came back than went in has it negative.
 * - Income categories: income landing on an everyday account.
 * - (Loan disbursements), `LOAN_DISBURSEMENTS`: money moved from a
 *   loan into an everyday account.
 *
 * These are the rows of the filter's tree (`chartFilters`): every
 * entry goes under one, so hiding a row takes exactly its money out of
 * every view, and hiding them all leaves nothing. `inTop` returns in
 * by these rows; `outTop` splits out into `OUT_STACKS`.
 *
 * Counted nowhere: the rest of a transfer between everyday accounts (a
 * card payment has no lines: card purchases count when they're made),
 * anything only on a loan account (a purchase charged to a loan counts
 * as it's paid off) or a set-aside (spending from one, such as escrow
 * paying the tax, counted as the money went in, and its income stays
 * set aside), transfers between those two kinds of account,
 * adjustments and pending transactions.
 *
 * `net` returns `in`, `out` (signed negative) and their sum, `net`.
 */
export const cashFlowQuery = baseChartQuery.extend({
  ...chartFilters.shape,
  dimension: cashFlowDimension,
  // Drill filters. The client only sends each one with its compatible
  // dimension; the server treats illegal combos as a no-op.
  // - categoryId     : required for `outExpensesByCategory` and `inByCategory`; a category with subcategories.
  // - subcategoryId  : restricts the above to one subcategory (leaf, single series).
  // - billType       : required for `outBillsByType`.
  // - billId         : restricts `outBillsByType` to one specific bill (leaf, single series).
  // - loanId         : restricts `outLoans` to one specific loan (leaf, single series).
  // - setAsideId     : restricts `outSetAsides` to one set-aside (leaf, single series).
  categoryId: optionalUuid,
  subcategoryId: optionalUuid,
  billType: billType.optional(),
  billId: optionalUuid,
  loanId: optionalUuid,
  setAsideId: optionalUuid,
});
export type CashFlowQuery = z.infer<typeof cashFlowQuery>;

// ─── By category & tag ────────────────────────────────────────────────────

/**
 * Direction of the by-category-&-tag chart. Drives both the
 * server-side `categories.kind` filter and the client title /
 * defaults.
 */
export const categoryChartDirection = z.enum(["expense", "income"]);
export type CategoryChartDirection = z.infer<typeof categoryChartDirection>;

/**
 * Request shape for the by-category-&-tag chart. Client computes the
 * range — typically a granularity-appropriate trailing window (e.g.,
 * 12 months for `monthly`) — and the server bucket-sums lines into
 * those periods, grouped by category.
 *
 * Drill levels mirror cash-flow's category branch:
 *   - top              → stacked by category (of the chosen kind).
 *   - `categoryId` set → drilled into one category with
 *     subcategories, stacked by them, plus its `noSubcategory` row.
 *   - `subcategoryId` set (along with `categoryId`) → leaf: a single
 *     series for that one subcategory.
 *
 * The chart filters (`chartFilters`) narrow the lines at every level.
 */
export const categoryTagQuery = baseChartQuery.extend({
  ...chartFilters.shape,
  direction: categoryChartDirection.default("expense"),
  categoryId: optionalUuid,
  subcategoryId: optionalUuid,
});
export type CategoryTagQuery = z.infer<typeof categoryTagQuery>;

// ─── Net worth ────────────────────────────────────────────────────────────

/**
 * Cumulative balance across all active accounts, split into Assets
 * (checking/savings + set_aside) and Liabilities (credit_card + loan,
 * signed negative). One value per period at the period's right edge —
 * `SUM(legs.amount)` for that bucket up to and including that period,
 * excluding pending transactions (refunds included) and counting a
 * refund on its original's date. Adjustments are *included* (they
 * represent real balance changes) and same-currency transfers / CC
 * payments naturally net to zero (both legs land on the user's
 * accounts).
 */
export const netWorthQuery = baseChartQuery;
export type NetWorthQuery = z.infer<typeof netWorthQuery>;

// ─── Shared response shapes ───────────────────────────────────────────────
/**
 * Common response shape across all analytics chart endpoints. The
 * server filters and groups differently per chart, but the wire shape
 * is the same so a single Mantine `<AreaChart>` can consume it
 * generically (`buckets` → `data`, `items` → `series`).
 */
export type AnalyticsChartResponse = {
  currency: string;
  items: ChartItem[];
  buckets: ChartBucket[];
};

/**
 * One series in the chart (a stacked area + a legend chip). Used by
 * every analytics chart.
 *
 * - `id`   — wire key. Doubles as the column name on each
 *   `ChartBucket`, so the client reads its values via `bucket[id]`,
 *   and as Mantine's `series.name` (its internal data-key). A made-up
 *   row, such as `LOAN_PRINCIPAL`, has one too.
 * - `name` — display label shown in the legend and tooltip. Mantine's
 *   `series.label`. May be the same string as `id` when the server's
 *   group key is already user-readable (e.g., bill type "utility");
 *   the client may remap to a friendlier label via `displayItemName`.
 */
export type ChartItem = {
  id: string;
  name: string;
};

/**
 * One row of chart data — the value of every series at a single
 * period. Each `ChartItem.id` becomes a property on this object,
 * whose value is the series' sum for that period in major currency
 * units (the chart consumes plain numbers, not bigint strings).
 *
 * `period` is a granularity-shaped label produced by Postgres
 * `to_char`: "2026-04-28" daily, "Apr 26" weekly (Sun-starting),
 * "2026-04" monthly, "2026" yearly. The client passes this string
 * straight through as the chart's X-axis category.
 *
 * Why `number | string` in the index signature: TS can't express
 * "every key except `period` is a number" — `{ period: string } &
 * Record<string, number>` collapses to `never` for `period`. The
 * `string` half of the union exists solely to accommodate `period`;
 * every other key is a `number` at runtime.
 */
export type ChartBucket = {
  period: string;
} & Record<string, number | string>;
