import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type AnalyticsChartResponse,
  type ChartBucket,
  LOAN_PRINCIPAL,
} from "@fin/schemas";

import {
  comparisonItems,
  comparisonRows,
  dayOfPeriod,
  type Period,
} from "./period-comparison";

// Four days into March, compared with February.
const thisMonth: Period = {
  label: "This month",
  start: "2026-03-01",
  end: "2026-03-04",
  isCurrent: true,
};
const lastMonth: Period = {
  label: "Last month",
  start: "2026-02-01",
  end: "2026-02-28",
  isCurrent: false,
};

function response(
  items: Record<string, string>,
  buckets: ChartBucket[],
): AnalyticsChartResponse {
  return {
    currency: "USD",
    items: Object.entries(items).map(([id, name]) => ({ id, name })),
    buckets,
  };
}

const ITEMS = { food: "Food", rent: "Rent" };
const march = response(ITEMS, [
  { period: "2026-03-01", food: 10, rent: 1000 },
  { period: "2026-03-03", food: 5 },
]);
const february = response(ITEMS, [
  { period: "2026-02-01", rent: 1000 },
  { period: "2026-02-02", food: 20 },
]);

const rows = (responses: AnalyticsChartResponse[], hiddenIds: string[] = []) =>
  comparisonRows([thisMonth, lastMonth], responses, hiddenIds, dayOfPeriod);

describe("comparisonRows", () => {
  it("runs the current period to today and prior ones flat to the end", () => {
    assert.deepEqual(rows([march, february]), [
      { day: 1, "This month": 1010, "Last month": 1000 },
      { day: 2, "This month": 1010, "Last month": 1020 },
      { day: 3, "This month": 1015, "Last month": 1020 },
      { day: 4, "This month": 1015, "Last month": 1020 },
    ]);
  });

  it("adds up only the items left shown", () => {
    assert.deepEqual(rows([march, february], ["rent"]), [
      { day: 1, "This month": 10, "Last month": 0 },
      { day: 2, "This month": 10, "Last month": 20 },
      { day: 3, "This month": 15, "Last month": 20 },
      { day: 4, "This month": 15, "Last month": 20 },
    ]);
  });

  it("draws no line for a prior period with nothing shown", () => {
    const rentOnly = response(ITEMS, [{ period: "2026-02-01", rent: 1000 }]);
    assert.deepEqual(rows([march, rentOnly], ["rent"]), [
      { day: 1, "This month": 10 },
      { day: 2, "This month": 10 },
      { day: 3, "This month": 15 },
      { day: 4, "This month": 15 },
    ]);
  });

  it("keeps the current period at zero up to today when nothing in it is shown", () => {
    const rentOnly = response(ITEMS, [{ period: "2026-03-01", rent: 1000 }]);
    assert.deepEqual(rows([rentOnly, february], ["rent"]), [
      { day: 1, "This month": 0, "Last month": 0 },
      { day: 2, "This month": 0, "Last month": 20 },
      { day: 3, "This month": 0, "Last month": 20 },
      { day: 4, "This month": 0, "Last month": 20 },
    ]);
  });

  it("has no rows when nothing shown has data in any period", () => {
    assert.deepEqual(rows([march, february], ["food", "rent"]), []);
    assert.deepEqual(rows([response({}, []), response({}, [])]), []);
  });
});

describe("comparisonItems", () => {
  it("lists every period's items once, by name", () => {
    const withLoans = response(
      { food: "Food", [LOAN_PRINCIPAL.id]: LOAN_PRINCIPAL.name },
      [],
    );
    assert.deepEqual(comparisonItems([march, withLoans, undefined]), [
      LOAN_PRINCIPAL,
      { id: "food", name: "Food" },
      { id: "rent", name: "Rent" },
    ]);
  });
});
