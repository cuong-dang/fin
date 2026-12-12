/**
 * Account routes — integration tests through `app.inject()` against
 * the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { Account } from "@fin/schemas";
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
