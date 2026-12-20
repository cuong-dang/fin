/**
 * The math behind the hints under an account's name in the sidebar.
 * Amounts are minor units.
 */

/**
 * How many more payments or deposits of `perPeriod` it takes to cover
 * `amount`, rounded up, with a one-unit tolerance: amortizing loans'
 * final installment commonly absorbs sub-cent rounding, so a cent over
 * a clean multiple is the same count, not one more ($10.01 at $10/mo
 * is 1 left, not 2). At least 1 while anything is left.
 */
export function periodsLeft(amount: bigint, perPeriod: bigint): bigint {
  if (amount <= 0n || perPeriod <= 0n) {
    throw new Error(
      `Invariant: periodsLeft(${amount}, ${perPeriod}) needs both positive`,
    );
  }
  const base = amount / perPeriod;
  const remainder = amount % perPeriod;
  if (remainder > 1n) return base + 1n;
  return base === 0n ? 1n : base;
}

/** `part` as a whole percentage of `whole`: rounded down, within 0–100. */
export function percentOf(part: bigint, whole: bigint): number {
  if (whole <= 0n) {
    throw new Error(
      `Invariant: percentOf needs a positive whole, got ${whole}`,
    );
  }
  if (part <= 0n) return 0;
  if (part >= whole) return 100;
  return Number((part * 100n) / whole);
}
