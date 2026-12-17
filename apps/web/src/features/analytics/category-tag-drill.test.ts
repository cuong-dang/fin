import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CategoryWithSubs } from "@fin/schemas";

import { resolveDrill } from "./category-tag-drill";

const categories: CategoryWithSubs[] = [
  {
    id: "food",
    kind: "expense",
    name: "Food",
    subcategories: [{ id: "lunch", name: "Lunch" }],
  },
  {
    id: "travel",
    kind: "expense",
    name: "Travel",
    subcategories: [{ id: "flights", name: "Flights" }],
  },
  { id: "salary", kind: "income", name: "Salary", subcategories: [] },
];

const food = { kind: "category", id: "food", label: "Food" } as const;

describe("resolveDrill", () => {
  it("opens at the top with no saved path", () => {
    assert.deepEqual(resolveDrill([], categories, "expense"), []);
  });

  it("labels each level from the category list", () => {
    assert.deepEqual(resolveDrill(["food", "lunch"], categories, "expense"), [
      food,
      { kind: "subcategory", id: "lunch", label: "Lunch" },
    ]);
  });

  it("opens at the category when its subcategory isn't listed", () => {
    assert.deepEqual(
      resolveDrill(["food", "unlisted"], categories, "expense"),
      [food],
    );
  });

  it("finds a subcategory only under its own category", () => {
    assert.deepEqual(resolveDrill(["food", "flights"], categories, "expense"), [
      food,
    ]);
  });

  it("opens at the top when the category isn't listed", () => {
    assert.deepEqual(
      resolveDrill(["unlisted", "lunch"], categories, "expense"),
      [],
    );
  });

  it("opens at the top when the category is the other kind", () => {
    assert.deepEqual(resolveDrill(["salary"], categories, "expense"), []);
  });
});
