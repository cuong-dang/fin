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
  const SET_ASIDE: AccountPicker[] = [
    "expense",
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
            ...(type === "set_aside" ? { setAside: {} } : {}),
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
    await w.create("set_aside", "Escrow");

    assert.deepEqual(await w.pickers(), {
      "Car loan": [],
      Checking: ALL,
      Card: CARD,
      Escrow: SET_ASIDE,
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

  it("can be any account, for a card, a loan or a set-aside", async () => {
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
    const setAsidePaidByCard = await create({
      type: "set_aside",
      name: "Set-aside paid by a card",
      defaultPayFromAccountId: card,
      setAside: {},
    });
    assert.equal(setAsidePaidByCard.statusCode, 201, setAsidePaidByCard.body);

    const saved = await app.inject({
      method: "GET",
      url: `/api/accounts/${setAsidePaidByCard.json<{ id: string }>().id}`,
      headers: authHeaders(app, ids),
    });
    assert.equal(saved.json<Account>().defaultPayFromAccountId, card);
    const unknown = await create({
      type: "set_aside",
      name: "Set-aside paid by nothing",
      defaultPayFromAccountId: randomUUID(),
      setAside: {},
    });
    assert.equal(unknown.statusCode, 400, unknown.body);
  });
});

describe("set-aside accounts", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function world() {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const accountGroupId = await seedAccountGroup(ids.workspaceId);
    return {
      ids,
      accountGroupId,
      async create(name: string, setAside: Record<string, unknown>) {
        return app.inject({
          method: "POST",
          url: "/api/accounts",
          headers,
          payload: {
            type: "set_aside",
            name,
            currency: "USD",
            accountGroupId,
            excludeFromNetWorth: false,
            setAside,
          },
        });
      },
      update(id: string, payload: Record<string, unknown>) {
        return app.inject({
          method: "PATCH",
          url: `/api/accounts/${id}`,
          headers,
          payload: { accountGroupId, ...payload },
        });
      },
      async plan(id: string): Promise<Account["setAside"]> {
        const res = await app.inject({
          method: "GET",
          url: `/api/accounts/${id}`,
          headers,
        });
        assert.equal(res.statusCode, 200, res.body);
        return res.json<Account>().setAside;
      },
    };
  }

  it("creates one with or without a plan, and reports the plan back", async () => {
    const w = await world();
    const created = {
      escrow: await w.create("Escrow", {
        amountPerPeriod: "400.00",
        frequency: "monthly",
      }),
      vacation: await w.create("Vacation", { goal: "3000" }),
      // Blank strings are what the form sends for fields left empty.
      rainyDay: await w.create("Rainy day", {
        amountPerPeriod: "",
        frequency: "",
        goal: "",
      }),
    };
    const ids: Record<string, string> = {};
    for (const [key, res] of Object.entries(created)) {
      assert.equal(res.statusCode, 201, res.body);
      ids[key] = res.json<{ id: string }>().id;
    }

    assert.deepEqual(await w.plan(ids.escrow!), {
      amountPerPeriod: "40000",
      frequency: "monthly",
      goal: null,
    });
    assert.deepEqual(await w.plan(ids.vacation!), {
      amountPerPeriod: null,
      frequency: null,
      goal: "300000",
    });
    assert.deepEqual(await w.plan(ids.rainyDay!), {
      amountPerPeriod: null,
      frequency: null,
      goal: null,
    });
  });

  it("refuses half a plan, and negative amounts", async () => {
    const w = await world();
    for (const setAside of [
      { amountPerPeriod: "400.00" },
      { frequency: "monthly" },
      { amountPerPeriod: "-400", frequency: "monthly" },
      { goal: "-3000" },
    ]) {
      const res = await w.create("Escrow", setAside);
      assert.equal(
        res.statusCode,
        400,
        `${JSON.stringify(setAside)}: ${res.body}`,
      );
    }
  });

  it("reads a zero amount or goal as not set, which is how a phone clears one", async () => {
    const w = await world();
    const created = await w.create("Escrow", {
      amountPerPeriod: "400.00",
      frequency: "monthly",
      goal: "0",
    });
    assert.equal(created.statusCode, 201, created.body);
    const escrow = created.json<{ id: string }>().id;
    assert.deepEqual(await w.plan(escrow), {
      amountPerPeriod: "40000",
      frequency: "monthly",
      goal: null,
    });

    // The keypad commits "0.00" once cleared. The form still sends the
    // frequency, which goes with the amount.
    const update = (setAside: Record<string, unknown>) =>
      w.update(escrow, { type: "set_aside", name: "Escrow", setAside });
    let res = await update({
      amountPerPeriod: "400.00",
      frequency: "monthly",
      goal: "5000",
    });
    assert.equal(res.statusCode, 204, res.body);
    res = await update({
      amountPerPeriod: "0.00",
      frequency: "monthly",
      goal: "0.00",
    });
    assert.equal(res.statusCode, 204, res.body);
    assert.deepEqual(await w.plan(escrow), {
      amountPerPeriod: null,
      frequency: null,
      goal: null,
    });

    // A zero amount with no frequency, as before one is picked.
    res = await update({ amountPerPeriod: "0", goal: "5000" });
    assert.equal(res.statusCode, 204, res.body);
    assert.deepEqual(await w.plan(escrow), {
      amountPerPeriod: null,
      frequency: null,
      goal: "500000",
    });
  });

  it("rewrites the plan as a whole, and keeps the type it was created with", async () => {
    const w = await world();
    const created = await w.create("Escrow", {
      amountPerPeriod: "400.00",
      frequency: "monthly",
      goal: "5000",
    });
    const escrow = created.json<{ id: string }>().id;

    const updated = await w.update(escrow, {
      type: "set_aside",
      name: "Escrow",
      setAside: { goal: "6000" },
    });
    assert.equal(updated.statusCode, 204, updated.body);
    assert.deepEqual(await w.plan(escrow), {
      amountPerPeriod: null,
      frequency: null,
      goal: "600000",
    });

    const checking = await seedAccount({
      workspaceId: w.ids.workspaceId,
      accountGroupId: w.accountGroupId,
      name: "Checking",
      type: "checking_savings",
    });
    const intoChecking = await w.update(escrow, {
      type: "checking_savings",
      name: "Escrow",
    });
    assert.equal(intoChecking.statusCode, 400, intoChecking.body);
    const intoSetAside = await w.update(checking, {
      type: "set_aside",
      name: "Checking",
      setAside: {},
    });
    assert.equal(intoSetAside.statusCode, 400, intoSetAside.body);
  });
});
