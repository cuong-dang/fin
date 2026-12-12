/**
 * Budget routes — integration tests through `app.inject()`
 * against the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import type { BudgetHistoryResponse } from "@fin/schemas";

import {
  seedAccount,
  seedAccountGroup,
  seedCategory,
  seedTransaction,
  seedWorkspaceAndUser,
  truncateAll,
  usd,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

describe("budget snapshot / history queries", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("snapshot requires `today` and rejects unknown params", async () => {
    const headers = authHeaders(app, await seedWorkspaceAndUser());
    const get = (qs: string) =>
      app.inject({ method: "GET", url: `/api/budgets/snapshot${qs}`, headers });

    assert.equal((await get("")).statusCode, 400);
    assert.equal((await get("?today=2026-03-15&extra=1")).statusCode, 400);

    const ok = await get("?today=2026-03-15");
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), []);
  });

  it("history validates `today` and `cycles` before the ownership check", async () => {
    const headers = authHeaders(app, await seedWorkspaceAndUser());
    const get = (qs: string) =>
      app.inject({
        method: "GET",
        url: `/api/budgets/${randomUUID()}/history?${qs}`,
        headers,
      });

    for (const qs of [
      "cycles=12",
      "today=2026-03-15&cycles=0",
      "today=2026-03-15&cycles=61",
      "today=2026-03-15&extra=1",
    ]) {
      assert.equal((await get(qs)).statusCode, 400, qs);
    }
    // A valid query (cycles defaults to 12) reaches the 404 for an
    // unknown budget.
    assert.equal((await get("today=2026-03-15")).statusCode, 404);
  });
});

describe("budget actuals", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("counts a refund against its original's cycle and leaves pending rows out", async () => {
    const ids = await seedWorkspaceAndUser();
    const { workspaceId, userId } = ids;
    const headers = authHeaders(app, ids);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: await seedAccountGroup(workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const seed = (
      date: string | null,
      type: "expense" | "refund",
      amount: number,
      refundedTransactionId?: string,
    ) =>
      seedTransaction({
        workspaceId,
        userId,
        date,
        type,
        ...(refundedTransactionId ? { refundedTransactionId } : {}),
        legs: [
          {
            accountId: checking,
            amount: type === "expense" ? -usd(amount) : usd(amount),
          },
        ],
        lines: [{ categoryId: groceries, amount: usd(amount) }],
      });

    const march = await seed("2026-03-15", "expense", 100);
    await seed("2026-05-10", "refund", 40, march); // counts in March
    const april = await seed("2026-04-05", "expense", 50);
    await seed(null, "refund", 20, april); // pending: not yet
    await seed(null, "expense", 30); // pending: not yet

    const created = await app.inject({
      method: "POST",
      url: "/api/budgets",
      headers,
      payload: {
        categoryId: groceries,
        amount: "500.00",
        currency: "USD",
        frequency: "monthly",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const budgetId = created.json<{ id: string }>().id;

    const res = await app.inject({
      method: "GET",
      url: `/api/budgets/${budgetId}/history?today=2026-05-20&cycles=3`,
      headers,
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(
      res
        .json<BudgetHistoryResponse>()
        .points.map((p) => [p.cycleStart, p.actual]),
      [
        ["2026-03-01", "6000"],
        ["2026-04-01", "5000"],
        ["2026-05-01", "0"],
      ],
    );
  });
});
