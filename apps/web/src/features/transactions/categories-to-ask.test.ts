/** Which categories a save asks about. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CategoryWithSubs, TransactionLineBody } from "@fin/schemas";

import { categoriesToAsk } from "./categories-to-ask.js";

const category = (
  id: string,
  over: Partial<CategoryWithSubs> = {},
): CategoryWithSubs => ({
  id,
  kind: "expense",
  name: id,
  askForSubcategory: true,
  subcategories: [{ id: `${id}-a`, name: "A" }],
  ...over,
});
/** As the form has it: blank where there's nothing. */
const line = (over: Partial<TransactionLineBody>): TransactionLineBody => ({
  amount: "1",
  categoryId: "",
  newCategoryName: "",
  subcategoryId: "",
  newSubcategoryName: "",
  tagNames: [],
  ...over,
});

const food = category("food");
const home = category("home");
const categories = [
  food,
  home,
  category("gifts", { subcategories: [] }),
  category("quiet", { askForSubcategory: false }),
];
const ask = (lines: TransactionLineBody[], openedWith = [line({})]) =>
  categoriesToAsk(lines, openedWith, categories);

describe("categoriesToAsk", () => {
  it("asks once about each category with a line that has no subcategory", () => {
    assert.deepEqual(
      ask([
        line({ categoryId: "home" }),
        line({ categoryId: "food" }),
        line({ categoryId: "food" }),
        line({ categoryId: "food", subcategoryId: "food-a" }),
      ]),
      [food, home],
    );
  });

  it("doesn't ask when there's nothing to pick, or nothing missing", () => {
    for (const fine of [
      line({ categoryId: "food", subcategoryId: "food-a" }),
      line({ categoryId: "food", newSubcategoryName: "New" }),
      line({ categoryId: "gifts" }),
      line({ categoryId: "quiet" }),
      line({ categoryId: "deleted" }),
      line({ newCategoryName: "New" }),
      line({}),
    ]) {
      assert.deepEqual(ask([fine]), [], JSON.stringify(fine));
    }
  });

  it("doesn't ask again about a category the form opened with that way", () => {
    const openedWith = [
      line({ categoryId: "food" }),
      line({ categoryId: "home", subcategoryId: "home-a" }),
    ];
    // Food was saved without one before. Home's was cleared just now.
    assert.deepEqual(
      ask(
        [line({ categoryId: "food" }), line({ categoryId: "home" })],
        openedWith,
      ),
      [home],
    );
  });
});
