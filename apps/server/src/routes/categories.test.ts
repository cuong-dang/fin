/**
 * Category routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { CategoryWithSubs } from "@fin/schemas";

import {
  seedCategory,
  seedSubcategory,
  seedWorkspaceAndUser,
  truncateAll,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

describe("GET /api/categories", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("lists deleted categories and subcategories only when asked", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    const snacks = await seedSubcategory(food, "Snacks");
    const travel = await seedCategory(ids.workspaceId, "Travel", "expense");
    const flights = await seedSubcategory(travel, "Flights");
    // Snacks, then Travel. Deleting a category leaves its subcategories
    // as they were.
    for (const url of [
      `/api/subcategories/${snacks}`,
      `/api/categories/${travel}`,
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
