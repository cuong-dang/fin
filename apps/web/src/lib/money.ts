/**
 * 10^N where N is the currency's minor-unit decimal count. USD → 100,
 * JPY → 1, BHD → 1000. Use this for converting between bigint minor
 * units and JS-number major units (`Number(minor) / divisor`).
 */
export function currencyDivisor(currency: string): number {
  return 10 ** currencyDecimals(currency);
}

/**
 * Format a bigint amount in minor units as a currency string.
 *
 * Uses Intl.NumberFormat, which knows each ISO 4217 code's decimal count and
 * symbol. USD 1234n → "$12.34"; JPY 500n → "¥500"; VND 100000n → "₫100,000".
 */
export function formatMoney(
  amount: bigint,
  currency: string,
  locale: string = "en-US",
): string {
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  // Amounts for a personal-finance app stay well within Number.MAX_SAFE_INTEGER,
  // so this conversion is safe. (Number.MAX_SAFE_INTEGER ≈ 9 quadrillion.)
  return formatter.format(Number(amount) / currencyDivisor(currency));
}

/**
 * Format an amount as a plain decimal string, with no currency symbol or
 * thousands separators: the value format for money inputs (`MoneyField`),
 * and what the server's `parseMoney` reads back.
 * USD 1234n → "12.34"; USD -5n → "-0.05"; JPY 500n → "500".
 */
export function formatMoneyPlain(amount: bigint, currency: string): string {
  return formatPlainDecimal(amount, currencyDecimals(currency));
}

/**
 * `units / 10 ** decimals` as a plain decimal string with exactly
 * `decimals` places: (1234n, 2) → "12.34"; (-5n, 2) → "-0.05";
 * (500n, 0) → "500". Bigint arithmetic only, so it's exact at any size.
 * Shared by `formatMoneyPlain` and the money calculator, so a calculated
 * amount comes out in the same format as a seeded one.
 */
export function formatPlainDecimal(units: bigint, decimals: number): string {
  const sign = units < 0n ? "-" : "";
  const digits = (units < 0n ? -units : units)
    .toString()
    .padStart(decimals + 1, "0");
  if (decimals === 0) return sign + digits;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/**
 * Number of minor-unit decimal places for the given ISO 4217 code, as
 * reported by `Intl.NumberFormat`. USD → 2, JPY → 0, BHD → 3.
 */
export function currencyDecimals(currency: string): number {
  const decimals = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits;
  if (decimals === undefined) {
    throw new Error(`No decimal count resolved for currency ${currency}`);
  }
  return decimals;
}
