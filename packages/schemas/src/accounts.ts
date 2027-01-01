import { z } from "zod";

import {
  currencyField,
  dateString,
  moneyString,
  optionalTrimmedString,
  optionalUuid,
} from "./common.js";
import type { Loan } from "./loans.js";
import { loanBody } from "./loans.js";
import type { SetAside } from "./set-asides.js";
import { setAsideBody } from "./set-asides.js";

const nameField = z.string().trim().min(1).max(100);
const newAccountGroupField = optionalTrimmedString(1, 100);

export const accountType = z.enum([
  "checking_savings",
  "credit_card",
  "loan",
  "set_aside",
]);
export type AccountType = z.infer<typeof accountType>;

/**
 * The transaction-form pickers that Settings › Account pickers
 * controls. Each lists the accounts ticked for it; the rest are under
 * "Show all accounts". Refunds use the Expense list. Payment from is
 * where card, loan and bill payments come from, and lists their
 * default pay-from too.
 */
export const accountPicker = z.enum([
  "expense",
  "income",
  "transfer_from",
  "transfer_to",
  "payment_from",
]);
export type AccountPicker = z.infer<typeof accountPicker>;

export const accountPickerLabels: Record<AccountPicker, string> = {
  expense: "Expense",
  income: "Income",
  transfer_from: "Transfer from",
  transfer_to: "Transfer to",
  payment_from: "Payment from",
};

/**
 * An account pickers save: the pickers each listed account is ticked
 * for, from Settings › Account pickers or from a picker's own checkbox.
 * Accounts left out keep their ticks. Every listed account has to be
 * active in the workspace (400 otherwise).
 */
export const updateAccountPickersBody = z
  .object({
    accounts: z
      .array(
        z
          .object({
            accountId: z.uuid(),
            pickers: z
              .array(accountPicker)
              .refine((ps) => new Set(ps).size === ps.length, {
                message: "List each picker once",
              }),
          })
          .strict(),
      )
      .min(1)
      .refine(
        (rows) => new Set(rows.map((r) => r.accountId)).size === rows.length,
        { message: "List each account once" },
      ),
  })
  .strict();
export type UpdateAccountPickersBody = z.infer<typeof updateAccountPickersBody>;

// Fields shared by every account-create variant. Each account type
// extends this with its own `type` literal plus type-specific fields.
// The discriminated union below picks variants by `type`.
const baseCreate = z.object({
  name: nameField,
  currency: currencyField,
  accountGroupId: optionalUuid,
  newAccountGroupName: newAccountGroupField,
  startingBalance: moneyString.optional(),
  adjustmentDate: dateString.optional(),
  excludeFromNetWorth: z.boolean(),
});

const checkingSavingsCreate = baseCreate
  .extend({
    type: z.literal("checking_savings"),
  })
  .strict();

// `creditLimit` is required (drives the sidebar progress bar).
const creditCardCreate = baseCreate
  .extend({
    type: z.literal("credit_card"),
    creditLimit: moneyString,
    defaultPayFromAccountId: optionalUuid,
  })
  .strict();

const loanCreate = baseCreate
  .extend({
    type: z.literal("loan"),
    defaultPayFromAccountId: optionalUuid,
    loan: loanBody,
  })
  .strict();

const setAsideCreate = baseCreate
  .extend({
    type: z.literal("set_aside"),
    defaultPayFromAccountId: optionalUuid,
    setAside: setAsideBody,
  })
  .strict();

export const createAccountBody = z.discriminatedUnion("type", [
  checkingSavingsCreate,
  creditCardCreate,
  loanCreate,
  setAsideCreate,
]);
export type CreateAccountBody = z.infer<typeof createAccountBody>;

// Currency is fixed at creation, so it doesn't appear here.
const baseUpdate = z.object({
  name: nameField,
  accountGroupId: optionalUuid,
  newGroupName: newAccountGroupField,
  newBalance: moneyString.optional(),
  adjustmentDate: dateString.optional(),
  excludeFromNetWorth: z.boolean().optional(),
});

const checkingSavingsUpdate = baseUpdate
  .extend({
    type: z.literal("checking_savings"),
  })
  .strict();

const creditCardUpdate = baseUpdate
  .extend({
    type: z.literal("credit_card"),
    creditLimit: moneyString,
    defaultPayFromAccountId: optionalUuid,
  })
  .strict();

// Loan-account update: rewrites the paired recurring_plan along with the
// account fields (mirrors bill update — full replacement, not a
// patch).
const loanUpdate = baseUpdate
  .extend({
    type: z.literal("loan"),
    defaultPayFromAccountId: optionalUuid,
    loan: loanBody,
  })
  .strict();

// Rewrites the plan as a whole, like a loan's: a part left out is
// cleared.
const setAsideUpdate = baseUpdate
  .extend({
    type: z.literal("set_aside"),
    defaultPayFromAccountId: optionalUuid,
    setAside: setAsideBody,
  })
  .strict();

export const updateAccountBody = z.discriminatedUnion("type", [
  checkingSavingsUpdate,
  creditCardUpdate,
  loanUpdate,
  setAsideUpdate,
]);
export type UpdateAccountBody = z.infer<typeof updateAccountBody>;

export type Account = {
  id: string;
  accountGroupId: string;
  name: string;
  currency: string;
  type: AccountType;
  presentBalance: string;
  availableBalance: string;
  creditLimit: string | null;
  defaultPayFromAccountId: string | null;
  loan: Loan | null;
  /** Set on set-aside accounts only. */
  setAside: SetAside | null;
  archivedAt: string | null;
  excludeFromNetWorth: boolean;
  /** The pickers this account is ticked for, in `accountPicker` order. */
  pickers: AccountPicker[];
};
