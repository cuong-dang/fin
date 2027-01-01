import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type CategoryWithSubs, noSubcategory } from "@fin/schemas";

import { drillableItems, resolveDrill } from "./category-tag-drill";

const categories: CategoryWithSubs[] = [
  {
    id: "food",
    kind: "expense",
    name: "Food",
    askForSubcategory: true,
    subcategories: [{ id: "lunch", name: "Lunch" }],
  },
  {
    id: "travel",
    kind: "expense",
    name: "Travel",
    askForSubcategory: true,
    subcategories: [{ id: "flights", name: "Flights" }],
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

  it("opens at the top when the category has no subcategories", () => {
    assert.deepEqual(resolveDrill(["rent"], categories, "expense"), []);
  });
});

describe("drillableItems", () => {
  const item = (id: string, name: string) => ({ id, name });

  it("offers the categories with subcategories at the top", () => {
    const items = [item("food", "Food"), item("rent", "Rent")];
    assert.deepEqual(drillableItems([], items, categories), [food]);
  });

  it("offers the subcategories in a category, not (No subcategory), and nothing below", () => {
    const lunch = { kind: "subcategory", id: "lunch", label: "Lunch" } as const;
    const items = [noSubcategory("food"), item("lunch", "Lunch")];
    assert.deepEqual(drillableItems([food], items, categories), [lunch]);
    assert.deepEqual(drillableItems([food, lunch], items, categories), []);
  });
});
