/**
 * Account pickers: the accounts each transaction-form picker lists
 * before "Show all accounts" (Settings › Account pickers). New accounts
 * start ticked by type; after that the ticks are the user's. A picker
 * can have nothing ticked, and then lists only "Show all accounts".
 */

import {
  type AccountPicker,
  accountPicker,
  type AccountType,
} from "@fin/schemas";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { schema, type Tx } from "../db/index.js";
import { ownedParentActive } from "./authz.js";

/**
 * Ticks a new account starts with: checking/savings everywhere, cards
 * everywhere but "Transfer to" (paying a card goes through Payment),
 * loans nowhere (paying one goes through Payment too). A set-aside is
 * paid into through Payment as well; it starts ticked where its money
 * goes out: spent (escrow paying the tax), paying a bill, or moved back.
 */
function defaultPickers(type: AccountType): AccountPicker[] {
  switch (type) {
    case "checking_savings":
      return [...accountPicker.options];
    case "credit_card":
      return ["expense", "income", "transfer_from", "payment_from"];
    case "loan":
      return [];
    case "set_aside":
      return ["expense", "transfer_from", "payment_from"];
  }
}

/** Ticks a just-inserted account for its type's defaults. */
export async function tickNewAccount(
  tx: Tx,
  accountId: string,
  type: AccountType,
): Promise<void> {
  const defaults = defaultPickers(type);
  if (defaults.length > 0) {
    await tx
      .insert(schema.accountPickers)
      .values(defaults.map((picker) => ({ accountId, picker })));
  }
}

/**
 * Applies a Settings › Account pickers save: each listed account's
 * ticks are replaced, and accounts left out keep theirs. Returns false,
 * writing nothing, if a listed account isn't active in the workspace.
 */
export async function savePickers(
  tx: Tx,
  workspaceId: string,
  rows: { accountId: string; pickers: AccountPicker[] }[],
): Promise<boolean> {
  const ids = rows.map((r) => r.accountId);
  const active = await tx
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .innerJoin(
      schema.accountGroups,
      eq(schema.accountGroups.id, schema.accounts.accountGroupId),
    )
    .where(
      and(
        ownedParentActive(schema.accounts, schema.accountGroups, workspaceId),
        isNull(schema.accounts.archivedAt),
        inArray(schema.accounts.id, ids),
      ),
    );
  if (active.length !== ids.length) return false;

  await tx
    .delete(schema.accountPickers)
    .where(inArray(schema.accountPickers.accountId, ids));
  const values = rows.flatMap((r) =>
    r.pickers.map((picker) => ({ accountId: r.accountId, picker })),
  );
  if (values.length > 0) {
    await tx.insert(schema.accountPickers).values(values);
  }
  return true;
}
