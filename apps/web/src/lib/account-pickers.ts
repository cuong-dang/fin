import { type Account, type AccountPicker, accountPicker } from "@fin/schemas";

/**
 * The accounts a picker lists. With `picker` set, that's the ones
 * ticked for it in Settings › Account pickers, plus the current
 * account (`currentId`, "" for none) so a transaction on an unticked
 * account still shows its account, until the user picks "Show all
 * accounts". `hasMore` says whether that item would add anything.
 *
 * The short list can be empty: nothing is ticked for the picker, or the
 * only account ticked for "Transfer to" is the one picked as "Transfer
 * from". Then the picker offers just "Show all accounts"; it doesn't
 * expand on its own.
 */
export function pickerAccounts(
  pool: Account[],
  picker: AccountPicker | undefined,
  currentId: string,
  showAll: boolean,
): { shown: Account[]; hasMore: boolean } {
  if (picker === undefined || showAll) return { shown: pool, hasMore: false };
  const shown = pool.filter(
    (a) => a.pickers.includes(picker) || a.id === currentId,
  );
  return { shown, hasMore: shown.length < pool.length };
}

/** An account's ticks, with `picker` ticked or unticked. */
export function withTick(
  ticks: AccountPicker[],
  picker: AccountPicker,
  on: boolean,
): AccountPicker[] {
  return accountPicker.options.filter((p) =>
    p === picker ? on : ticks.includes(p),
  );
}
