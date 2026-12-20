import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LOAN_DISBURSEMENTS, NO_SUBCATEGORY } from "@fin/schemas";

import {
  type ChartState,
  crumbLabel,
  displayItemName,
  type DrillSegment,
  interpretItem,
  isLeaf,
  stateToQuery,
} from "./cash-flow-state";

describe("interpretItem", () => {
  it("drills into In's categories, not (Loan disbursements)", () => {
    const top: ChartState = { direction: "in", drill: [] };
    assert.deepEqual(interpretItem(top, { id: "salary", name: "Salary" }), {
      kind: "category",
      id: "salary",
      label: "Salary",
    });
    assert.equal(interpretItem(top, LOAN_DISBURSEMENTS), null);
  });

  // Regression: drilling into "(No subcategory)" sent its made-up id as
  // `subcategoryId`, and the server refused it.
  it("drills from a category into a subcategory, not (No subcategory)", () => {
    const outFood: ChartState = {
      direction: "out",
      drill: [
        { kind: "bucket", id: "expense" },
        { kind: "category", id: "food", label: "Food" },
      ],
    };
    const lunch = { id: "lunch", name: "Lunch" };
    assert.deepEqual(interpretItem(outFood, lunch), {
      kind: "subcategory",
      id: "lunch",
      label: "Lunch",
    });
    assert.equal(interpretItem(outFood, NO_SUBCATEGORY), null);

    const inSalary: ChartState = {
      direction: "in",
      drill: [{ kind: "category", id: "salary", label: "Salary" }],
    };
    const bonus = { id: "bonus", name: "Bonus" };
    assert.deepEqual(interpretItem(inSalary, bonus), {
      kind: "subcategory",
      id: "bonus",
      label: "Bonus",
    });
    assert.equal(interpretItem(inSalary, NO_SUBCATEGORY), null);
  });
});

describe("Out's Set-asides", () => {
  const base = {
    granularity: "monthly",
    start: "2026-01-01",
    end: "2026-12-31",
    currency: "USD",
  } as const;
  const top: ChartState = { direction: "out", drill: [] };
  const bucket: DrillSegment = { kind: "bucket", id: "setAside" };
  const inBucket: ChartState = { direction: "out", drill: [bucket] };
  const escrow: DrillSegment = {
    kind: "setAsideEntity",
    id: "escrow",
    label: "Escrow",
  };

  it("is a bucket on Out, labeled Set-asides", () => {
    const item = { id: "setAside", name: "Set-asides" };
    assert.equal(displayItemName(top, item), "Set-asides");
    assert.deepEqual(interpretItem(top, item), bucket);
    assert.equal(crumbLabel(bucket), "Set-asides");
    assert.deepEqual(stateToQuery(inBucket, base), {
      ...base,
      dimension: "outSetAsides",
    });
  });

  it("drills into one set-aside, which is a leaf", () => {
    assert.deepEqual(
      interpretItem(inBucket, { id: "escrow", name: "Escrow" }),
      escrow,
    );
    const one: ChartState = { direction: "out", drill: [bucket, escrow] };
    assert.equal(isLeaf(inBucket), false);
    assert.equal(isLeaf(one), true);
    assert.deepEqual(stateToQuery(one, base), {
      ...base,
      dimension: "outSetAsides",
      setAsideId: "escrow",
    });
  });
});
