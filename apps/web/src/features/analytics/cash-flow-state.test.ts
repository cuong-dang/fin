import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type CategoryWithSubs,
  LOAN_DISBURSEMENTS,
  noSubcategory,
} from "@fin/schemas";

import {
  type ChartState,
  crumbLabel,
  displayItemName,
  type DrillSegment,
  interpretItem,
  isLeaf,
  stateToQuery,
} from "./cash-flow-state";

const categories: CategoryWithSubs[] = [
  {
    id: "food",
    kind: "expense",
    name: "Food",
    askForSubcategory: true,
    subcategories: [{ id: "lunch", name: "Lunch" }],
  },
  {
    id: "rent",
    kind: "expense",
    name: "Rent",
    askForSubcategory: true,
    subcategories: [],
  },
  {
    id: "salary",
    kind: "income",
    name: "Salary",
    askForSubcategory: true,
    subcategories: [{ id: "bonus", name: "Bonus" }],
  },
  {
    id: "gifts",
    kind: "income",
    name: "Gifts",
    askForSubcategory: true,
    subcategories: [],
  },
];

describe("interpretItem", () => {
  it("drills into the categories with subcategories", () => {
    const inTop: ChartState = { direction: "in", drill: [] };
    assert.deepEqual(
      interpretItem(inTop, { id: "salary", name: "Salary" }, categories),
      { kind: "category", id: "salary", label: "Salary" },
    );
    assert.equal(
      interpretItem(inTop, { id: "gifts", name: "Gifts" }, categories),
      null,
    );
    assert.equal(interpretItem(inTop, LOAN_DISBURSEMENTS, categories), null);

    const spending: ChartState = {
      direction: "out",
      drill: [{ kind: "bucket", id: "expense" }],
    };
    assert.deepEqual(
      interpretItem(spending, { id: "food", name: "Food" }, categories),
      { kind: "category", id: "food", label: "Food" },
    );
    assert.equal(
      interpretItem(spending, { id: "rent", name: "Rent" }, categories),
      null,
    );
  });

  it("drills from a category into a subcategory, not (No subcategory)", () => {
    const outFood: ChartState = {
      direction: "out",
      drill: [
        { kind: "bucket", id: "expense" },
        { kind: "category", id: "food", label: "Food" },
      ],
    };
    assert.deepEqual(
      interpretItem(outFood, { id: "lunch", name: "Lunch" }, categories),
      { kind: "subcategory", id: "lunch", label: "Lunch" },
    );
    assert.equal(
      interpretItem(outFood, noSubcategory("food"), categories),
      null,
    );

    const inSalary: ChartState = {
      direction: "in",
      drill: [{ kind: "category", id: "salary", label: "Salary" }],
    };
    assert.deepEqual(
      interpretItem(inSalary, { id: "bonus", name: "Bonus" }, categories),
      { kind: "subcategory", id: "bonus", label: "Bonus" },
    );
    assert.equal(
      interpretItem(inSalary, noSubcategory("salary"), categories),
      null,
    );
  });
});

describe("Out's Set-aside", () => {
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

  it("is a stack on Out, labeled Set-aside", () => {
    const item = { id: "setAside", name: "Set-aside" };
    assert.equal(displayItemName(top, item), "Set-aside");
    assert.deepEqual(interpretItem(top, item, categories), bucket);
    assert.equal(crumbLabel(bucket), "Set-aside");
    assert.deepEqual(stateToQuery(inBucket, base), {
      ...base,
      dimension: "outSetAsides",
    });
  });

  it("drills into one set-aside, which is a leaf", () => {
    assert.deepEqual(
      interpretItem(inBucket, { id: "escrow", name: "Escrow" }, categories),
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
