import type { RecurringFrequency } from "@fin/schemas";

/**
 * Picker options for how often a bill or a loan payment recurs.
 * Budgets have their own list, `BUDGET_FREQUENCY_OPTIONS`.
 */
export const RECURRING_FREQUENCY_OPTIONS: {
  value: RecurringFrequency;
  label: string;
}[] = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];
