/**
 * Net-worth analytics — integration tests against the testcontainers
 * Postgres (see `test/setup.ts`). Amounts are USD; `usd(30)` = 3000n
 * minor units, and the chart reports major units.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  seedAccount,
  seedAccountGroup,
  seedCategory,
  seedTransaction,
  seedWorkspaceAndUser,
  truncateAll,
  usd,
} from "../test/helpers.js";
import { runNetWorth } from "./analytics.js";

/** A checking account holding $1,000 from January on. */
async function seedWorld() {
  const { workspaceId, userId } = await seedWorkspaceAndUser();
  const groupId = await seedAccountGroup(workspaceId);
  const checking = await seedAccount({
    workspaceId,
    accountGroupId: groupId,
    name: "Checking",
    type: "checking_savings",
  });
  const groceries = await seedCategory(workspaceId, "Groceries", "expense");
  const salary = await seedCategory(workspaceId, "Salary", "income");
  await seedTransaction({
    workspaceId,
    userId,
    date: "2026-01-15",
    type: "income",
    legs: [{ accountId: checking, amount: usd(1000) }],
    lines: [{ categoryId: salary, amount: usd(1000) }],
  });

  const expense = (date: string | null, amount: number) =>
    seedTransaction({
      workspaceId,
      userId,
      date,
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(amount) }],
      lines: [{ categoryId: groceries, amount: usd(amount) }],
    });
  const refund = (originalId: string, date: string | null, amount: number) =>
    seedTransaction({
      workspaceId,
      userId,
      date,
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(amount) }],
      lines: [{ categoryId: groceries, amount: usd(amount) }],
    });

  return { workspaceId, expense, refund };
}

/** Net worth at the end of each month, February through May. */
async function netByMonth(workspaceId: string) {
  const res = await runNetWorth(
    {
      granularity: "monthly",
      start: "2026-02-01",
      end: "2026-05-31",
      currency: "USD",
    },
    workspaceId,
  );
  return Object.fromEntries(res.buckets.map((b) => [b.period, b.net]));
}

describe("runNetWorth — refunds and pending transactions", () => {
  beforeEach(truncateAll);

  it("books a refund on its original's date, so net worth doesn't dip and rebound", async () => {
    const w = await seedWorld();
    const originalId = await w.expense("2026-03-15", 100);
    await w.refund(originalId, "2026-05-10", 40);

    // The account held $900 at the end of March and April; net worth
    // shows the purchase net of its refund from March on.
    assert.deepEqual(await netByMonth(w.workspaceId), {
      "2026-02": 1000,
      "2026-03": 940,
      "2026-04": 940,
      "2026-05": 940,
    });
  });

  // Regression: a pending refund took its original's date, so net worth
  // counted it as cleared while the account balance didn't.
  it("leaves pending purchases and refunds out until they post", async () => {
    const w = await seedWorld();
    const originalId = await w.expense("2026-03-15", 100);
    await w.refund(originalId, null, 40);
    await w.expense(null, 25);

    assert.deepEqual(await netByMonth(w.workspaceId), {
      "2026-02": 1000,
      "2026-03": 900,
      "2026-04": 900,
      "2026-05": 900,
    });
  });
});

describe("runNetWorth — set-asides", () => {
  beforeEach(truncateAll);

  it("counts one as an asset, like checking", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const escrow = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Escrow",
      type: "set_aside",
    });
    const salary = await seedCategory(workspaceId, "Salary", "income");
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-01-15",
      type: "income",
      legs: [{ accountId: checking, amount: usd(1000) }],
      lines: [{ categoryId: salary, amount: usd(1000) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(400) },
        { accountId: escrow, amount: usd(400) },
      ],
    });

    const res = await runNetWorth(
      {
        granularity: "monthly",
        start: "2026-03-01",
        end: "2026-03-31",
        currency: "USD",
      },
      workspaceId,
    );
    assert.deepEqual(res.buckets, [
      { period: "2026-03", assets: 1000, liabilities: 0, net: 1000 },
    ]);
  });
});
