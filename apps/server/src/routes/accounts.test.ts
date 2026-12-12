/**
 * Account routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import type { Account, AccountPicker, AccountType } from "@fin/schemas";
import { eq } from "drizzle-orm";

import { db, schema } from "../db/index.js";
import {
  seedAccount,
  seedAccountGroup,
  seedCategory,
  seedWorkspaceAndUser,
  truncateAll,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

describe("loan default lines sharing a new tag", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  // Regression: same root cause as the transaction-split case — the
  // second default line couldn't see the tag the first one had just
  // created, so creating the loan account failed with 409.
  it("creates a loan account whose default lines share a new tag", async () => {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId, "Loans");
    const interest = await seedCategory(ids.workspaceId, "Interest", "expense");
    const fees = await seedCategory(ids.workspaceId, "Fees", "expense");
    const headers = authHeaders(app, ids);

    const res = await app.inject({
      method: "POST",
      url: "/api/accounts",
      headers,
      payload: {
        type: "loan",
        name: "Car loan",
        currency: "USD",
        accountGroupId: groupId,
        excludeFromNetWorth: false,
        loan: {
          amountPerPeriod: "350.00",
          frequency: "monthly",
          defaultLines: [
            { amount: "", categoryId: interest, tagNames: ["car"] },
            { amount: "2.50", categoryId: fees, tagNames: ["car"] },
          ],
        },
      },
    });
    assert.equal(res.statusCode, 201, res.body);

    const tags = await db
      .select({ id: schema.tags.id, name: schema.tags.name })
      .from(schema.tags)
      .where(eq(schema.tags.workspaceId, ids.workspaceId));
    assert.deepEqual(
      tags.map((t) => t.name),
      ["car"],
    );
    const car = tags[0]!.id;

    const accountRes = await app.inject({
      method: "GET",
      url: `/api/accounts/${res.json<{ id: string }>().id}`,
      headers,
    });
    assert.equal(accountRes.statusCode, 200, accountRes.body);
    const lines = accountRes.json<Account>().loan?.defaultLines ?? [];
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.deepEqual(
        line.tags.map((t) => t.id),
        [car],
        `line under ${line.categoryName} carries the shared tag`,
      );
    }
  });
});

describe("account pickers", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  const ALL: AccountPicker[] = [
    "expense",
    "income",
    "transfer_from",
    "transfer_to",
    "payment_from",
  ];
  const CARD: AccountPicker[] = [
    "expense",
    "income",
    "transfer_from",
    "payment_from",
  ];

  async function world() {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const accountGroupId = await seedAccountGroup(ids.workspaceId);
    return {
      headers,
      async create(type: AccountType, name: string): Promise<string> {
        const res = await app.inject({
          method: "POST",
          url: "/api/accounts",
          headers,
          payload: {
            type,
            name,
            currency: "USD",
            accountGroupId,
            excludeFromNetWorth: false,
            ...(type === "credit_card" ? { creditLimit: "1000.00" } : {}),
            ...(type === "loan"
              ? {
                  loan: {
                    amountPerPeriod: "100.00",
                    frequency: "monthly",
                    defaultLines: [],
                  },
                }
              : {}),
          },
        });
        assert.equal(res.statusCode, 201, res.body);
        return res.json<{ id: string }>().id;
      },
      /** Ticks by account name, archived accounts included. */
      async pickers(): Promise<Record<string, AccountPicker[]>> {
        const res = await app.inject({
          method: "GET",
          url: "/api/accounts",
          headers,
        });
        assert.equal(res.statusCode, 200, res.body);
        return Object.fromEntries(
          res.json<Account[]>().map((a) => [a.name, a.pickers]),
        );
      },
      save(accounts: { accountId: string; pickers: AccountPicker[] }[]) {
        return app.inject({
          method: "PUT",
          url: "/api/accounts/pickers",
          headers,
          payload: { accounts },
        });
      },
      archive(id: string) {
        return app.inject({
          method: "POST",
          url: `/api/accounts/${id}/archive`,
          headers,
        });
      },
    };
  }

  it("ticks a new account by its type", async () => {
    const w = await world();
    await w.create("loan", "Car loan");
    await w.create("checking_savings", "Checking");
    await w.create("credit_card", "Card");

    assert.deepEqual(await w.pickers(), {
      "Car loan": [],
      Checking: ALL,
      Card: CARD,
    });
  });

  it("saves the listed accounts' ticks and keeps the rest", async () => {
    const w = await world();
    const checking = await w.create("checking_savings", "Checking");
    const card = await w.create("credit_card", "Card");

    const saved = await w.save([
      { accountId: checking, pickers: ["payment_from", "income"] },
    ]);
    assert.equal(saved.statusCode, 204, saved.body);
    assert.deepEqual(await w.pickers(), {
      Checking: ["income", "payment_from"],
      Card: CARD,
    });

    // A picker can end up with nothing ticked.
    const cleared = await w.save([
      { accountId: checking, pickers: [] },
      { accountId: card, pickers: [] },
    ]);
    assert.equal(cleared.statusCode, 204, cleared.body);
    assert.deepEqual(await w.pickers(), { Checking: [], Card: [] });
  });

  it("rejects ticks for accounts that aren't active in the workspace", async () => {
    const w = await world();
    const checking = await w.create("checking_savings", "Checking");
    const card = await w.create("credit_card", "Card");
    assert.equal((await w.archive(card)).statusCode, 204);
    const theirs = await (await world()).create("checking_savings", "Theirs");

    for (const accountId of [card, theirs, randomUUID()]) {
      const res = await w.save([{ accountId, pickers: ALL }]);
      assert.equal(res.statusCode, 400, res.body);
    }
    const twice = await w.save([
      { accountId: checking, pickers: ALL },
      { accountId: checking, pickers: [] },
    ]);
    assert.equal(twice.statusCode, 400, twice.body);
  });
});

describe("default pay-from", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("can be any account, for a card or a loan", async () => {
    const ids = await seedWorkspaceAndUser();
    const accountGroupId = await seedAccountGroup(ids.workspaceId);
    const card = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId,
      name: "Card",
      type: "credit_card",
      creditLimit: 100000n,
    });
    const loan = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId,
      name: "Loan",
      type: "loan",
    });
    const create = (payload: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: "/api/accounts",
        headers: authHeaders(app, ids),
        payload: {
          currency: "USD",
          accountGroupId,
          excludeFromNetWorth: false,
          ...payload,
        },
      });

    const paidByCard = await create({
      type: "credit_card",
      name: "Card paid by a card",
      creditLimit: "1000.00",
      defaultPayFromAccountId: card,
    });
    assert.equal(paidByCard.statusCode, 201, paidByCard.body);
    const paidByLoan = await create({
      type: "loan",
      name: "Loan paid by a loan",
      defaultPayFromAccountId: loan,
      loan: {
        amountPerPeriod: "100.00",
        frequency: "monthly",
        defaultLines: [],
      },
    });
    assert.equal(paidByLoan.statusCode, 201, paidByLoan.body);
  });
});
