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

  it("come and go while transactions use the category", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    await seedTransaction({
      ...ids,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(5) }],
      lines: [{ categoryId: food, amount: usd(5) }],
    });
    const subcategories = async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/categories",
        headers,
      });
      return res.json<CategoryWithSubs[]>()[0]?.subcategories;
    };

    // Its first, then its last.
    const added = await app.inject({
      method: "POST",
      url: `/api/categories/${food}/subcategories`,
      headers,
      payload: { name: "Lunch" },
    });
    assert.equal(added.statusCode, 201, added.body);
    const lunch = added.json<{ id: string; name: string }>();
    assert.deepEqual(await subcategories(), [{ id: lunch.id, name: "Lunch" }]);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/subcategories/${lunch.id}`,
      headers,
    });
    assert.equal(removed.statusCode, 204, removed.body);
    assert.deepEqual(await subcategories(), []);
  });
});
