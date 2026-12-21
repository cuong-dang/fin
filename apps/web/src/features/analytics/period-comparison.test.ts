import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AnalyticsChartResponse, ChartBucket } from "@fin/schemas";

import { comparisonRows, dayOfPeriod, type Period } from "./period-comparison";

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

const rows = (responses: (AnalyticsChartResponse | undefined)[]) =>
  comparisonRows([thisMonth, lastMonth], responses, dayOfPeriod);
const nothing = response({}, []);

describe("comparisonRows", () => {
  it("runs the current period to today and prior ones flat to the end", () => {
    assert.deepEqual(rows([march, february]), [
      { day: 1, "This month": 1010, "Last month": 1000 },
      { day: 2, "This month": 1010, "Last month": 1020 },
      { day: 3, "This month": 1015, "Last month": 1020 },
      { day: 4, "This month": 1015, "Last month": 1020 },
    ]);
  });

  it("draws no line for a prior period with no data", () => {
    assert.deepEqual(rows([march, nothing]), [
      { day: 1, "This month": 1010 },
      { day: 2, "This month": 1010 },
      { day: 3, "This month": 1015 },
      { day: 4, "This month": 1015 },
    ]);
  });

  it("keeps the current period at zero up to today when it has no data", () => {
    assert.deepEqual(rows([undefined, february]), [
      { day: 1, "This month": 0, "Last month": 1000 },
      { day: 2, "This month": 0, "Last month": 1020 },
      { day: 3, "This month": 0, "Last month": 1020 },
      { day: 4, "This month": 0, "Last month": 1020 },
    ]);
  });

  it("has no rows when no period has data", () => {
    assert.deepEqual(rows([nothing, nothing]), []);
  });
});
