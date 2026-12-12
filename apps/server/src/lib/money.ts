import { MONEY_RE } from "@fin/schemas";

/**
 * Parse a decimal money string into signed bigint minor units for
 * storage. String and bigint arithmetic only — no floats, so "0.145"
 * can't pick up binary-float error on the way in, and amounts past
 * 2^53 keep every digit.
 *
 * Input must already have passed the `moneyString` Zod schema (see
 * @fin/schemas); anything else is a caller bug and throws. Digits past
 * the currency's decimal count round half away from zero:
 * "1.005" USD → 101n, "-1.005" USD → -101n, "2.5" JPY → 3n.
 */
export function parseMoney(input: string, currency: string): bigint {
  if (!MONEY_RE.test(input)) {
    throw new Error(
      `Invariant: parseMoney expects a moneyString-validated decimal, got "${input}"`,
    );
  }
  const decimals = currencyDecimals(currency);
  const negative = input.startsWith("-");
  const unsigned = negative ? input.slice(1) : input;
  const [whole = "", fraction = ""] = unsigned.split(".");
  // "12.3" USD → "12" + "30" → 1230n. `whole` is empty for ".5".
  let minor = BigInt(
    (whole || "0") + fraction.slice(0, decimals).padEnd(decimals, "0"),
  );
  // The first dropped digit decides the rounding. `charAt` returns ""
  // when nothing was dropped, which sorts below "5".
  if (fraction.charAt(decimals) >= "5") minor += 1n;
  return negative ? -minor : minor;
}

function currencyDecimals(currency: string): number {
  const decimals = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits;
  if (decimals === undefined) {
    throw new Error(`No decimal count resolved for currency ${currency}`);
  }
  return decimals;
}
