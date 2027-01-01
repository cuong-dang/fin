/**
 * Category routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { CategoryWithSubs, UpdateCategoryBody } from "@fin/schemas";

import {
  seedAccount,
  seedAccountGroup,
  seedCategory,
  seedSubcategory,
  seedTransaction,
  seedWorkspaceAndUser,
  truncateAll,
  usd,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

describe("GET /api/categories", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("lists the deleted categories and subcategories lines use, only when asked", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    const snacks = await seedSubcategory(food, "Snacks");
    const candy = await seedSubcategory(food, "Candy");
    const travel = await seedCategory(ids.workspaceId, "Travel", "expense");
    const flights = await seedSubcategory(travel, "Flights");
    const gifts = await seedCategory(ids.workspaceId, "Gifts", "expense");
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    // A snack and a flight. Candy and Gifts have no lines.
    for (const [categoryId, subcategoryId] of [
      [food, snacks],
      [travel, flights],
    ] as const) {
      await seedTransaction({
        workspaceId: ids.workspaceId,
        userId: ids.userId,
        date: "2026-03-10",
        type: "expense",
        legs: [{ accountId: checking, amount: -usd(5) }],
        lines: [{ categoryId, subcategoryId, amount: usd(5) }],
      });
    }
    // Snacks and Candy, then Travel and Gifts. Deleting a category
    // leaves its subcategories as they were.
    const saved = await app.inject({
      method: "PATCH",
      url: `/api/categories/${food}`,
      headers,
      payload: { deletedSubcategoryIds: [snacks, candy] },
    });
    assert.equal(saved.statusCode, 204, saved.body);
    for (const id of [travel, gifts]) {
      const res = await app.inject({
        method: "DELETE",
        url: `/api/categories/${id}`,
        headers,
      });
      assert.equal(res.statusCode, 204, res.body);
    }

    const list = async (query: string) => {
      const res = await app.inject({
        method: "GET",
        url: `/api/categories${query}`,
        headers,
      });
      assert.equal(res.statusCode, 200, res.body);
      return res.json<CategoryWithSubs[]>();
    };
    const live: CategoryWithSubs[] = [
      {
        id: food,
        kind: "expense",
        name: "Food",
        askForSubcategory: true,
        subcategories: [{ id: lunch, name: "Lunch" }],
      },
    ];

    assert.deepEqual(await list(""), live);
    assert.deepEqual(await list("?includeDeleted=false"), live);
    assert.deepEqual(await list("?includeDeleted=true"), [
      {
        id: food,
        kind: "expense",
        name: "Food",
        askForSubcategory: true,
        subcategories: [
          { id: lunch, name: "Lunch" },
          { id: snacks, name: "Snacks" },
        ],
      },
      {
        id: travel,
        kind: "expense",
        name: "Travel",
        askForSubcategory: true,
        subcategories: [{ id: flights, name: "Flights" }],
      },
    ]);
  });
});

describe("PATCH /api/categories/:id", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  /** Food, with Lunch and Snacks, and Travel, with Flights. */
  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const travel = await seedCategory(ids.workspaceId, "Travel", "expense");
    return {
      ids,
      food,
      travel,
      lunch: await seedSubcategory(food, "Lunch"),
      snacks: await seedSubcategory(food, "Snacks"),
      flights: await seedSubcategory(travel, "Flights"),
      patch: (id: string, payload: UpdateCategoryBody) =>
        app.inject({
          method: "PATCH",
          url: `/api/categories/${id}`,
          headers,
          payload,
        }),
      list: async () => {
        const res = await app.inject({
          method: "GET",
          url: "/api/categories",
          headers,
        });
        return res.json<CategoryWithSubs[]>();
      },
    };
  }

  it("adds and deletes subcategories while transactions use the category", async () => {
    const { ids, food, lunch, snacks, patch, list } = await seedWorld();
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    for (const line of [
      { categoryId: food, amount: usd(5) },
      { categoryId: food, subcategoryId: lunch, amount: usd(5) },
    ]) {
      await seedTransaction({
        ...ids,
        date: "2026-03-10",
        type: "expense",
        legs: [{ accountId: checking, amount: -usd(5) }],
        lines: [line],
      });
    }
    const subcategoryNames = async () =>
      (await list())
        .find((c) => c.id === food)
        ?.subcategories.map((s) => s.name);

    // Down to none, then back to one.
    const emptied = await patch(food, {
      deletedSubcategoryIds: [lunch, snacks],
    });
    assert.equal(emptied.statusCode, 204, emptied.body);
    assert.deepEqual(await subcategoryNames(), []);

    const added = await patch(food, { subcategories: [{ name: "Dinner" }] });
    assert.equal(added.statusCode, 204, added.body);
    assert.deepEqual(await subcategoryNames(), ["Dinner"]);
  });

  it("saves everything it's sent together, and leaves the rest as it was", async () => {
    const { food, travel, lunch, snacks, flights, patch, list } =
      await seedWorld();
    const candy = await seedSubcategory(food, "Candy");

    // The new Snacks takes the deleted one's name. Candy isn't listed.
    const res = await patch(food, {
      name: "Eating",
      subcategories: [{ id: lunch, name: "Brunch" }, { name: "Snacks" }],
      deletedSubcategoryIds: [snacks],
      askForSubcategory: false,
    });
    assert.equal(res.statusCode, 204, res.body);

    const [eating, unchanged] = await list();
    const newSnacks = eating?.subcategories.find((s) => s.name === "Snacks");
    assert.notEqual(newSnacks?.id, snacks);
    assert.deepEqual(eating, {
      id: food,
      kind: "expense",
      name: "Eating",
      askForSubcategory: false,
      subcategories: [
        { id: lunch, name: "Brunch" },
        { id: candy, name: "Candy" },
        { id: newSnacks?.id, name: "Snacks" },
      ],
    });
    assert.deepEqual(unchanged, {
      id: travel,
      kind: "expense",
      name: "Travel",
      askForSubcategory: true,
      subcategories: [{ id: flights, name: "Flights" }],
    });
  });

  it("turns asking for a subcategory off and on, alone", async () => {
    const { food, patch, list } = await seedWorld();
    const before = await list();
    assert.ok(
      before.every((c) => c.askForSubcategory),
      "on by default",
    );

    const off = await patch(food, { askForSubcategory: false });
    assert.equal(off.statusCode, 204, off.body);
    assert.deepEqual(
      await list(),
      before.map((c) =>
        c.id === food ? { ...c, askForSubcategory: false } : c,
      ),
    );

    await patch(food, { askForSubcategory: true });
    assert.deepEqual(await list(), before);
  });

  it("saves nothing if it can't save everything", async () => {
    const { food, travel, lunch, snacks, flights, patch, list } =
      await seedWorld();
    const before = await list();

    // Another category's subcategory, then a name that's taken.
    const notFood = await patch(food, {
      name: "Eating",
      deletedSubcategoryIds: [snacks],
      subcategories: [{ name: "Dinner" }, { id: flights, name: "Trains" }],
    });
    assert.equal(notFood.statusCode, 400, notFood.body);
    assert.deepEqual(notFood.json(), { error: "Subcategory not found" });

    const taken = await patch(food, {
      name: "Eating",
      askForSubcategory: true,
      subcategories: [{ id: lunch, name: "Snacks" }],
    });
    assert.equal(taken.statusCode, 409, taken.body);
    assert.deepEqual(await list(), before);

    // Nor does it delete another category's.
    await patch(travel, { deletedSubcategoryIds: [lunch] });
    assert.deepEqual(await list(), before);
  });
});
