import { z } from "zod";

import {
  emptyAsUndefined,
  optionalMoneyString,
  type RecurringFrequency,
  recurringFrequency,
} from "./common.js";

// A money string worth zero, such as "0", "0.00" or ".0".
const ZERO_MONEY_RE = /^-?(0+\.?0*|\.0+)$/;
const isZeroMoney = (v: unknown) =>
  typeof v === "string" && ZERO_MONEY_RE.test(v.trim());

/**
 * Reads a zero amount or goal as not set, the same as leaving it out.
 * Neither means anything at zero, and it's how a phone clears one: the
 * money keypad always commits a number, "0.00" once cleared. A zero
 * amount takes its frequency with it.
 */
function zeroAsNotSet(v: unknown): unknown {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
  const { amountPerPeriod, frequency, goal, ...rest } = v as Record<
    string,
    unknown
  >;
  return {
    ...rest,
    ...(isZeroMoney(amountPerPeriod) ? {} : { amountPerPeriod, frequency }),
    ...(isZeroMoney(goal) ? {} : { goal }),
  };
}

/**
 * A set-aside account's plan, every part optional: how much goes in
 * each period and how often, and the goal. The amount and the
 * frequency come together, since the sidebar shows them as one
 * ("$100/mo"). A zero amount or goal means not set (`zeroAsNotSet`);
 * negative ones are refused (400).
 */
export const setAsideBody = z.preprocess(
  zeroAsNotSet,
  z
    .object({
      amountPerPeriod: optionalMoneyString,
      frequency: z.preprocess(emptyAsUndefined, recurringFrequency.optional()),
      goal: optionalMoneyString,
    })
    .strict()
    .refine(
      (b) => (b.amountPerPeriod === undefined) === (b.frequency === undefined),
      { message: "Set the amount per period and the frequency together" },
    ),
);
export type SetAsideBody = z.infer<typeof setAsideBody>;

// ─── Response shape ────────────────────────────────────────────────────────

/** Null means not set; `amountPerPeriod` and `frequency` are null together. */
export type SetAside = {
  amountPerPeriod: string | null;
  frequency: RecurringFrequency | null;
  goal: string | null;
};
