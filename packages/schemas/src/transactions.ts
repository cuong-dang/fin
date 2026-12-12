import { z } from "zod";

import type { AccountType } from "./accounts.js";
import { categoryResolverInput } from "./categories.js";
import {
  dateString,
  moneyString,
  optionalTrimmedString,
  optionalUuid,
} from "./common.js";
import { tagName } from "./tags.js";

// ─── Create / update (full: income / expense / transfer) ──────────────────

// Shared shape for any "line" body — a category split that may carry tags.
// Bill and loan default-line schemas extend this with an *optional* amount
// transaction lines extend with a *required* amount.
export const lineBaseBody = categoryResolverInput.extend({
  tagNames: z.array(tagName).max(20).optional(),
});
export type LineBaseBody = z.infer<typeof lineBaseBody>;

// One split of an income/expense transaction into a single category. A
// transaction always has at least one line; multi-line means the user split
// the amount across multiple categories. Leg amount = sum of line amounts.
// Each line can carry zero or more tags; tags are upserted by name.
export const transactionLineBody = lineBaseBody
  .extend({ amount: moneyString })
  .strict();
export type TransactionLineBody = z.infer<typeof transactionLineBody>;

const commonFields = z.object({
  accountId: z.uuid(),
  date: dateString.optional(), // absent when pending
  pending: z.boolean().default(false),
  description: optionalTrimmedString(1, 500),
});

const incomeFields = commonFields
  .extend({
    type: z.literal("income"),
    lines: z.array(transactionLineBody).min(1),
  })
  .strict();

// Expense optionally carries a bill link — bill charges are stored as
// expenses; the `billId` just marks the source. The "Payment" tab in the
// form is a UX portal that produces this shape with `billId` set when the
// user picks a bill from the grouped picker.
const expenseFields = commonFields
  .extend({
    type: z.literal("expense"),
    billId: optionalUuid,
    lines: z.array(transactionLineBody).min(1),
  })
  .strict();

// Transfers may carry optional lines that categorize a portion of the
// payment as non-principal cost (interest, fees) — used for loan payments
// where the lender deducts interest/fees from each payment. The
// destination leg gets `amount − Σ line.amount` (principal portion);
// lines categorize the rest. Pure transfers (checking → checking) leave
// `lines` undefined.
const transferFields = commonFields
  .extend({
    type: z.literal("transfer"),
    amount: moneyString,
    destinationAccountId: z.uuid(),
    lines: z.array(transactionLineBody).optional(),
  })
  .strict();

// Refund reverses an expense. Shape mirrors income (positive leg on the
// receiving account, positive lines), with the original tx's id linked
// via `refundedTransactionId`. Analytics treat refund line/leg amounts
// as signed-negative AND attribute them to the original tx's date.
const refundFields = commonFields
  .extend({
    type: z.literal("refund"),
    lines: z.array(transactionLineBody).min(1),
    refundedTransactionId: z.uuid(),
  })
  .strict();

export const transactionBody = z.discriminatedUnion("type", [
  incomeFields,
  expenseFields,
  transferFields,
  refundFields,
]);
export type TransactionBody = z.infer<typeof transactionBody>;

// ─── Adjustment edit (only date/description/signed amount) ────────────────

export const adjustmentUpdateBody = z
  .object({
    date: dateString,
    amount: moneyString,
    description: optionalTrimmedString(1, 500),
  })
  .strict();
export type AdjustmentUpdateBody = z.infer<typeof adjustmentUpdateBody>;

// ─── Mark pending → processed ─────────────────────────────────────────────

export const processTransactionBody = z
  .object({
    // Client must supply the user's local date. Server never fabricates one.
    date: dateString,
  })
  .strict();
export type ProcessTransactionBody = z.infer<typeof processTransactionBody>;

// ─── Reorder (same-day or cross-day) ──────────────────────────────────────

export const reorderTransactionsBody = z
  .object({
    // Target date: movingId ends up on this date.
    date: dateString,
    // The single transaction being dragged. Must appear in `ids`.
    movingId: z.uuid(),
    // Desired newest-first order for a subset of body.date's transactions,
    // including movingId. Non-movingId entries must be transactions already
    // on body.date and appear in their existing relative order — the server
    // assumes "at most one transaction moves per request."
    ids: z.array(z.uuid()).min(1),
  })
  .strict();
export type ReorderTransactionsBody = z.infer<typeof reorderTransactionsBody>;

// ─── List (completed rows paged by day) ───────────────────────────────────

export const listTransactionsQuery = z.object({
  accountId: z.uuid().optional(),
  // Oldest date already seen; this page returns days strictly older than it.
  // Absent on the first page.
  cursor: dateString.optional(),
});

// ─── Response shapes ──────────────────────────────────────────────────────

export type TxLeg = {
  accountId: string;
  accountName: string;
  accountCurrency: string;
  // Lets the row display tell apart pure transfers from CC / loan
  // payments without a second account lookup.
  accountType: AccountType;
  amount: string; // stringified bigint (JSON can't carry bigint natively)
};

export type TxLine = {
  amount: string;
  currency: string;
  categoryId: string;
  categoryName: string;
  subcategoryId: string | null;
  subcategoryName: string | null;
  tags: { id: string; name: string }[];
};

export type EnrichedTransaction = {
  id: string;
  date: string | null; // null = pending
  createdAt: string;
  type: "income" | "expense" | "transfer" | "adjustment" | "refund";
  description: string | null;
  billId: string | null;
  // Joined from `bills` so the row can render "↻ Netflix" without a
  // second client fetch.
  billName: string | null;
  // Set iff type='refund'. Linked to the original expense row.
  refundedTransactionId: string | null;
  // Joined from the original tx so the row can render
  // "↶ Refund of <description>" without a second client fetch.
  refundedTransactionDescription: string | null;
  legs: TxLeg[];
  lines: TxLine[];
  // Present only when the list is filtered by accountId and this is a
  // completed row: account balance immediately after this transaction
  // posts.
  balanceAfter?: string;
};

export type TransactionsListResponse = {
  // Pending rows have no date and are returned only on the first page
  // (cursor absent). Subsequent pages return `pending: []`.
  pending: EnrichedTransaction[];
  completed: EnrichedTransaction[];
  // Oldest date (YYYY-MM-DD) still available beyond this page. Pass it back
  // as `cursor` to fetch older days; `null` means no more completed rows.
  // Pages always end on a complete day boundary, so a whole day is never
  // split across two pages (keeps day-scoped reorder and running balance
  // correct).
  nextCursor: string | null;
};
