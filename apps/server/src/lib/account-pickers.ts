/**
 * Account pickers: the accounts each transaction-form picker lists
 * before "Show all accounts" (Settings › Account pickers). Every tick
 * is the user's; a new account has none. A picker can have nothing
 * ticked, and then lists only "Show all accounts".
 */

import type { AccountPicker } from "@fin/schemas";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { schema, type Tx } from "../db/index.js";
import { ownedParentActive } from "./authz.js";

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
