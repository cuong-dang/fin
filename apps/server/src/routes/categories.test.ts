/**
 * Category routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { CategoryWithSubs } from "@fin/schemas";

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
    for (const url of [
      `/api/subcategories/${snacks}`,
      `/api/subcategories/${candy}`,
      `/api/categories/${travel}`,
      `/api/categories/${gifts}`,
    ]) {
      const res = await app.inject({ method: "DELETE", url, headers });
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
        subcategories: [
          { id: lunch, name: "Lunch" },
          { id: snacks, name: "Snacks" },
        ],
      },
      {
        id: travel,
        kind: "expense",
        name: "Travel",
        subcategories: [{ id: flights, name: "Flights" }],
      },
    ]);
  });
});

describe("a category's subcategories", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function refused(
    res: Awaited<ReturnType<TestApp["inject"]>>,
    error: string,
  ) {
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(res.json<{ error: string }>().error, error);
  }

  it("can't start once a transaction uses the category", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const hobby = await seedCategory(ids.workspaceId, "Hobby", "expense");
    const rent = await seedCategory(ids.workspaceId, "Rent", "expense");
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    // Hobby and Food are in use; Rent isn't.
    for (const [categoryId, subcategoryId] of [
      [hobby, null],
      [food, lunch],
    ] as const) {
      await seedTransaction({
        ...ids,
        date: "2026-03-10",
        type: "expense",
        legs: [{ accountId: checking, amount: -usd(5) }],
        lines: [
          {
            categoryId,
            ...(subcategoryId && { subcategoryId }),
            amount: usd(5),
          },
        ],
      });
    }
    const add = (categoryId: string, name: string) =>
      app.inject({
        method: "POST",
        url: `/api/categories/${categoryId}/subcategories`,
        headers,
        payload: { name },
      });

    await refused(
      await add(hobby, "Models"),
      "Hobby already has transactions, so it can't get subcategories. Create a new category instead.",
    );
    for (const [categoryId, name] of [
      [rent, "Deposit"],
      [food, "Dinner"],
    ] as const) {
      const res = await add(categoryId, name);
      assert.equal(res.statusCode, 201, res.body);
    }
  });

  it("keeps its last live one, even when no line uses it", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    const dinner = await seedSubcategory(food, "Dinner");
    const remove = (url: string) =>
      app.inject({ method: "DELETE", url, headers });

    const first = await remove(`/api/subcategories/${dinner}`);
    assert.equal(first.statusCode, 204, first.body);
    await refused(
      await remove(`/api/subcategories/${lunch}`),
      "Food needs at least one subcategory. Delete the category instead, or create a new one.",
    );
    const category = await remove(`/api/categories/${food}`);
    assert.equal(category.statusCode, 204, category.body);
  });
});
