/**
 * The date a transaction counts on in analytics, net worth and budgets.
 * One definition, so those three can't drift apart (bug #4 in the
 * 2026-12 review was a drift: pending refunds counted while every
 * other pending row didn't).
 */

import { aliasedTable, type SQL, sql, type SQLWrapper } from "drizzle-orm";

import { schema } from "../db/index.js";

/**
 * Self-join target for a refund's original expense. Queries that read
 * `effectiveDateExpr` need
 * `.leftJoin(originalTx, eq(originalTx.id, schema.transactions.refundedTransactionId))`;
 * for non-refund rows the alias is NULL.
 */
export const originalTx = aliasedTable(schema.transactions, "original_tx");

/**
 * NULL while the transaction is pending, so pending rows count nowhere
 * until they post. A posted refund counts on its original's date: it
 * cancels the purchase as though the refunded part had never been
 * charged, so net worth doesn't dip and rebound either. If the original
 * is pending (only older data; the server now rejects that state), the
 * refund falls back to its own date, which keeps net worth equal to the
 * accounts' posted balances.
 *
 * Takes the two date columns so raw SQL can pass its own aliases.
 */
export function effectiveDate(
  txDate: SQLWrapper,
  originalDate: SQLWrapper,
): SQL<string | null> {
  return sql<
    string | null
  >`CASE WHEN ${txDate} IS NOT NULL THEN COALESCE(${originalDate}, ${txDate}) END`;
}

/** `effectiveDate` for Drizzle queries that join `originalTx`. */
export const effectiveDateExpr = effectiveDate(
  schema.transactions.date,
  originalTx.date,
);
