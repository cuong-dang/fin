import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type CategoryWithSubs,
  NO_SUBCATEGORY,
  SET_ASIDES,
} from "@fin/schemas";

import {
  filterItemNames,
  filterListItems,
  hiddenAfterChange,
} from "./category-filter-items";

const categories: CategoryWithSubs[] = [
  {
    id: "food",
    kind: "expense",
    name: "Food",
    subcategories: [{ id: "groceries", name: "Groceries" }],
  },
  { id: "rent", kind: "expense", name: "Rent", subcategories: [] },
  { id: "travel", kind: "expense", name: "Travel", subcategories: [] },
];
const names = filterItemNames(categories);
const food = { id: "food", name: "Food" };

describe("filterListItems", () => {
  it("keeps hidden items with nothing in view, at the end by name", () => {
    // Another account group: only Food has lines, and Travel and Rent
    // are hidden.
    assert.deepEqual(filterListItems([food], ["travel", "rent"], names), [
      food,
      { id: "rent", name: "Rent" },
      { id: "travel", name: "Travel" },
    ]);
  });

  it("names subcategories and made-up rows, and leaves out unknown ids", () => {
    // Nothing in view at all: the list is the hidden items. An id saved
    // under another workspace has no name here.
    assert.deepEqual(
      filterListItems(
        [],
        ["groceries", NO_SUBCATEGORY.id, "elsewhere", SET_ASIDES.id],
        names,
      ),
      [NO_SUBCATEGORY, SET_ASIDES, { id: "groceries", name: "Groceries" }],
    );
  });

  it("lists a hidden item with data once, where the chart has it", () => {
    const items = [{ id: "rent", name: "Rent" }, food];
    assert.deepEqual(filterListItems(items, ["rent"], names), items);
  });
});

describe("hiddenAfterChange", () => {
  it("hides what's unchecked", () => {
    assert.deepEqual(hiddenAfterChange(["food", "rent"], [], ["rent"]), [
      "food",
    ]);
  });

  it("shows every listed item on Select all, hidden ones with no data too", () => {
    // Rent is hidden with nothing in view, so it's listed; "elsewhere"
    // isn't, and stays saved.
    const listed = ["food", "rent"];
    assert.deepEqual(hiddenAfterChange(listed, ["rent", "elsewhere"], listed), [
      "elsewhere",
    ]);
  });
});
