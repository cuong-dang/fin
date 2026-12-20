/**
 * Analytics queries follow a three-step recipe:
 *
 *   1. `build*Context(params, workspaceId)` precomputes the SQL
 *      fragments shared by every per-chart query (date truncation,
 *      period label, amount sums).
 *   2. A `handle*` function takes that context and runs the
 *      dimension-specific Drizzle query (or raw CTE for net-worth),
 *      returning raw `Row[]` aggregates.
 *   3. `shapeResponse(rows, currency, opts?)` pivots the rows into the
 *      wire shape (`AnalyticsChartResponse`): periods → buckets,
 *      group keys → items, minor-unit sums → major-unit numbers.
 *
 * Cash-flow uses a handler map (`CASH_FLOW_HANDLERS`) keyed by
 * `dimension`; by-category-&-tag and net-worth each have a single
 * dedicated handler.
 *
 * The route layer never touches the internals — each chart exposes
 * one `run*(params, workspaceId): AnalyticsChartResponse` entry
 * point. Routes validate workspace-owned references first (e.g.,
 * `accountGroupId`) and then call the entry point.
 */

import type {
  AnalyticsChartResponse,
  CashFlowDimension,
  CashFlowQuery,
  CategoryTagQuery,
  NetWorthQuery,
} from "@fin/schemas";
import {
  type ChartBucket,
  type ChartItem,
  type Granularity,
  LOAN_DISBURSEMENTS,
  LOAN_PRINCIPAL,
  NO_SUBCATEGORY,
  SET_ASIDES,
  UNTAGGED,
} from "@fin/schemas";
import {
  aliasedTable,
  and,
  between,
  eq,
  inArray,
  ne,
  type SQL,
  sql,
  type SQLWrapper,
} from "drizzle-orm";

import { db, schema } from "../db/index.js";
import {
  effectiveDate,
  effectiveDateExpr,
  originalTx,
} from "./effective-date.js";

// ─── Helpers ───────────────────────────────────────────────────────────────

/**
 * Postgres `date_trunc` unit per granularity. Daily uses no truncation
 * (we just take the date column) and gets a trailing-30-day default
 * window from the client; the others bucket appropriately.
 *
 * `weekly` is a special case — `date_trunc('week', d)` always returns
 * Monday (ISO weeks). We want Sunday-starting weeks to match common
 * personal-finance convention, so the trunc expression below adds 1
 * day before truncating and subtracts 1 after to shift the boundary.
 */
const TRUNC_UNIT: Record<Granularity, string> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  yearly: "year",
};

/**
 * `to_char` format string per granularity. Picked to match the labels
 * the client displays directly (no extra formatting on the chart side).
 * Weekly drops the year and uses `Mon DD` (e.g., "Apr 26") for a
 * compact X axis — week-start convention is already signalled by the
 * "Weekly (Sun)" label on the granularity toggle.
 */
const PERIOD_FORMAT: Record<Granularity, string> = {
  daily: "YYYY-MM-DD",
  weekly: "Mon DD",
  monthly: "YYYY-MM",
  yearly: "YYYY",
};

/**
 * Truncate `col` to the start of its bucket for the given granularity.
 * For `weekly`, shifts by ±1 day around `date_trunc('week', …)` so the
 * bucket starts on Sunday instead of Postgres's default Monday.
 */
function truncExprFor(granularity: Granularity, col: SQL): SQL<unknown> {
  if (granularity === "weekly") {
    return sql`(date_trunc('week', ${col} + interval '1 day') - interval '1 day')`;
  }
  const unit = sql.raw(`'${TRUNC_UNIT[granularity]}'`);
  return sql`date_trunc(${unit}, ${col})`;
}

function currencyDecimals(currency: string): number {
  // Three-decimal: BHD, JOD, KWD, LYD, OMR, TND, IQD. Zero-decimal:
  // JPY, KRW, VND, IDR, etc. Everything else is two. We use Intl to
  // avoid maintaining a hardcoded list — it knows ISO 4217. The result
  // is typed `number | undefined` (CLDR fallback) — default to 2 if so.
  return (
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

type Row = {
  period: string;
  // Null only if a query is wrong: money with nothing real to go under
  // gets a made-up item, such as `NO_SUBCATEGORY`. `shapeResponse`
  // checks.
  itemId: string | null;
  itemName: string | null;
  amountMinor: string;
};

// Inclusive date-range filter. Every handler passes `effectiveDateExpr`
// (NULL for pending rows, so they fall out here; a refund's original's
// date otherwise). `between` is column-generic at the type level but
// only cares about SQL shape at runtime — SQLWrapper covers both
// `PgColumn` and `SQL<…>` instances.
function inDateRange(start: string, end: string, col: SQLWrapper): SQL {
  return between(col as SQL<string>, start, end);
}

// A drill's item: the line's subcategory, or `NO_SUBCATEGORY` for
// lines with none. The query left-joins `subcategories` on
// `subcategoryId`.
function subcategoryItem(subcategoryId: SQLWrapper) {
  return {
    itemId: sql<string>`COALESCE(${subcategoryId}::text, ${NO_SUBCATEGORY.id})`,
    itemName: sql<string>`COALESCE(${schema.subcategories.name}, ${NO_SUBCATEGORY.name})`,
  };
}

// ─── Refund-aware helpers ─────────────────────────────────────────────────

// `originalTx` and `effectiveDateExpr` (lib/effective-date.ts) give
// every chart the same date rule: pending rows count nowhere, and a
// posted refund counts on its original's date. A handler joins
//   .leftJoin(originalTx, eq(originalTx.id, schema.transactions.refundedTransactionId))
// once, then uses `effectiveDateExpr` for truncation and inDateRange.

// Refund txs never carry `bill_id` themselves (only expenses do), so a
// refund of a bill charge inherits the bill through its original tx.
// Every bill-aware filter / join keys on this expression, so a charge
// and its refund always land in the same bucket. Requires the same
// `originalTx` join as `effectiveDateExpr`.
const effectiveBillIdExpr = sql`COALESCE(${schema.transactions.billId}, ${originalTx.billId})`;

// A line's amount with refund lines signed negative, so a $30 refund
// line under "Groceries" cancels a $30 expense line under "Groceries"
// in the same chart bucket. Requires the query to JOIN `transactions`
// (already true for every line-based query).
const refundAwareLineAmount = sql`CASE
  WHEN ${schema.transactions.type} = 'refund'
    THEN -${schema.transactionLines.amount}
  ELSE ${schema.transactionLines.amount}
END`;
const refundAwareLineSum = sql<string>`SUM(${refundAwareLineAmount})::text`;

// ─── Cash flow ─────────────────────────────────────────────────────────────

// Cash flow is "money moving through everyday accounts" — only legs
// on checking/savings or credit-card accounts count as real outflow.
// A leg on a loan account (e.g., a BNPL purchase landing on the loan,
// or a payment whose source happens to be another loan) is debt
// incurred or shuffled, not cash leaving the user's pocket. A leg on
// a set-aside moves money that counted as it went in. Every cash flow
// entry starts from an everyday leg (`cashFlowEntries`), so the chart
// can't double-count financed purchases as both expense and loan
// payment, or escrow's tax as both a deposit and an expense.
const everydayAccountFilter = sql`${schema.accounts.type} IN ('checking_savings', 'credit_card')`;

// Optional multi-select on account groups (the chart's group picker).
// Semantics:
//   - undefined → no filter (cleanly collapses in `and(...)`)
//   - empty array → match nothing (multi-select's "empty = show none")
//   - non-empty → restrict to legs whose account is in any selected group
function accountGroupFilter(ids: readonly string[] | undefined | null) {
  if (!ids) return undefined;
  if (ids.length === 0) return sql`false`;
  return inArray(schema.accounts.accountGroupId, ids as string[]);
}

type EntryDirection = "out" | "in";

/**
 * The list every cash flow view reads: money leaving (`out`) and
 * entering (`in`) the everyday accounts. Each entry is part of one leg
 * on an everyday account, and is one of two kinds:
 *
 *   - A line, counted through the leg that moved it: the only leg of an
 *     expense, refund or income, or a transfer's source leg. So each
 *     line counts once. That covers expenses and bill charges, refunds
 *     (negative, on their original's date), income, and a transfer's
 *     lines, such as a loan payment's interest and fees. Carries the
 *     line's category, subcategory and bill.
 *   - The other side of a transfer between an everyday account and an
 *     account outside them, a loan or a set-aside. Carries that
 *     outside account and its type.
 *       - Into a loan: out, the principal (the leg less its lines).
 *       - From a loan: in, a disbursement.
 *       - Into a set-aside: out, what arrived.
 *       - From a set-aside: out as well, negative. Money moved back
 *         undoes setting it aside; it isn't new money coming in.
 *
 * So in less out is what the everyday accounts gained, but for
 * adjustments, which have no lines. A transfer between everyday
 * accounts, such as a card payment, has no other side to count: only
 * its lines count, the part of it that didn't arrive. A loan payment
 * from a set-aside touches no everyday account, so none of it counts,
 * its lines included: that money counted as out when it went into the
 * set-aside. Scoped to the query's workspace, currency, window and
 * account groups.
 */
function cashFlowEntries(params: CashFlowQuery, workspaceId: string) {
  const { currency, start, end, accountGroupIds } = params;

  // Both kinds start from a leg (`transactionLegs`, with its `accounts`
  // row) on an everyday account.
  const scope = and(
    eq(schema.transactions.workspaceId, workspaceId),
    eq(schema.accounts.currency, currency),
    everydayAccountFilter,
    inDateRange(start, end, effectiveDateExpr),
    accountGroupFilter(accountGroupIds),
  );

  const lines = db
    .select({
      date: sql<string>`${effectiveDateExpr}`.as("date"),
      direction: sql<EntryDirection>`CASE
        WHEN ${schema.transactions.type} = 'income' THEN 'in'
        ELSE 'out'
      END`.as("direction"),
      categoryId: sql<string | null>`${schema.transactionLines.categoryId}`.as(
        "category_id",
      ),
      subcategoryId: sql<
        string | null
      >`${schema.transactionLines.subcategoryId}`.as("subcategory_id"),
      billId: sql<string | null>`${effectiveBillIdExpr}`.as("bill_id"),
      outsideAccountId: sql<string | null>`NULL::uuid`.as("outside_account_id"),
      outsideAccountType: sql<string | null>`NULL::text`.as(
        "outside_account_type",
      ),
      amount: sql<string>`${refundAwareLineAmount}`.as("amount"),
    })
    .from(schema.transactionLines)
    .innerJoin(
      schema.transactions,
      eq(schema.transactions.id, schema.transactionLines.transactionId),
    )
    .leftJoin(
      originalTx,
      eq(originalTx.id, schema.transactions.refundedTransactionId),
    )
    // The leg that moved the line. Not a transfer's receiving leg, so
    // lines on a transfer between everyday accounts count once.
    .innerJoin(
      schema.transactionLegs,
      and(
        eq(schema.transactionLegs.transactionId, schema.transactions.id),
        sql`(${schema.transactionLegs.amount} < 0 OR ${schema.transactions.type} IN ('refund', 'income'))`,
      ),
    )
    .innerJoin(
      schema.accounts,
      eq(schema.accounts.id, schema.transactionLegs.accountId),
    )
    .where(scope);

  const outsideLeg = aliasedTable(schema.transactionLegs, "outside_leg");
  const outsideAccount = aliasedTable(schema.accounts, "outside_account");
  // The everyday leg sent the money, into the outside account.
  const goesOut = sql`${schema.transactionLegs.amount} < 0`;
  const fromLoan = sql`NOT ${goesOut} AND ${outsideAccount.type} = 'loan'`;
  // The transfer's lines, counted above as lines. A correlated subquery
  // rather than a join, which would repeat the leg once per line.
  const linesTotal = sql`COALESCE((
    SELECT SUM(${schema.transactionLines.amount})
    FROM ${schema.transactionLines}
    WHERE ${schema.transactionLines.transactionId} = ${schema.transactions.id}
  ), 0)::bigint`;
  const outsideSides = db
    .select({
      date: sql<string>`${effectiveDateExpr}`.as("date"),
      direction: sql<EntryDirection>`CASE
        WHEN ${fromLoan} THEN 'in'
        ELSE 'out'
      END`.as("direction"),
      categoryId: sql<string | null>`NULL::uuid`.as("category_id"),
      subcategoryId: sql<string | null>`NULL::uuid`.as("subcategory_id"),
      billId: sql<string | null>`NULL::uuid`.as("bill_id"),
      outsideAccountId: sql<string | null>`${outsideAccount.id}`.as(
        "outside_account_id",
      ),
      outsideAccountType: sql<string | null>`${outsideAccount.type}::text`.as(
        "outside_account_type",
      ),
      // What arrived. Into a loan or a set-aside, that's the money sent
      // less the lines counted above; from one, it's the everyday leg.
      // Money back from a set-aside is taken off out: negative.
      amount: sql<string>`CASE
        WHEN ${goesOut}
          THEN -${schema.transactionLegs.amount} - ${linesTotal}
        WHEN ${fromLoan} THEN ${schema.transactionLegs.amount}
        ELSE -${schema.transactionLegs.amount}
      END`.as("amount"),
    })
    .from(schema.transactionLegs)
    .innerJoin(
      schema.transactions,
      eq(schema.transactions.id, schema.transactionLegs.transactionId),
    )
    // A transfer is never a refund: joined only so `effectiveDateExpr`
    // resolves.
    .leftJoin(
      originalTx,
      eq(originalTx.id, schema.transactions.refundedTransactionId),
    )
    .innerJoin(
      schema.accounts,
      eq(schema.accounts.id, schema.transactionLegs.accountId),
    )
    .innerJoin(
      outsideLeg,
      and(
        eq(outsideLeg.transactionId, schema.transactions.id),
        ne(outsideLeg.accountId, schema.transactionLegs.accountId),
      ),
    )
    .innerJoin(
      outsideAccount,
      and(
        eq(outsideAccount.id, outsideLeg.accountId),
        inArray(outsideAccount.type, ["loan", "set_aside"]),
      ),
    )
    .where(and(scope, eq(schema.transactions.type, "transfer")));

  // A UNION ALL in plain SQL: Drizzle's typed `unionAll` can't check
  // two selects this wide (their row types come out as `never`), and
  // the column references below don't need its types.
  return sql`(${lines} UNION ALL ${outsideSides}) AS ${sql.identifier(ENTRIES)}`;
}

// The entries' alias, and a reference to each of their columns.
// Qualified, because Drizzle writes a subquery's computed columns bare
// ("category_id"), and a table joined alongside with a column of the
// same name (`subcategories.category_id`) would make them ambiguous.
const ENTRIES = "entries";
function entryColumn<T>(name: string): SQL<T> {
  return sql<T>`${sql.identifier(ENTRIES)}.${sql.identifier(name)}`;
}
const entry = {
  date: entryColumn<string>("date"),
  direction: entryColumn<EntryDirection>("direction"),
  categoryId: entryColumn<string | null>("category_id"),
  subcategoryId: entryColumn<string | null>("subcategory_id"),
  billId: entryColumn<string | null>("bill_id"),
  outsideAccountId: entryColumn<string | null>("outside_account_id"),
  outsideAccountType: entryColumn<string | null>("outside_account_type"),
  amount: entryColumn<string>("amount"),
};

const isOut = sql`${entry.direction} = 'out'`;
const isIn = sql`${entry.direction} = 'in'`;
// Out's expenses: lines that aren't bill charges, a loan payment's
// interest and fees included.
const isExpense = sql`${isOut} AND ${entry.billId} IS NULL AND ${entry.outsideAccountId} IS NULL`;
const entriesTotal = sql<string>`SUM(${entry.amount})::text`;

type CashFlowCtx = { workspaceId: string } & CashFlowQuery & {
    // `cashFlowEntries`, for `.from()`.
    entries: SQL;
    // Over the entries' date.
    periodExpr: SQL<string>;
    truncExpr: SQL<unknown>;
  };

function buildCashFlowCtx(
  params: CashFlowQuery,
  workspaceId: string,
): CashFlowCtx {
  const fmtLit = sql.raw(`'${PERIOD_FORMAT[params.granularity]}'`);
  const truncExpr = truncExprFor(params.granularity, entry.date);

  return {
    workspaceId,
    ...params,
    entries: cashFlowEntries(params, workspaceId),
    periodExpr: sql<string>`to_char(${truncExpr}, ${fmtLit})`,
    truncExpr,
  };
}

type Handler = (ctx: CashFlowCtx) => Promise<Row[]>;

const CASH_FLOW_HANDLERS: Record<CashFlowDimension, Handler> = {
  outTop: handleOutTop,
  outCategories: (ctx) => entriesByCategory(ctx, isOut),
  outExpenses: (ctx) => entriesByCategory(ctx, isExpense),
  outExpensesByCategory: (ctx) => entriesBySubcategory(ctx, isExpense),
  inTop: (ctx) => entriesByCategory(ctx, isIn),
  inByCategory: (ctx) => entriesBySubcategory(ctx, isIn),
  outLoans: handleOutLoans,
  outSetAsides: handleOutSetAsides,
  outBills: handleOutBills,
  outBillsByType: handleOutBillsByType,
  net: handleNet,
};

// Per-dimension item orderings. The server returns rows in
// CASE/SUM order, but the wire response should have a stable
// left-to-right legend; `shapeResponse` honours this when set.
const OUT_TOP_ORDER: ChartItem[] = [
  { id: "expense", name: "Expenses" },
  { id: "loan", name: "Loans" },
  { id: "bill", name: "Bills" },
  { id: "setAside", name: "Set-asides" },
];
const NET_ORDER: ChartItem[] = [
  { id: "in", name: "Cash in" },
  { id: "out", name: "Cash out" },
  { id: "net", name: "Net" },
];
const ITEM_ORDER_BY_DIMENSION: Partial<Record<CashFlowDimension, ChartItem[]>> =
  {
    outTop: OUT_TOP_ORDER,
    net: NET_ORDER,
  };

/**
 * Cash-flow chart entry point. Trusts that the caller has already
 * validated workspace-owned references (e.g. `accountGroupId`); this
 * fn handles only the query → shape pipeline.
 */
export async function runCashFlow(
  params: CashFlowQuery,
  workspaceId: string,
): Promise<AnalyticsChartResponse> {
  const ctx = buildCashFlowCtx(params, workspaceId);
  const rows = await CASH_FLOW_HANDLERS[params.dimension](ctx);
  const itemOrder = ITEM_ORDER_BY_DIMENSION[params.dimension];
  return shapeResponse(
    rows,
    params.currency,
    itemOrder ? { itemOrder } : undefined,
  );
}

/**
 * Out in four stacks: `loan`, the principal of loan payments;
 * `setAside`, money moved into set-asides less money moved back;
 * `bill`, bill charges less their refunds; and `expense`, the rest, a
 * loan payment's interest and fees included.
 */
async function handleOutTop(ctx: CashFlowCtx): Promise<Row[]> {
  const { entries, periodExpr, truncExpr } = ctx;
  const bucket = sql<string>`CASE
    WHEN ${entry.outsideAccountType} = 'loan' THEN 'loan'
    WHEN ${entry.outsideAccountType} = 'set_aside' THEN 'setAside'
    WHEN ${entry.billId} IS NOT NULL THEN 'bill'
    ELSE 'expense'
  END`;
  return db
    .select({
      period: periodExpr,
      itemId: bucket,
      itemName: bucket,
      amountMinor: entriesTotal,
    })
    .from(entries)
    .where(isOut)
    .groupBy(truncExpr, bucket)
    .orderBy(truncExpr);
}

/**
 * The entries `where` picks, by category. A transfer's other side has
 * none; if `where` lets one in, it goes under the made-up item for its
 * account type and direction.
 */
async function entriesByCategory(ctx: CashFlowCtx, where: SQL): Promise<Row[]> {
  const { entries, periodExpr, truncExpr } = ctx;
  const outsideItem = (key: keyof ChartItem) => sql`CASE
    WHEN ${entry.outsideAccountType} = 'set_aside' THEN ${SET_ASIDES[key]}
    WHEN ${isOut} THEN ${LOAN_PRINCIPAL[key]}
    ELSE ${LOAN_DISBURSEMENTS[key]}
  END`;
  return db
    .select({
      period: periodExpr,
      itemId: sql<string>`COALESCE(${entry.categoryId}::text, ${outsideItem("id")})`,
      itemName: sql<string>`COALESCE(${schema.categories.name}, ${outsideItem("name")})`,
      amountMinor: entriesTotal,
    })
    .from(entries)
    .leftJoin(schema.categories, eq(schema.categories.id, entry.categoryId))
    .where(where)
    .groupBy(
      truncExpr,
      entry.categoryId,
      schema.categories.name,
      entry.outsideAccountType,
      entry.direction,
    )
    .orderBy(truncExpr);
}

/**
 * The entries `where` picks in one category (`ctx.categoryId`,
 * required), by subcategory. With `ctx.subcategoryId` set, that one
 * subcategory alone: a single series (or none, if no line in the
 * workspace has it).
 */
async function entriesBySubcategory(
  ctx: CashFlowCtx,
  where: SQL,
): Promise<Row[]> {
  const { entries, categoryId, subcategoryId, periodExpr, truncExpr } = ctx;
  if (!categoryId) {
    throw new Error("categoryId required for drilling");
  }
  return db
    .select({
      period: periodExpr,
      ...subcategoryItem(entry.subcategoryId),
      amountMinor: entriesTotal,
    })
    .from(entries)
    .leftJoin(
      schema.subcategories,
      eq(schema.subcategories.id, entry.subcategoryId),
    )
    .where(
      and(
        where,
        eq(entry.categoryId, categoryId),
        subcategoryId ? eq(entry.subcategoryId, subcategoryId) : undefined,
      ),
    )
    .groupBy(truncExpr, entry.subcategoryId, schema.subcategories.name)
    .orderBy(truncExpr);
}

/**
 * The principal of loan payments, per loan account. With `loanId` set,
 * that one loan alone: a single series. A payment's interest and fees
 * are lines, so they count as expenses instead.
 */
async function handleOutLoans(ctx: CashFlowCtx): Promise<Row[]> {
  return outByOutsideAccount(ctx, "loan", ctx.loanId);
}

/**
 * Money moved into set-asides less money moved back, per set-aside.
 * With `setAsideId` set, that one set-aside alone: a single series.
 */
async function handleOutSetAsides(ctx: CashFlowCtx): Promise<Row[]> {
  return outByOutsideAccount(ctx, "set_aside", ctx.setAsideId);
}

/**
 * Out's transfers to and from one type of outside account, per account
 * (or `id` alone).
 */
async function outByOutsideAccount(
  ctx: CashFlowCtx,
  type: "loan" | "set_aside",
  id: string | undefined,
): Promise<Row[]> {
  const { entries, periodExpr, truncExpr } = ctx;
  return db
    .select({
      period: periodExpr,
      itemId: schema.accounts.id,
      itemName: schema.accounts.name,
      amountMinor: entriesTotal,
    })
    .from(entries)
    .innerJoin(schema.accounts, eq(schema.accounts.id, entry.outsideAccountId))
    .where(
      and(
        isOut,
        eq(entry.outsideAccountType, type),
        id ? eq(entry.outsideAccountId, id) : undefined,
      ),
    )
    .groupBy(truncExpr, schema.accounts.id, schema.accounts.name)
    .orderBy(truncExpr);
}

/**
 * Bill charges less their refunds (a refund inherits its original's
 * bill), by bill type: utility, subscription or other. The type string
 * doubles as id and name; the client shows a friendlier label.
 */
async function handleOutBills(ctx: CashFlowCtx): Promise<Row[]> {
  const { entries, periodExpr, truncExpr } = ctx;
  const typeExpr = sql<string>`${schema.bills.type}`;
  return db
    .select({
      period: periodExpr,
      itemId: typeExpr,
      itemName: typeExpr,
      amountMinor: entriesTotal,
    })
    .from(entries)
    .innerJoin(schema.bills, eq(schema.bills.id, entry.billId))
    .where(isOut)
    .groupBy(truncExpr, schema.bills.type)
    .orderBy(truncExpr);
}

/**
 * One bill type's charges (`billType`), per bill, as in `outBills`.
 * With `billId` set, that one bill alone: a single series.
 */
async function handleOutBillsByType(ctx: CashFlowCtx): Promise<Row[]> {
  const { entries, billType, billId, periodExpr, truncExpr } = ctx;
  return db
    .select({
      period: periodExpr,
      itemId: schema.bills.id,
      itemName: schema.bills.name,
      amountMinor: entriesTotal,
    })
    .from(entries)
    .innerJoin(schema.bills, eq(schema.bills.id, entry.billId))
    .where(
      and(
        isOut,
        billType ? eq(schema.bills.type, billType) : undefined,
        billId ? eq(schema.bills.id, billId) : undefined,
      ),
    )
    .groupBy(truncExpr, schema.bills.id, schema.bills.name)
    .orderBy(truncExpr);
}

/**
 * Three series per period: `in`, the in entries' total; `out`, the out
 * entries' total, signed negative; and `net = in + out`. Mantine's
 * `<CompositeChart>` with `stackOffset="sign"` then stacks `in` above
 * zero, `out` below, and the client overlays `net` as a line.
 */
async function handleNet(ctx: CashFlowCtx): Promise<Row[]> {
  const { entries, periodExpr, truncExpr } = ctx;
  const rows = await db
    .select({
      period: periodExpr,
      cashIn: sql<string>`COALESCE(SUM(${entry.amount}) FILTER (WHERE ${isIn}), 0)::text`,
      cashOut: sql<string>`COALESCE(SUM(${entry.amount}) FILTER (WHERE ${isOut}), 0)::text`,
    })
    .from(entries)
    .groupBy(truncExpr)
    .orderBy(truncExpr);

  return rows.flatMap((r) => {
    const cashIn = BigInt(r.cashIn);
    const cashOut = -BigInt(r.cashOut);
    return [
      {
        period: r.period,
        itemId: "in",
        itemName: "in",
        amountMinor: cashIn.toString(),
      },
      {
        period: r.period,
        itemId: "out",
        itemName: "out",
        amountMinor: cashOut.toString(),
      },
      {
        period: r.period,
        itemId: "net",
        itemName: "net",
        amountMinor: (cashIn + cashOut).toString(),
      },
    ];
  });
}

// ─── Category & tag ────────────────────────────────────────────────────────

type CategoryTagCtx = {
  workspaceId: string;
  granularity: Granularity;
  start: string;
  end: string;
  currency: string;
  direction: "income" | "expense";
  categoryId?: string | undefined;
  subcategoryId?: string | undefined;
  tagIds?: readonly string[] | undefined;

  // derived
  drilling: boolean;
  periodExpr: SQL<string>;
  truncExpr: SQL<unknown>;
  amountExpr: SQL<string>;
  tagFilter?: SQL | undefined;
};

function buildCategoryTagCtx(
  params: CategoryTagQuery,
  workspaceId: string,
): CategoryTagCtx {
  const { granularity, tagIds, categoryId } = params;

  const fmtLit = sql.raw(`'${PERIOD_FORMAT[granularity]}'`);
  // Refund-aware bucketing: refund lines attribute to the original
  // tx's date (so a January refund of a December expense lands in
  // December), and contribute as signed-negative so they cancel the
  // original expense line in the same category bucket. Pending rows,
  // refunds included, don't count until they post. Handler must JOIN
  // `originalTx` for `effectiveDateExpr` to resolve.
  const truncExpr = truncExprFor(granularity, effectiveDateExpr);

  // Multi-tag filter (OR / union):
  //   - undefined            → no filter
  //   - empty array          → match nothing (multi-select "empty = show none")
  //   - includes UNTAGGED.id → also include lines with no tags
  //   - includes UUIDs       → also include lines tagged with any of them
  const tagFilter = buildTagFilter(tagIds);

  return {
    workspaceId,
    ...params,
    drilling: !!categoryId,
    periodExpr: sql<string>`to_char(${truncExpr}, ${fmtLit})`,
    truncExpr,
    amountExpr: refundAwareLineSum,
    tagFilter,
  };
}

function buildTagFilter(
  tagIds: readonly string[] | undefined,
): SQL | undefined {
  if (!tagIds) return undefined;
  if (tagIds.length === 0) return sql`false`;
  const wantsUntagged = tagIds.includes(UNTAGGED.id);
  const concrete = tagIds.filter((t) => t !== UNTAGGED.id);
  const untaggedClause = sql`NOT EXISTS (
    SELECT 1 FROM transaction_line_tags lt
    WHERE lt.line_id = ${schema.transactionLines.id}
  )`;
  if (concrete.length === 0) {
    // Only UNTAGGED.id present.
    return wantsUntagged ? untaggedClause : sql`false`;
  }
  const taggedClause = sql`EXISTS (
    SELECT 1 FROM transaction_line_tags lt
    WHERE lt.line_id = ${schema.transactionLines.id}
      AND lt.tag_id IN ${concrete}
  )`;
  return wantsUntagged
    ? sql`(${taggedClause} OR ${untaggedClause})`
    : taggedClause;
}

/**
 * By-category-&-tag handler. `direction` picks the
 * `categories.kind` (expense or income); `drilling` swaps between
 * grouping by category (top level) and grouping by subcategory
 * within one category (drill, then `ctx.categoryId` is required).
 * `tagFilter`, if set, narrows lines to one tag id or to untagged
 * lines.
 *
 * Intentionally *omits* two filters that cash flow's expense views
 * apply, because this chart partitions by category — not by
 * money-flow bucket:
 *   - No `accounts.type IN ('checking_savings', 'credit_card')`
 *     filter. Loan-account expenses (financed purchases) are
 *     counted, since they're still expense lines under some
 *     category.
 *   - No `bill_id IS NULL` exclusion. Bill-charged expense lines
 *     are counted too — they belong to whatever category the bill's
 *     default lines name.
 */
async function handleCategoryTag(ctx: CategoryTagCtx): Promise<Row[]> {
  const {
    workspaceId,
    start,
    end,
    currency,
    direction,
    categoryId,
    subcategoryId,
    drilling,
    periodExpr,
    truncExpr,
    amountExpr,
    tagFilter,
  } = ctx;

  const base = db
    .select({
      period: periodExpr,
      ...(drilling
        ? subcategoryItem(schema.transactionLines.subcategoryId)
        : { itemId: schema.categories.id, itemName: schema.categories.name }),
      amountMinor: amountExpr,
    })
    .from(schema.transactionLines)
    .innerJoin(
      schema.transactions,
      eq(schema.transactions.id, schema.transactionLines.transactionId),
    )
    .leftJoin(
      originalTx,
      eq(originalTx.id, schema.transactions.refundedTransactionId),
    );

  const where = and(
    eq(schema.transactions.workspaceId, workspaceId),
    eq(schema.transactionLines.currency, currency),
    inDateRange(start, end, effectiveDateExpr),
    tagFilter,
  );

  if (drilling) {
    if (!categoryId) throw new Error("categoryId required for drilling");
    // With `subcategoryId` set, restrict to lines under that one
    // subcategory — the result reads as a single series (or empty if
    // the id doesn't match any line in the workspace; the workspace
    // filter on transactions prevents cross-tenant reads). Mirrors
    // cash flow's `entriesBySubcategory` leaf.
    return base
      .leftJoin(
        schema.subcategories,
        eq(schema.subcategories.id, schema.transactionLines.subcategoryId),
      )
      .where(
        and(
          where,
          eq(schema.transactionLines.categoryId, categoryId),
          subcategoryId
            ? eq(schema.transactionLines.subcategoryId, subcategoryId)
            : undefined,
        ),
      )
      .groupBy(
        truncExpr,
        schema.transactionLines.subcategoryId,
        schema.subcategories.name,
      )
      .orderBy(truncExpr);
  }

  return base
    .innerJoin(
      schema.categories,
      eq(schema.categories.id, schema.transactionLines.categoryId),
    )
    .where(and(where, eq(schema.categories.kind, direction)))
    .groupBy(truncExpr, schema.categories.id, schema.categories.name)
    .orderBy(truncExpr);
}

/**
 * By-category-&-tag chart entry point. Caller is expected to have
 * validated `categoryId` ownership + `kind` and any `tagId` already.
 */
export async function runCategoryTag(
  params: CategoryTagQuery,
  workspaceId: string,
): Promise<AnalyticsChartResponse> {
  const ctx = buildCategoryTagCtx(params, workspaceId);
  const rows = await handleCategoryTag(ctx);
  return shapeResponse(rows, params.currency);
}

// ─── Net worth ─────────────────────────────────────────────────────────────

type NetWorthCtx = {
  workspaceId: string;
  granularity: Granularity;
  start: string;
  end: string;
  currency: string;

  truncStart: SQL<unknown>;
  truncEnd: SQL<unknown>;
  truncFirstLeg: SQL<unknown>;
  truncDate: SQL<unknown>;

  periodExpr: SQL<string>;
  intervalLit: SQL;
};

function buildNetWorthCtx(
  params: NetWorthQuery,
  workspaceId: string,
): NetWorthCtx {
  const { granularity, start, end } = params;

  const fmtLit = sql.raw(`'${PERIOD_FORMAT[granularity]}'`);
  const intervalLit = sql.raw(`'1 ${TRUNC_UNIT[granularity]}'::interval`);

  return {
    workspaceId,
    ...params,

    truncStart: truncExprFor(granularity, sql`${start}::date`),
    truncEnd: truncExprFor(granularity, sql`${end}::date`),
    truncFirstLeg: truncExprFor(granularity, sql`(SELECT d FROM first_leg)`),
    truncDate: truncExprFor(granularity, sql`date`),

    periodExpr: sql<string>`to_char(g.period, ${fmtLit})`,
    intervalLit,
  };
}

type NetWorthRow = {
  period: string;
  bucket: "assets" | "liabilities";
  balance: string;
};

async function fetchNetWorthRows(ctx: NetWorthCtx): Promise<NetWorthRow[]> {
  const {
    workspaceId,
    currency,
    start,
    end,
    truncStart,
    truncEnd,
    truncFirstLeg,
    truncDate,
    intervalLit,
    periodExpr,
  } = ctx;

  // The date each leg counts on: NULL while pending (dropped below),
  // and a refund's leg on its original's date, so net worth doesn't dip
  // and rebound for what was ultimately a wash. The LEFT JOIN leaves
  // `orig` NULL for non-refund rows.
  const legDate = effectiveDate(sql`t.date`, sql`orig.date`);

  return db.execute<NetWorthRow>(sql`
    WITH bucket_legs AS (
      SELECT
        CASE
          WHEN a.type IN ('checking_savings', 'set_aside') THEN 'assets'
          ELSE 'liabilities'
        END AS bucket,
        legs.amount,
        ${legDate} AS date
      FROM ${schema.transactionLegs} legs
      JOIN ${schema.transactions} t ON t.id = legs.transaction_id
      LEFT JOIN ${schema.transactions} orig ON orig.id = t.refunded_transaction_id
      JOIN ${schema.accounts} a ON a.id = legs.account_id
      JOIN ${schema.accountGroups} ag ON ag.id = a.account_group_id
      WHERE ag.workspace_id = ${workspaceId}
        AND ag.deleted_at IS NULL
        AND a.deleted_at IS NULL
        AND a.exclude_from_net_worth = false
        AND a.currency = ${currency}
        AND ${legDate} IS NOT NULL
    ),
    first_leg AS (
      SELECT MIN(date) AS d FROM bucket_legs
    ),
    periods AS (
      SELECT generate_series(
        GREATEST(${truncStart}, ${truncFirstLeg}),
        ${truncEnd},
        ${intervalLit}
      )::date AS period
    ),
    buckets(bucket) AS (VALUES ('assets'), ('liabilities')),
    grid AS (
      SELECT p.period, b.bucket
      FROM periods p CROSS JOIN buckets b
    ),
    anchors AS (
      SELECT bucket, COALESCE(SUM(amount), 0) AS balance
      FROM bucket_legs
      WHERE date < ${start}::date
      GROUP BY bucket
    ),
    period_deltas AS (
      SELECT
        (${truncDate})::date AS period,
        bucket,
        SUM(amount) AS delta
      FROM bucket_legs
      WHERE date >= ${start}::date AND date <= ${end}::date
      GROUP BY 1, 2
    )
    SELECT
      ${periodExpr} AS period,
      g.bucket,
      (
        COALESCE((SELECT balance FROM anchors a WHERE a.bucket = g.bucket), 0)
        + COALESCE(SUM(d.delta) OVER (
            PARTITION BY g.bucket
            ORDER BY g.period
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
          ), 0)
      )::text AS balance
    FROM grid g
    LEFT JOIN period_deltas d
      ON d.period = g.period AND d.bucket = g.bucket
    ORDER BY g.period, g.bucket
  `);
}

// Net-worth has a fixed three-series ordering with user-friendly
// labels; pass these into `shapeResponse` so the wire response uses
// "Assets" / "Liabilities" / "Net worth" rather than the raw enum
// strings. `net` is emitted alongside assets + liabilities so the
// client can render it as a line on top of the diverging stacks
// without an ad-hoc client-side sum.
const NET_WORTH_ORDER: ChartItem[] = [
  { id: "assets", name: "Assets" },
  { id: "liabilities", name: "Liabilities" },
  { id: "net", name: "Net worth" },
];

/**
 * Net-worth chart entry point. No caller validation needed (no
 * referenced entities beyond the workspace itself).
 */
export async function runNetWorth(
  params: NetWorthQuery,
  workspaceId: string,
): Promise<AnalyticsChartResponse> {
  const ctx = buildNetWorthCtx(params, workspaceId);
  const rows = await fetchNetWorthRows(ctx);

  // Compute the per-period net (assets + liabilities — liabilities
  // arrive already signed-negative from the CTE) in JS. Doing it
  // here instead of in SQL keeps the (already complex) cumulative-
  // balance CTE focused on its job.
  const netByPeriod = new Map<string, bigint>();
  for (const r of rows) {
    netByPeriod.set(
      r.period,
      (netByPeriod.get(r.period) ?? 0n) + BigInt(r.balance),
    );
  }

  return shapeResponse(
    [
      ...rows.map((r) => ({
        period: r.period,
        itemId: r.bucket,
        itemName: r.bucket,
        amountMinor: r.balance,
      })),
      ...[...netByPeriod].map(([period, total]) => ({
        period,
        itemId: "net",
        itemName: "net",
        amountMinor: total.toString(),
      })),
    ],
    params.currency,
    { itemOrder: NET_WORTH_ORDER },
  );
}

// ─── Response shaping ──────────────────────────────────────────────────────

/**
 * Pivot raw `Row[]` aggregates into the wire shape. Each row's
 * `itemId` becomes a series id; each `period` becomes a bucket whose
 * `[itemId]` column holds the value in major currency units.
 *
 * `itemOrder`, when provided, fixes the order of the `items` array
 * (filtered to ids actually present in the rows). Without it, items
 * are sorted alphabetically by name.
 */
function shapeResponse(
  rows: Row[],
  currency: string,
  options?: { itemOrder?: ChartItem[] },
) {
  const decimals = currencyDecimals(currency);
  const divisor = 10 ** decimals;

  const byPeriod = new Map<string, ChartBucket>();
  const itemsById = new Map<string, string>();

  for (const r of rows) {
    const { itemId: id, itemName: name } = r;
    if (id === null || name === null) {
      throw new Error(
        `Invariant: chart row for ${r.period} has no item ${id === null ? "id" : "name"}`,
      );
    }
    const amount = Number(r.amountMinor);
    itemsById.set(id, name);

    let bucket = byPeriod.get(r.period);
    if (!bucket) {
      bucket = { period: r.period };
      byPeriod.set(r.period, bucket);
    }
    bucket[id] = amount / divisor;
  }

  const items = options?.itemOrder
    ? options.itemOrder.filter((i) => itemsById.has(i.id))
    : [...itemsById.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name));

  return {
    currency,
    items,
    buckets: [...byPeriod.values()],
  };
}
