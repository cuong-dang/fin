import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type CategoryWithSubs,
  LOAN_DISBURSEMENTS,
  LOAN_PRINCIPAL,
  noSubcategory,
  SET_ASIDES,
} from "@fin/schemas";

import {
  checkedLeaves,
  filterTree,
  hiddenAfter,
  hiddenInTree,
} from "./filter-tree";

const CATEGORIES: CategoryWithSubs[] = [
  {
    id: "food",
    kind: "expense",
    name: "Food",
    askForSubcategory: true,
    subcategories: [
      { id: "groceries", name: "Groceries" },
      { id: "dining", name: "Dining" },
    ],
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
    subcategories: [],
  },
];

const out = filterTree("out", CATEGORIES);
/** Food's row for its lines with no subcategory. */
const foodNone = noSubcategory("food").id;

describe("filterTree", () => {
  it("lists Out's categories, (No subcategory) after a category's subcategories, then its made-up rows", () => {
    assert.deepEqual(out, [
      {
        value: "food",
        label: "Food",
        children: [
          { value: "groceries", label: "Groceries" },
          { value: "dining", label: "Dining" },
          { value: foodNone, label: "(No subcategory)" },
        ],
      },
      { value: "rent", label: "Rent" },
      { value: LOAN_PRINCIPAL.id, label: LOAN_PRINCIPAL.name },
      { value: SET_ASIDES.id, label: SET_ASIDES.name },
    ]);
  });

  it("puts Net's rows under Out and In", () => {
    const net = filterTree("net", CATEGORIES);
    assert.deepEqual(
      net.map((n) => [n.label, n.group, n.children?.map((c) => c.value)]),
      [
        ["Out", true, ["food", "rent", LOAN_PRINCIPAL.id, SET_ASIDES.id]],
        ["In", true, ["salary", LOAN_DISBURSEMENTS.id]],
      ],
    );
  });

  it("lists only categories on By category & tag", () => {
    assert.deepEqual(filterTree("income", CATEGORIES), [
      { value: "salary", label: "Salary" },
    ]);
  });
});

describe("checkedLeaves and hiddenAfter", () => {
  it("checks what isn't hidden, and nothing under a hidden category", () => {
    assert.deepEqual(checkedLeaves(out, ["dining", LOAN_PRINCIPAL.id]), [
      "groceries",
      foodNone,
      "rent",
      SET_ASIDES.id,
    ]);
    assert.deepEqual(checkedLeaves(out, ["food"]), [
      "rent",
      LOAN_PRINCIPAL.id,
      SET_ASIDES.id,
    ]);
  });

  it("hides a category by its id once nothing under it is checked", () => {
    const others = ["rent", LOAN_PRINCIPAL.id, SET_ASIDES.id];
    assert.deepEqual(hiddenAfter(out, [], ["groceries", ...others]), [
      "dining",
      foodNone,
    ]);
    assert.deepEqual(hiddenAfter(out, ["dining", foodNone], others), ["food"]);
    assert.deepEqual(hiddenAfter(out, ["food"], [foodNone, ...others]), [
      "groceries",
      "dining",
    ]);
  });

  it("keeps another view's hidden ids, and sends only the view's own", () => {
    const hidden = hiddenAfter(
      out,
      ["salary"],
      ["groceries", "dining", foodNone, "rent", SET_ASIDES.id],
    );
    assert.deepEqual(hidden, ["salary", LOAN_PRINCIPAL.id]);
    assert.deepEqual(hiddenInTree(out, hidden), [LOAN_PRINCIPAL.id]);
    assert.deepEqual(hiddenInTree(filterTree("net", CATEGORIES), hidden), [
      "salary",
      LOAN_PRINCIPAL.id,
    ]);
  });

  it("hides rows under Net's headings, never the headings", () => {
    assert.deepEqual(hiddenAfter(filterTree("net", CATEGORIES), [], []), [
      "food",
      "rent",
      LOAN_PRINCIPAL.id,
      SET_ASIDES.id,
      "salary",
      LOAN_DISBURSEMENTS.id,
    ]);
  });
});
