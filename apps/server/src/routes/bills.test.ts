/**
 * Bill routes — integration tests through `app.inject()` against the
 * testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { Bill } from "@fin/schemas";
import { eq } from "drizzle-orm";

import { db, schema } from "../db/index.js";
import {
  seedCategory,
  seedWorkspaceAndUser,
  truncateAll,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

describe("bill default lines sharing a new tag", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  // Regression: same root cause as the transaction-split case — the
  // second default line couldn't see the tag the first one had just
  // created, so creating the bill failed with 409.
  it("creates a bill whose default lines share a new tag", async () => {
    const ids = await seedWorkspaceAndUser();
    const electric = await seedCategory(ids.workspaceId, "Electric", "expense");
    const fees = await seedCategory(ids.workspaceId, "Fees", "expense");
    const headers = authHeaders(app, ids);

    const res = await app.inject({
      method: "POST",
      url: "/api/bills",
      headers,
      payload: {
        name: "Power company",
        type: "utility",
        currency: "USD",
        frequency: "monthly",
        defaultLines: [
          { amount: "", categoryId: electric, tagNames: ["home"] },
          { amount: "4.99", categoryId: fees, tagNames: ["home"] },
        ],
      },
    });
    assert.equal(res.statusCode, 201, res.body);

    const tags = await db
      .select({ id: schema.tags.id, name: schema.tags.name })
      .from(schema.tags)
      .where(eq(schema.tags.workspaceId, ids.workspaceId));
    assert.deepEqual(
      tags.map((t) => t.name),
      ["home"],
    );
    const home = tags[0]!.id;

    const billRes = await app.inject({
      method: "GET",
      url: `/api/bills/${res.json<{ id: string }>().id}`,
      headers,
    });
    assert.equal(billRes.statusCode, 200, billRes.body);
    const bill = billRes.json<Bill>();
    assert.equal(bill.defaultLines.length, 2);
    for (const line of bill.defaultLines) {
      assert.deepEqual(
        line.tags.map((t) => t.id),
        [home],
        `line under ${line.categoryName} carries the shared tag`,
      );
    }
  });
});
