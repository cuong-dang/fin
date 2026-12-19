import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LOAN_DISBURSEMENTS, NO_SUBCATEGORY } from "@fin/schemas";

import { type ChartState, interpretItem } from "./cash-flow-state";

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
