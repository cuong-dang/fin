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
  seedSubcategory,
  seedTag,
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

describe("category & tag chart with deleted categories", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  // One March lunch, filed under Food › Lunch.
  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    await seedTransaction({
      workspaceId: ids.workspaceId,
      userId: ids.userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(12) }],
      lines: [{ categoryId: food, subcategoryId: lunch, amount: usd(12) }],
    });
    return { ids, headers: authHeaders(app, ids), food, lunch };
  }
  type World = Awaited<ReturnType<typeof seedWorld>>;

  function chart(w: World, params: Record<string, string>) {
    const qs = new URLSearchParams({
      granularity: "monthly",
      start: "2026-01-01",
      end: "2026-05-31",
      currency: "USD",
      direction: "expense",
      ...params,
    });
    return app.inject({
      method: "GET",
      url: `/api/analytics/category-tag?${qs}`,
      headers: w.headers,
    });
  }

  it("shows a deleted category and subcategory, and drills into both", async () => {
    const w = await seedWorld();
    // The subcategory first: deleting one needs a live category.
    const url = `/api/categories/${w.food}`;
    for (const request of [
      {
        method: "PATCH" as const,
        payload: { deletedSubcategoryIds: [w.lunch] },
      },
      { method: "DELETE" as const },
    ]) {
      const res = await app.inject({ ...request, url, headers: w.headers });
      assert.equal(res.statusCode, 204, res.body);
    }

    const view = async (params: Record<string, string>) => {
      const res = await chart(w, params);
      assert.equal(res.statusCode, 200, res.body);
      const { items, buckets } = res.json<AnalyticsChartResponse>();
      return { items, march: buckets.find((b) => b.period === "2026-03") };
    };

    const top = await view({});
    assert.deepEqual(top.items, [{ id: w.food, name: "Food" }]);
    assert.equal(top.march?.[w.food], 12);

    for (const params of [
      { categoryId: w.food },
      { categoryId: w.food, subcategoryId: w.lunch },
    ]) {
      const drilled = await view(params);
      assert.deepEqual(drilled.items, [{ id: w.lunch, name: "Lunch" }]);
      assert.equal(drilled.march?.[w.lunch], 12);
    }
  });

  it("refuses a category from another workspace, or of the other kind", async () => {
    const w = await seedWorld();
    const other = await seedWorkspaceAndUser();
    const elsewhere = await seedCategory(other.workspaceId, "Food", "expense");
    const salary = await seedCategory(w.ids.workspaceId, "Salary", "income");

    for (const [categoryId, error] of [
      [elsewhere, "Category not found"],
      [salary, "Category must be expense-kind"],
    ] as const) {
      const res = await chart(w, { categoryId });
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(res.json<{ error: string }>().error, error);
    }
  });

  it("drills only into a category with subcategories, and into its own", async () => {
    const w = await seedWorld();
    const rent = await seedCategory(w.ids.workspaceId, "Rent", "expense");
    const travel = await seedCategory(w.ids.workspaceId, "Travel", "expense");
    const flights = await seedSubcategory(travel, "Flights");
    const flat = "Category has no subcategories to drill into";

    for (const [params, error] of [
      [{ categoryId: rent }, flat],
      [{ categoryId: w.food, subcategoryId: flights }, "Subcategory not found"],
    ] as const) {
      const res = await chart(w, params);
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(res.json<{ error: string }>().error, error);
    }
    // Cash flow's drill too.
    const qs = new URLSearchParams({
      granularity: "monthly",
      start: "2026-01-01",
      end: "2026-05-31",
      currency: "USD",
      dimension: "outExpensesByCategory",
      categoryId: rent,
    });
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/cash-flow?${qs}`,
      headers: w.headers,
    });
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(res.json<{ error: string }>().error, flat);
  });
});

describe("chart filters in the query string", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  // March: $12 of Food › Lunch, tagged Work, $30 of Food › Dinner and
  // $8 of Food alone.
  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const food = await seedCategory(ids.workspaceId, "Food", "expense");
    const lunch = await seedSubcategory(food, "Lunch");
    const dinner = await seedSubcategory(food, "Dinner");
    const work = await seedTag(ids.workspaceId, "Work");
    for (const [subcategoryId, amount, tagIds] of [
      [lunch, 12, [work]],
      [dinner, 30, []],
      [undefined, 8, []],
    ] as const) {
      await seedTransaction({
        workspaceId: ids.workspaceId,
        userId: ids.userId,
        date: "2026-03-10",
        type: "expense",
        legs: [{ accountId: checking, amount: -usd(amount) }],
        lines: [
          {
            categoryId: food,
            ...(subcategoryId && { subcategoryId }),
            amount: usd(amount),
            tagIds: [...tagIds],
          },
        ],
      });
    }
    return { headers: authHeaders(app, ids), food, lunch, dinner, work };
  }
  type World = Awaited<ReturnType<typeof seedWorld>>;

  // Both charts, at the top: Out's four stacks, and the expense
  // categories.
  const CHARTS: [string, [string, string]][] = [
    ["cash-flow", ["dimension", "outTop"]],
    ["category-tag", ["direction", "expense"]],
  ];

  function chart(w: World, path: string, params: [string, string][]) {
    const qs = new URLSearchParams([
      ["granularity", "monthly"],
      ["start", "2026-01-01"],
      ["end", "2026-05-31"],
      ["currency", "USD"],
      ...params,
    ]);
    return app.inject({
      method: "GET",
      url: `/api/analytics/${path}?${qs}`,
      headers: w.headers,
    });
  }

  it("reads one value or many", async () => {
    const w = await seedWorld();
    for (const [path, view] of CHARTS) {
      // March's bucket added up.
      const march = async (...params: [string, string][]) => {
        const res = await chart(w, path, [view, ...params]);
        assert.equal(res.statusCode, 200, res.body);
        const bucket = res
          .json<AnalyticsChartResponse>()
          .buckets.find((b) => b.period === "2026-03");
        return Object.values(bucket ?? {}).reduce<number>(
          (sum, v) => (typeof v === "number" ? sum + v : sum),
          0,
        );
      };
      assert.equal(await march(), 50, path);
      assert.equal(await march(["hiddenIds", w.lunch]), 38, path);
      assert.equal(
        await march(["hiddenIds", w.lunch], ["hiddenIds", w.dinner]),
        8,
        path,
      );
      assert.equal(await march(["hiddenIds", `${w.food}:none`]), 42, path);
      assert.equal(await march(["hiddenIds", "loanPrincipal"]), 50, path);
      assert.equal(await march(["tagIds", w.work]), 12, path);
      assert.equal(
        await march(["tagIds", w.work], ["tagIds", "__none__"]),
        50,
        path,
      );
    }
  });

  it("refuses another workspace's tag, or a hidden id that names no row", async () => {
    const w = await seedWorld();
    const other = await seedWorkspaceAndUser();
    const elsewhere = await seedTag(other.workspaceId, "Work");
    for (const [path, view] of CHARTS) {
      const tag = await chart(w, path, [view, ["tagIds", elsewhere]]);
      assert.equal(tag.statusCode, 400, tag.body);
      assert.equal(tag.json<{ error: string }>().error, "Tag not found");
      for (const id of ["Food", "Food:none"]) {
        const hidden = await chart(w, path, [view, ["hiddenIds", id]]);
        assert.equal(hidden.statusCode, 400, hidden.body);
      }
    }
  });
});
