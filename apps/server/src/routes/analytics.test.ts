/**
 * Analytics routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { Account, AnalyticsChartResponse } from "@fin/schemas";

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

describe("pending transactions across analytics and balances", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);
    const account = (name: string, type: Account["type"]) =>
      seedAccount({
        workspaceId: ids.workspaceId,
        accountGroupId: groupId,
        name,
        type,
        ...(type === "credit_card" ? { creditLimit: usd(5000) } : {}),
      });
    return {
      ids,
      headers: authHeaders(app, ids),
      checking: await account("Checking", "checking_savings"),
      card: await account("Card", "credit_card"),
      loan: await account("Car loan", "loan"),
      groceries: await seedCategory(ids.workspaceId, "Groceries", "expense"),
      salary: await seedCategory(ids.workspaceId, "Salary", "income"),
    };
  }
  type World = Awaited<ReturnType<typeof seedWorld>>;

  async function get<T>(w: World, url: string): Promise<T> {
    const res = await app.inject({ method: "GET", url, headers: w.headers });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<T>();
  }

  function chart(w: World, path: string, params: Record<string, string>) {
    const qs = new URLSearchParams({
      granularity: "monthly",
      start: "2026-01-01",
      end: "2026-05-31",
      currency: "USD",
      ...params,
    });
    return get<AnalyticsChartResponse>(w, `/api/analytics/${path}?${qs}`);
  }

  it("ends net worth on the sum of the accounts' posted balances", async () => {
    const w = await seedWorld();
    const { workspaceId, userId } = w.ids;
    const seed = (
      date: string | null,
      type: "income" | "expense" | "transfer" | "adjustment" | "refund",
      legs: { accountId: string; amount: bigint }[],
      extra: { refundedTransactionId?: string; categoryId?: string } = {},
    ) =>
      seedTransaction({
        workspaceId,
        userId,
        date,
        type,
        legs,
        ...(extra.refundedTransactionId
          ? { refundedTransactionId: extra.refundedTransactionId }
          : {}),
        ...(extra.categoryId
          ? {
              lines: [
                {
                  categoryId: extra.categoryId,
                  amount:
                    legs[0]!.amount < 0n ? -legs[0]!.amount : legs[0]!.amount,
                },
              ],
            }
          : {}),
      });

    await seed(
      "2026-01-10",
      "income",
      [{ accountId: w.checking, amount: usd(2000) }],
      {
        categoryId: w.salary,
      },
    );
    await seed("2026-01-01", "adjustment", [
      { accountId: w.loan, amount: -usd(5000) },
    ]);
    const cardPurchase = await seed(
      "2026-02-03",
      "expense",
      [{ accountId: w.card, amount: -usd(300) }],
      { categoryId: w.groceries },
    );
    // Posted refund, dated back to February.
    await seed(
      "2026-04-20",
      "refund",
      [{ accountId: w.card, amount: usd(100) }],
      {
        refundedTransactionId: cardPurchase,
        categoryId: w.groceries,
      },
    );
    const checkingPurchase = await seed(
      "2026-03-05",
      "expense",
      [{ accountId: w.checking, amount: -usd(200) }],
      { categoryId: w.groceries },
    );
    // Card payment and loan payment, both posted.
    await seed("2026-03-28", "transfer", [
      { accountId: w.checking, amount: -usd(150) },
      { accountId: w.card, amount: usd(150) },
    ]);
    await seed("2026-04-01", "transfer", [
      { accountId: w.checking, amount: -usd(400) },
      { accountId: w.loan, amount: usd(400) },
    ]);
    // Still pending: a refund, a card purchase and a loan payment.
    await seed(null, "refund", [{ accountId: w.checking, amount: usd(80) }], {
      refundedTransactionId: checkingPurchase,
      categoryId: w.groceries,
    });
    await seed(null, "expense", [{ accountId: w.card, amount: -usd(50) }], {
      categoryId: w.groceries,
    });
    await seed(null, "transfer", [
      { accountId: w.checking, amount: -usd(400) },
      { accountId: w.loan, amount: usd(400) },
    ]);

    const accounts = await get<Account[]>(w, "/api/accounts");
    const posted = accounts.reduce(
      (sum, a) => sum + BigInt(a.presentBalance),
      0n,
    );
    const netWorth = await chart(w, "net-worth", {});
    const last = netWorth.buckets.at(-1)!;

    assert.equal(last.period, "2026-05");
    // 2000 − 5000 − 300 + 100 − 200 (the 150 card payment and the 400
    // loan payment move money between accounts).
    assert.equal(posted, -usd(3400));
    assert.equal(last.net, Number(posted) / 100);
  });

  it("counts a pending refund on its original's date once it's processed", async () => {
    const w = await seedWorld();
    const original = await seedTransaction({
      workspaceId: w.ids.workspaceId,
      userId: w.ids.userId,
      date: "2026-03-15",
      type: "expense",
      legs: [{ accountId: w.checking, amount: -usd(100) }],
      lines: [{ categoryId: w.groceries, amount: usd(100) }],
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/transactions",
      headers: w.headers,
      payload: {
        type: "refund",
        accountId: w.checking,
        pending: true,
        refundedTransactionId: original,
        lines: [{ amount: "40.00", categoryId: w.groceries }],
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const refundId = created.json<{ id: string }>().id;

    const groceriesByMonth = async () =>
      Object.fromEntries(
        (await chart(w, "cash-flow", { dimension: "outExpenses" })).buckets.map(
          (b) => [b.period, b[w.groceries]],
        ),
      );

    // Pending: the purchase counts in full.
    assert.deepEqual(await groceriesByMonth(), { "2026-03": 100 });

    const processed = await app.inject({
      method: "POST",
      url: `/api/transactions/${refundId}/process`,
      headers: w.headers,
      payload: { date: "2026-05-10" },
    });
    assert.equal(processed.statusCode, 204, processed.body);

    // Posted on May 10, counted against the March purchase.
    assert.deepEqual(await groceriesByMonth(), { "2026-03": 60 });
  });
});
