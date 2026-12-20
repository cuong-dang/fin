import { z } from "zod";

import {
  emptyAsUndefined,
  optionalMoneyString,
  type RecurringFrequency,
  recurringFrequency,
} from "./common.js";

/**
 * A set-aside account's plan, every part optional: how much goes in
 * each period and how often, and the goal. The amount and the
 * frequency come together, since the sidebar shows them as one
 * ("$100/mo"). Amounts have to be positive (400 otherwise).
 */
export const setAsideBody = z
  .object({
    amountPerPeriod: optionalMoneyString,
    frequency: z.preprocess(emptyAsUndefined, recurringFrequency.optional()),
    goal: optionalMoneyString,
  })
  .strict()
  .refine(
    (b) => (b.amountPerPeriod === undefined) === (b.frequency === undefined),
    { message: "Set the amount per period and the frequency together" },
  );
export type SetAsideBody = z.infer<typeof setAsideBody>;

// ─── Response shape ────────────────────────────────────────────────────────

/** Null means not set; `amountPerPeriod` and `frequency` are null together. */
export type SetAside = {
  amountPerPeriod: string | null;
  frequency: RecurringFrequency | null;
  goal: string | null;
};
