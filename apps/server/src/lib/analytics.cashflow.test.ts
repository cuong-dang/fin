/**
 * Cash-flow analytics — integration tests against a real Postgres
 * spun up via testcontainers (see `test/setup.ts`). Each test seeds
 * the minimum data it needs, runs the corresponding `runCashFlow`
 * dimension, and asserts on the wire response.
 *
 * Conventions:
 *   - One workspace per test (via `seedWorkspaceAndUser`); analytics
 *     filter by workspaceId, so beforeEach TRUNCATE is paranoia
 *     rather than necessity — kept anyway to make any cross-test
 *     leak loud.
 *   - All amounts USD, two-decimal. `usd(30)` = 3000n minor units.
 *   - Tests assert on `buckets` (period → series → number) rather
 *     than on the SQL aggregate shape, so they don't break if
 *     handlers change query strategy.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  type AnalyticsChartResponse,
  type CashFlowDimension,
  type CashFlowQuery,
  LOAN_DISBURSEMENTS,
  LOAN_PRINCIPAL,
  NO_SUBCATEGORY,
  SET_ASIDES,
  UNTAGGED,
} from "@fin/schemas";

import {
  seedAccount,
  seedAccountGroup,
  seedBill,
  seedCategory,
  seedSubcategory,
  seedTag,
  seedTransaction,
  type SeedTxOpts,
  seedWorkspaceAndUser,
  truncateAll,
  usd,
} from "../test/helpers.js";
import { runCashFlow, runCategoryTag } from "./analytics.js";

// March + April. Aggregation tests seed in both months (2 in March,
// 1 in April is the common pattern) so a regression in either bucket
// or in cross-period grouping surfaces.
const WINDOW = { start: "2026-03-01", end: "2026-04-30" } as const;

describe("runCashFlow — outTop (3-bucket monthly)", () => {
  beforeEach(truncateAll);

  it("sums expenses, loan payments, and bill charges into separate buckets, per period", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const loanAcct = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Mortgage",
      type: "loan",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");

    const { db, schema } = await import("../db/index.js");
    const [bill] = await db
      .insert(schema.bills)
      .values({
        workspaceId,
        name: "Electric",
        type: "utility",
        frequency: "monthly",
        currency: "USD",
      })
      .returning({ id: schema.bills.id });

    // March: 2 plain expenses ($30 + $20 = $50), 1 loan payment ($200),
    // 1 bill charge ($50).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-22",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(200) },
        { accountId: loanAcct, amount: usd(200) },
      ],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "expense",
      billId: bill!.id,
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: utilities, amount: usd(50) }],
    });

    // April: 1 plain expense ($15) only.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-08",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(15) }],
      lines: [{ categoryId: groceries, amount: usd(15) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    const april = res.buckets.find((b) => b.period.startsWith("2026-04"))!;
    assert.equal(march.expense, 50, "March expense = 30 + 20");
    assert.equal(march.loan, 200, "March loan = single payment");
    assert.equal(march.bill, 50, "March bill = utility charge");
    assert.equal(april.expense, 15, "April expense = 15");
    assert.equal(april.loan, undefined, "April had no loan activity");
    assert.equal(april.bill, undefined, "April had no bill activity");
  });

  it("returns buckets in chronological order when periods interleave across buckets", async () => {
    // Regression: an early version of the line-aware refactor ran three
    // subqueries (bill/expense/loan) in parallel and concatenated. When
    // a period existed only in one subquery's output, it was appended
    // out of chronological order by `shapeResponse`'s Map insertion.
    // E.g., expense-only on day 1 + day 3, loan-only on day 2, produced
    // [day 1, day 3, day 2] instead of [day 1, day 2, day 3].
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const mortgage = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Mortgage",
      type: "loan",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    // Day 1: expense.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    // Day 2: loan payment (no line items).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(500) },
        { accountId: mortgage, amount: usd(500) },
      ],
    });
    // Day 3: another expense.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });

    const res = await runCashFlow(
      {
        granularity: "daily",
        currency: "USD",
        dimension: "outTop",
        start: "2026-03-01",
        end: "2026-03-31",
      },
      workspaceId,
    );

    assert.deepEqual(
      res.buckets.map((b) => b.period),
      ["2026-03-05", "2026-03-10", "2026-03-15"],
      "buckets must be chronological even when periods skip a bucket",
    );
  });

  it("splits loan payments: interest line → expense, principal → loan", async () => {
    // Loan payment with an interest line: $1500 cash out, $10 categorized
    // as interest. Loan bucket should report the $1490 principal; the $10
    // shifts to the expense bucket so cash-flow agrees with the by-cat
    // chart (which counts interest as an expense line).
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const mortgage = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Mortgage",
      type: "loan",
    });
    const interest = await seedCategory(workspaceId, "Interest", "expense");

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(1500) },
        { accountId: mortgage, amount: usd(1500) },
      ],
      lines: [{ categoryId: interest, amount: usd(10) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(
      march.loan,
      1490,
      "principal = $1500 cash out − $10 interest line",
    );
    assert.equal(march.expense, 10, "interest line lands in expense bucket");
    assert.equal(march.bill, undefined);
  });

  it("excludes expenses originating from a loan account (BNPL purchases)", async () => {
    // A loan-financed purchase (e.g., $400 couch on Affirm) lands as
    // an `expense` whose single leg is on the loan account. Cash
    // flow shouldn't show it — no cash has left the user yet. The
    // by-category chart still counts it (different handler); this
    // exclusion is specifically for the cash-flow view.
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const bnpl = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Affirm",
      type: "loan",
    });
    const shopping = await seedCategory(workspaceId, "Shopping", "expense");

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-08",
      type: "expense",
      legs: [{ accountId: bnpl, amount: -usd(400) }],
      lines: [{ categoryId: shopping, amount: usd(400) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        ...WINDOW,
      },
      workspaceId,
    );

    assert.equal(res.buckets.length, 0, "loan-account expense filtered out");
  });

  it("excludes income, adjustments, and CASA↔CASA transfers", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const savings = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Savings",
      type: "checking_savings",
    });
    const salaryCat = await seedCategory(workspaceId, "Salary", "income");

    // Income — shouldn't appear in `out` buckets.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(5000) }],
      lines: [{ categoryId: salaryCat, amount: usd(5000) }],
    });

    // Adjustment — shouldn't appear (no lines, and not a transfer).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "adjustment",
      legs: [{ accountId: checking, amount: usd(100) }],
    });

    // CASA↔CASA transfer — shouldn't appear (positive leg, no bucket).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-12",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(800) },
        { accountId: savings, amount: usd(800) },
      ],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        ...WINDOW,
      },
      workspaceId,
    );

    assert.equal(res.buckets.length, 0, "nothing to report");
  });
});

describe("runCashFlow — outLoans", () => {
  beforeEach(truncateAll);

  it("reports each loan's principal, or one loan's alone with loanId", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const car = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Car loan",
      type: "loan",
    });
    const mortgage = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Mortgage",
      type: "loan",
    });
    const interest = await seedCategory(workspaceId, "Interest", "expense");

    // March: $300 to the car loan, $40 of it interest, and $1000 to the
    // mortgage. April: $300 to the car loan.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(300) },
        { accountId: car, amount: usd(260) },
      ],
      lines: [{ categoryId: interest, amount: usd(40) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(1000) },
        { accountId: mortgage, amount: usd(1000) },
      ],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-05",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(300) },
        { accountId: car, amount: usd(300) },
      ],
    });

    const run = (loanId?: string) =>
      runCashFlow(
        {
          granularity: "monthly",
          currency: "USD",
          dimension: "outLoans",
          loanId,
          ...WINDOW,
        },
        workspaceId,
      );

    const all = await run();
    assert.deepEqual(all.items, [
      { id: car, name: "Car loan" },
      { id: mortgage, name: "Mortgage" },
    ]);
    assert.deepEqual(all.buckets, [
      { period: "2026-03", [car]: 260, [mortgage]: 1000 },
      { period: "2026-04", [car]: 300 },
    ]);
    const carOnly = await run(car);
    assert.deepEqual(carOnly.items, [{ id: car, name: "Car loan" }]);
    assert.deepEqual(carOnly.buckets, [
      { period: "2026-03", [car]: 260 },
      { period: "2026-04", [car]: 300 },
    ]);
  });
});

describe("runCashFlow — outExpenses by category", () => {
  beforeEach(truncateAll);

  it("aggregates expense lines per category, summed per period", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const dining = await seedCategory(workspaceId, "Dining", "expense");

    // March: 1 Groceries $80, 1 Dining $45.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-08",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(80) }],
      lines: [{ categoryId: groceries, amount: usd(80) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(45) }],
      lines: [{ categoryId: dining, amount: usd(45) }],
    });
    // April: 1 Groceries $20.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-12",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    const april = res.buckets.find((b) => b.period.startsWith("2026-04"))!;
    assert.equal(march[groceries], 80);
    assert.equal(march[dining], 45);
    assert.equal(april[groceries], 20);
    assert.equal(april[dining], undefined, "no dining in April");
    // Two distinct series across the whole response.
    assert.equal(res.items.length, 2);
  });

  it("excludes loan-account expenses (financed purchases wait for cash)", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const bnpl = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Affirm",
      type: "loan",
    });
    const shopping = await seedCategory(workspaceId, "Shopping", "expense");

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-08",
      type: "expense",
      legs: [{ accountId: bnpl, amount: -usd(400) }],
      lines: [{ categoryId: shopping, amount: usd(400) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    assert.equal(res.buckets.length, 0);
  });

  it("excludes bill-linked expenses (they belong to the bill bucket)", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");
    const { db, schema } = await import("../db/index.js");
    const [bill] = await db
      .insert(schema.bills)
      .values({
        workspaceId,
        name: "Electric",
        type: "utility",
        frequency: "monthly",
        currency: "USD",
      })
      .returning({ id: schema.bills.id });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "expense",
      billId: bill!.id,
      legs: [{ accountId: checking, amount: -usd(120) }],
      lines: [{ categoryId: utilities, amount: usd(120) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    assert.equal(res.buckets.length, 0, "bill-linked expense filtered out");
  });

  it("INCLUDES interest lines on loan-payment transfers (matches outTop)", async () => {
    // Loan payment with a $10 interest line. The interest line should
    // surface under its expense category when drilling into Expense —
    // same as `outTop`'s expense bucket and the by-category chart.
    // Regression for an early version of the line-aware `outTop` that
    // only updated the top-level handler.
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const mortgage = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Mortgage",
      type: "loan",
    });
    const interest = await seedCategory(workspaceId, "Interest", "expense");

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(1500) },
        { accountId: mortgage, amount: usd(1500) },
      ],
      lines: [{ categoryId: interest, amount: usd(10) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(march[interest], 10, "interest line under Interest category");
  });
});

// The web form only puts lines on a loan payment; these come through
// the API. Lines on a transfer between everyday accounts used to count
// twice in outExpenses and not at all in net.
describe("runCashFlow — a transfer's lines", () => {
  beforeEach(truncateAll);

  it("counts them once, through the leg that sent the money", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const savings = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Savings",
      type: "checking_savings",
    });
    const loan = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Personal loan",
      type: "loan",
    });
    const fees = await seedCategory(workspaceId, "Fees", "expense");

    // $100 from checking to savings less a $5 wire fee: savings gets
    // $95, so the fee is what the everyday accounts lost.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(100) },
        { accountId: savings, amount: usd(95) },
      ],
      lines: [{ categoryId: fees, amount: usd(5) }],
    });
    // $1000 from a loan less a $50 origination fee: checking gets $950.
    // The fee was added to the loan, so it counts as the loan is paid.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "transfer",
      legs: [
        { accountId: loan, amount: -usd(1000) },
        { accountId: checking, amount: usd(950) },
      ],
      lines: [{ categoryId: fees, amount: usd(50) }],
    });

    const run = (dimension: CashFlowDimension, categoryId?: string) =>
      runCashFlow(
        {
          granularity: "monthly",
          currency: "USD",
          dimension,
          categoryId,
          ...WINDOW,
        },
        workspaceId,
      );

    assert.deepEqual((await run("outTop")).buckets, [
      { period: "2026-03", expense: 5 },
    ]);
    assert.deepEqual((await run("outExpenses")).buckets, [
      { period: "2026-03", [fees]: 5 },
    ]);
    assert.deepEqual((await run("outExpensesByCategory", fees)).buckets, [
      { period: "2026-03", [NO_SUBCATEGORY.id]: 5 },
    ]);
    assert.deepEqual((await run("net")).buckets, [
      { period: "2026-03", in: 950, out: -5, net: 945 },
    ]);
  });
});

describe("runCashFlow — inTop / income", () => {
  beforeEach(truncateAll);

  it("groups income lines by category, summed per period", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const salary = await seedCategory(workspaceId, "Salary", "income");
    const freelance = await seedCategory(workspaceId, "Freelance", "income");

    // March: salary + freelance.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(6500) }],
      lines: [{ categoryId: salary, amount: usd(6500) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-22",
      type: "income",
      legs: [{ accountId: checking, amount: usd(500) }],
      lines: [{ categoryId: freelance, amount: usd(500) }],
    });
    // April: salary only.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(6700) }],
      lines: [{ categoryId: salary, amount: usd(6700) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "inTop",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    const april = res.buckets.find((b) => b.period.startsWith("2026-04"))!;
    assert.equal(march[salary], 6500);
    assert.equal(march[freelance], 500);
    assert.equal(april[salary], 6700);
    assert.equal(april[freelance], undefined);
  });
});

describe("runCashFlow — net (in / out / net per period)", () => {
  beforeEach(truncateAll);

  it("sums signed legs; net = in + out, per period", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const salary = await seedCategory(workspaceId, "Salary", "income");
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    // March: salary $6500 in, 2 expenses ($120 + $80 = $200 out).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(6500) }],
      lines: [{ categoryId: salary, amount: usd(6500) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(120) }],
      lines: [{ categoryId: groceries, amount: usd(120) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-25",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(80) }],
      lines: [{ categoryId: groceries, amount: usd(80) }],
    });
    // April: salary $6700 in only.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(6700) }],
      lines: [{ categoryId: salary, amount: usd(6700) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "net",
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    const april = res.buckets.find((b) => b.period.startsWith("2026-04"))!;
    assert.equal(march.in, 6500);
    assert.equal(march.out, -200);
    assert.equal(march.net, 6300);
    assert.equal(april.in, 6700);
    assert.equal(april.out, 0);
    assert.equal(april.net, 6700);
  });
});

describe("runCashFlow — refund handling (effective date + signed-negative)", () => {
  beforeEach(truncateAll);

  it("partially nets a same-period refund out of the expense category — $50 − $30 = $20", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: groceries, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-25",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    assert.equal(res.buckets[0]![groceries], 20);
  });

  it("fully nets a same-period refund out — $30 − $30 = $0", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-25",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      workspaceId,
    );

    // Category may be absent (zero-row short-circuit) or present
    // at 0 — both are valid per the shape contract.
    const bucket = res.buckets[0];
    if (bucket) {
      assert.equal(bucket[groceries] ?? 0, 0);
    }
  });

  it("attributes a later partial refund back to the original tx's period — March $50 − May $30 → March $20, May $0", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: groceries, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-05-10",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });

    // March: refund attributes here via effective-date, leaving $20 net.
    const march = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        start: "2026-03-01",
        end: "2026-03-31",
      },
      workspaceId,
    );
    assert.equal(march.buckets[0]![groceries], 20);

    // May: no Groceries activity — the refund didn't post here for
    // analytics purposes.
    const may = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        start: "2026-05-01",
        end: "2026-05-31",
      },
      workspaceId,
    );
    assert.equal(may.buckets.length, 0);
  });

  it("never surfaces refunds in the income (inTop) direction", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-25",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "inTop",
        ...WINDOW,
      },
      workspaceId,
    );

    // Refunds aren't income; the inTop filter is `tx.type = 'income'`.
    assert.equal(res.buckets.length, 0);
  });
});

describe("runCashFlow — drill into one expense category (outExpensesByCategory)", () => {
  beforeEach(truncateAll);

  it("returns subcategory series within the picked category, summed per period", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const produce = await seedSubcategory(groceries, "Produce");
    const meat = await seedSubcategory(groceries, "Meat");

    // March: 1 Produce + 1 Meat.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [
        { categoryId: groceries, subcategoryId: produce, amount: usd(20) },
      ],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-18",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(35) }],
      lines: [{ categoryId: groceries, subcategoryId: meat, amount: usd(35) }],
    });
    // April: 1 Produce only.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(15) }],
      lines: [
        { categoryId: groceries, subcategoryId: produce, amount: usd(15) },
      ],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpensesByCategory",
        categoryId: groceries,
        ...WINDOW,
      },
      workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    const april = res.buckets.find((b) => b.period.startsWith("2026-04"))!;
    assert.equal(march[produce], 20);
    assert.equal(march[meat], 35);
    assert.equal(april[produce], 15);
    assert.equal(april[meat], undefined);
  });

  it("puts lines with no subcategory under (No subcategory), apart from one named Other", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const other = await seedSubcategory(groceries, "Other");

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-18",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(35) }],
      lines: [{ categoryId: groceries, subcategoryId: other, amount: usd(35) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpensesByCategory",
        categoryId: groceries,
        ...WINDOW,
      },
      workspaceId,
    );

    assert.deepEqual(res.items, [NO_SUBCATEGORY, { id: other, name: "Other" }]);
    assert.deepEqual(res.buckets, [
      { period: "2026-03", [NO_SUBCATEGORY.id]: 20, [other]: 35 },
    ]);
  });
});

describe("runCashFlow — outBills / outBillsByType refund handling", () => {
  beforeEach(truncateAll);

  it("nets a refund of a bill charge back out of the bill's type bucket", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");
    const billId = await seedBill({
      workspaceId,
      name: "Electric",
      type: "utility",
    });

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      billId,
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: utilities, amount: usd(50) }],
    });
    // Refund tx has `bill_id = NULL` — the bill linkage flows through
    // `refundedTransactionId → original_tx.bill_id`. Pre-fix, the
    // refund was silently dropped from outBills because the inner
    // join keyed on `tx.bill_id` alone.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: utilities, amount: usd(30) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outBills",
        ...WINDOW,
      },
      workspaceId,
    );

    // utility bucket = 50 charge − 30 refund = 20
    assert.equal(res.buckets[0]!["utility"], 20);
  });

  it("nets the same refund out of the per-bill drill (outBillsByType)", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const entertainment = await seedCategory(
      workspaceId,
      "Entertainment",
      "expense",
    );
    const billId = await seedBill({
      workspaceId,
      name: "Netflix",
      type: "subscription",
    });

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      billId,
      legs: [{ accountId: checking, amount: -usd(15) }],
      lines: [{ categoryId: entertainment, amount: usd(15) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(15) }],
      lines: [{ categoryId: entertainment, amount: usd(15) }],
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outBillsByType",
        billType: "subscription",
        ...WINDOW,
      },
      workspaceId,
    );

    // Full netting: bucket may be absent (zero-row short-circuit) or
    // present at 0 — both valid per the shape contract.
    const bucket = res.buckets[0];
    if (bucket) {
      assert.equal(bucket[billId] ?? 0, 0);
    }
  });

  it("attributes a cross-period bill refund back to the original tx's bucket", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");
    const billId = await seedBill({
      workspaceId,
      name: "Water",
      type: "utility",
    });

    // March $50 charge, May $30 refund.
    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "expense",
      billId,
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: utilities, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-05-10",
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: utilities, amount: usd(30) }],
    });

    // March: refund attributes here via effective-date, leaving $20.
    const march = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outBills",
        start: "2026-03-01",
        end: "2026-03-31",
      },
      workspaceId,
    );
    assert.equal(march.buckets[0]!["utility"], 20);

    // May: no bill activity — the refund bucketed back into March.
    const may = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outBills",
        start: "2026-05-01",
        end: "2026-05-31",
      },
      workspaceId,
    );
    assert.equal(may.buckets.length, 0);
  });
});

// Regression: refund rows never carry `bill_id` (the bill comes through
// the original tx), but outTop and the outExpenses* drills keyed on the
// refund's own NULL `bill_id`. A refunded bill charge showed +X under
// Bills and −X under Expenses instead of netting inside Bills.
describe("runCashFlow — bill refunds outside the outBills* dimensions", () => {
  beforeEach(truncateAll);

  async function seedBillWorld() {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");
    const power = await seedSubcategory(utilities, "Power");
    const billId = await seedBill({
      workspaceId,
      name: "Electric",
      type: "utility",
    });
    return { workspaceId, userId, checking, utilities, power, billId };
  }

  /** A bill charge plus a refund of part of it, both under Utilities › Power. */
  async function seedChargeAndRefund(
    w: Awaited<ReturnType<typeof seedBillWorld>>,
    dates: { charge: string; refund: string },
  ) {
    const originalId = await seedTransaction({
      workspaceId: w.workspaceId,
      userId: w.userId,
      date: dates.charge,
      type: "expense",
      billId: w.billId,
      legs: [{ accountId: w.checking, amount: -usd(50) }],
      lines: [
        { categoryId: w.utilities, subcategoryId: w.power, amount: usd(50) },
      ],
    });
    await seedTransaction({
      workspaceId: w.workspaceId,
      userId: w.userId,
      date: dates.refund,
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: w.checking, amount: usd(30) }],
      lines: [
        { categoryId: w.utilities, subcategoryId: w.power, amount: usd(30) },
      ],
    });
  }

  /** A plain (non-bill) expense in the same category, so a leak is visible. */
  async function seedPlainExpense(
    w: Awaited<ReturnType<typeof seedBillWorld>>,
  ) {
    await seedTransaction({
      workspaceId: w.workspaceId,
      userId: w.userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: w.checking, amount: -usd(40) }],
      lines: [
        { categoryId: w.utilities, subcategoryId: w.power, amount: usd(40) },
      ],
    });
  }

  it("outTop nets a bill refund inside the bill bucket", async () => {
    const w = await seedBillWorld();
    await seedChargeAndRefund(w, {
      charge: "2026-03-05",
      refund: "2026-03-20",
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        ...WINDOW,
      },
      w.workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(march.bill, 20, "50 charge − 30 refund");
    assert.equal(march.expense, undefined, "refund doesn't leak into Expenses");
  });

  it("outTop attributes a cross-period bill refund to the charge's bill bucket", async () => {
    const w = await seedBillWorld();
    await seedChargeAndRefund(w, {
      charge: "2026-03-15",
      refund: "2026-05-10",
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outTop",
        start: "2026-03-01",
        end: "2026-05-31",
      },
      w.workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(march.bill, 20, "50 charge − 30 refund, dated to March");
    assert.equal(march.expense, undefined, "refund doesn't leak into Expenses");
    assert.equal(
      res.buckets.find((b) => b.period.startsWith("2026-05")),
      undefined,
      "nothing lands in the refund's own month",
    );
  });

  it("outExpenses leaves the category's non-bill spending untouched", async () => {
    const w = await seedBillWorld();
    await seedPlainExpense(w);
    await seedChargeAndRefund(w, {
      charge: "2026-03-05",
      refund: "2026-03-20",
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpenses",
        ...WINDOW,
      },
      w.workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(march[w.utilities], 40, "only the plain expense");
  });

  it("outExpensesByCategory leaves the subcategory's non-bill spending untouched", async () => {
    const w = await seedBillWorld();
    await seedPlainExpense(w);
    await seedChargeAndRefund(w, {
      charge: "2026-03-05",
      refund: "2026-03-20",
    });

    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "outExpensesByCategory",
        categoryId: w.utilities,
        ...WINDOW,
      },
      w.workspaceId,
    );

    const march = res.buckets.find((b) => b.period.startsWith("2026-03"))!;
    assert.equal(march[w.power], 40, "only the plain expense");
  });
});

// Regression: a pending refund took its original's date, so it counted
// as if it had cleared while every other pending row stayed out.
describe("runCashFlow — pending transactions", () => {
  beforeEach(truncateAll);

  it("counts neither a pending purchase nor a pending refund until they post", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    const originalId = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: groceries, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: null,
      type: "refund",
      refundedTransactionId: originalId,
      legs: [{ accountId: checking, amount: usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: null,
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });

    const run = (dimension: "outTop" | "outExpenses" | "net") =>
      runCashFlow(
        { granularity: "monthly", currency: "USD", dimension, ...WINDOW },
        workspaceId,
      );

    // Only the posted $50 purchase counts.
    assert.deepEqual((await run("outTop")).buckets, [
      { period: "2026-03", expense: 50 },
    ]);
    assert.deepEqual((await run("outExpenses")).buckets, [
      { period: "2026-03", [groceries]: 50 },
    ]);
    assert.deepEqual((await run("net")).buckets, [
      { period: "2026-03", in: 0, out: -50, net: -50 },
    ]);
  });
});

// The invariant on `cashFlowQuery`: out and in are each their
// categories plus one loan item, and add up to net's bars.
describe("runCashFlow — outCategories / inTop (net, item by item)", () => {
  beforeEach(truncateAll);

  const run = (
    workspaceId: string,
    dimension: CashFlowDimension,
    accountGroupIds?: string[],
  ) =>
    runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension,
        ...WINDOW,
        ...(accountGroupIds && { accountGroupIds }),
      },
      workspaceId,
    );

  /** A period's items added up: what the pace chart draws with every
   *  item checked. */
  const total = (res: AnalyticsChartResponse, period: string) => {
    const bucket = res.buckets.find((b) => b.period === period);
    return res.items.reduce(
      (sum, item) => sum + ((bucket?.[item.id] as number | undefined) ?? 0),
      0,
    );
  };

  it("breaks out down by category plus loan principal, adding up to net's out", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const cardGroupId = await seedAccountGroup(workspaceId, "Cards");
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const card = await seedAccount({
      workspaceId,
      accountGroupId: cardGroupId,
      name: "Card",
      type: "credit_card",
    });
    const loan = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Car loan",
      type: "loan",
    });
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");
    const utilities = await seedCategory(workspaceId, "Utilities", "expense");
    const interest = await seedCategory(workspaceId, "Interest", "expense");
    const electronics = await seedCategory(
      workspaceId,
      "Electronics",
      "expense",
    );
    const billId = await seedBill({
      workspaceId,
      name: "Electric",
      type: "utility",
    });

    // March, counted: $30 + $20 of groceries less a $5 refund, a $50
    // bill charge, and a $300 loan payment, $40 of it interest.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: groceries, amount: usd(30) }],
    });
    const cardGroceries = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-08",
      type: "expense",
      legs: [{ accountId: card, amount: -usd(20) }],
      lines: [{ categoryId: groceries, amount: usd(20) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "refund",
      refundedTransactionId: cardGroceries,
      legs: [{ accountId: card, amount: usd(5) }],
      lines: [{ categoryId: groceries, amount: usd(5) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      billId,
      legs: [{ accountId: checking, amount: -usd(50) }],
      lines: [{ categoryId: utilities, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-15",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(300) },
        { accountId: loan, amount: usd(260) },
      ],
      lines: [{ categoryId: interest, amount: usd(40) }],
    });
    // March, not counted: a card payment, a purchase charged to the
    // loan, an adjustment and a pending expense.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-25",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(100) },
        { accountId: card, amount: usd(100) },
      ],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-12",
      type: "expense",
      legs: [{ accountId: loan, amount: -usd(200) }],
      lines: [{ categoryId: electronics, amount: usd(200) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-28",
      type: "adjustment",
      legs: [{ accountId: checking, amount: -usd(7) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: null,
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(9) }],
      lines: [{ categoryId: groceries, amount: usd(9) }],
    });
    // April: $15 of groceries.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-02",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(15) }],
      lines: [{ categoryId: groceries, amount: usd(15) }],
    });

    const res = await run(workspaceId, "outCategories");
    assert.deepEqual(res.items, [
      LOAN_PRINCIPAL,
      { id: groceries, name: "Groceries" },
      { id: interest, name: "Interest" },
      { id: utilities, name: "Utilities" },
    ]);
    assert.deepEqual(res.buckets, [
      {
        period: "2026-03",
        [LOAN_PRINCIPAL.id]: 260,
        [groceries]: 45,
        [interest]: 40,
        [utilities]: 50,
      },
      { period: "2026-04", [groceries]: 15 },
    ]);
    const net = await run(workspaceId, "net");
    assert.equal(net.buckets.length, 2);
    for (const b of net.buckets) {
      assert.equal(total(res, b.period), -(b.out as number), b.period);
    }

    // The card's group alone: its groceries, less the refund.
    const cards = await run(workspaceId, "outCategories", [cardGroupId]);
    assert.deepEqual(cards.buckets, [{ period: "2026-03", [groceries]: 15 }]);
    const cardsNet = await run(workspaceId, "net", [cardGroupId]);
    assert.deepEqual(cardsNet.buckets, [
      { period: "2026-03", in: 0, out: -15, net: -15 },
    ]);
  });

  it("breaks in down by category plus loan disbursements, adding up to net's in", async () => {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const cardGroupId = await seedAccountGroup(workspaceId, "Cards");
    const checking = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const savings = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Savings",
      type: "checking_savings",
    });
    const card = await seedAccount({
      workspaceId,
      accountGroupId: cardGroupId,
      name: "Card",
      type: "credit_card",
    });
    const loan = await seedAccount({
      workspaceId,
      accountGroupId: groupId,
      name: "Personal loan",
      type: "loan",
    });
    const salary = await seedCategory(workspaceId, "Salary", "income");
    const cashback = await seedCategory(workspaceId, "Cashback", "income");
    const groceries = await seedCategory(workspaceId, "Groceries", "expense");

    // March, counted: $1000 of salary, $25 of cashback on the card, and
    // $500 disbursed from the loan into checking.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(1000) }],
      lines: [{ categoryId: salary, amount: usd(1000) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-12",
      type: "income",
      legs: [{ accountId: card, amount: usd(25) }],
      lines: [{ categoryId: cashback, amount: usd(25) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-20",
      type: "transfer",
      legs: [
        { accountId: loan, amount: -usd(500) },
        { accountId: checking, amount: usd(500) },
      ],
    });
    // March, not counted: income on the loan account, a move to
    // savings, and a refund (refunds aren't income).
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-14",
      type: "income",
      legs: [{ accountId: loan, amount: usd(50) }],
      lines: [{ categoryId: salary, amount: usd(50) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-22",
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(200) },
        { accountId: savings, amount: usd(200) },
      ],
    });
    const original = await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-02",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(40) }],
      lines: [{ categoryId: groceries, amount: usd(40) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-05",
      type: "refund",
      refundedTransactionId: original,
      legs: [{ accountId: checking, amount: usd(10) }],
      lines: [{ categoryId: groceries, amount: usd(10) }],
    });
    // April: $1000 of salary.
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(1000) }],
      lines: [{ categoryId: salary, amount: usd(1000) }],
    });

    const res = await run(workspaceId, "inTop");
    assert.deepEqual(res.items, [
      LOAN_DISBURSEMENTS,
      { id: cashback, name: "Cashback" },
      { id: salary, name: "Salary" },
    ]);
    assert.deepEqual(res.buckets, [
      {
        period: "2026-03",
        [LOAN_DISBURSEMENTS.id]: 500,
        [cashback]: 25,
        [salary]: 1000,
      },
      { period: "2026-04", [salary]: 1000 },
    ]);
    const net = await run(workspaceId, "net");
    assert.equal(net.buckets.length, 2);
    for (const b of net.buckets) {
      assert.equal(total(res, b.period), b.in as number, b.period);
    }

    // The salary drill leaves out the loan account's income too.
    const salaryDrill = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension: "inByCategory",
        categoryId: salary,
        ...WINDOW,
      },
      workspaceId,
    );
    assert.deepEqual(salaryDrill.buckets, [
      { period: "2026-03", [NO_SUBCATEGORY.id]: 1000 },
      { period: "2026-04", [NO_SUBCATEGORY.id]: 1000 },
    ]);

    // The card's group alone: its cashback.
    const cards = await run(workspaceId, "inTop", [cardGroupId]);
    assert.deepEqual(cards.buckets, [{ period: "2026-03", [cashback]: 25 }]);
  });
});

describe("runCashFlow — set-asides", () => {
  beforeEach(truncateAll);

  /**
   * Checking and a card, two set-asides (escrow and a vacation fund)
   * and a mortgage.
   *
   * March: $3000 of salary; $400 into escrow; $100 into the vacation
   * fund, and $50 more in and back out across a week boundary. Escrow
   * pays $1200 of property tax and earns $5 of interest.
   *
   * April: $400 into escrow; a $300 trip on the card, paid off with
   * $300 back from the vacation fund; $100 from escrow to the
   * mortgage, $20 of it interest. Plus a deposit that's still pending.
   */
  async function seedWorld() {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(workspaceId);
    const cardGroupId = await seedAccountGroup(workspaceId, "Cards");
    const account = (
      name: string,
      type: "checking_savings" | "credit_card" | "loan" | "set_aside",
      accountGroupId = groupId,
    ) => seedAccount({ workspaceId, accountGroupId, name, type });
    const checking = await account("Checking", "checking_savings");
    const card = await account("Card", "credit_card", cardGroupId);
    const escrow = await account("Escrow", "set_aside");
    const vacation = await account("Vacation", "set_aside");
    const mortgage = await account("Mortgage", "loan");
    const salary = await seedCategory(workspaceId, "Salary", "income");
    const interest = await seedCategory(workspaceId, "Interest", "income");
    const propertyTax = await seedCategory(
      workspaceId,
      "Property tax",
      "expense",
    );
    const travel = await seedCategory(workspaceId, "Travel", "expense");
    const mortgageInterest = await seedCategory(
      workspaceId,
      "Mortgage interest",
      "expense",
    );

    const transfer = (
      date: string | null,
      from: string,
      to: string,
      amount: number,
    ) =>
      seedTransaction({
        workspaceId,
        userId,
        date,
        type: "transfer",
        legs: [
          { accountId: from, amount: -usd(amount) },
          { accountId: to, amount: usd(amount) },
        ],
      });

    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-01",
      type: "income",
      legs: [{ accountId: checking, amount: usd(3000) }],
      lines: [{ categoryId: salary, amount: usd(3000) }],
    });
    await transfer("2026-03-05", checking, escrow, 400);
    await transfer("2026-03-06", checking, vacation, 100);
    await transfer("2026-03-20", checking, vacation, 50);
    await transfer("2026-03-23", vacation, checking, 50);
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: escrow, amount: -usd(1200) }],
      lines: [{ categoryId: propertyTax, amount: usd(1200) }],
    });
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-03-31",
      type: "income",
      legs: [{ accountId: escrow, amount: usd(5) }],
      lines: [{ categoryId: interest, amount: usd(5) }],
    });

    await transfer("2026-04-05", checking, escrow, 400);
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-10",
      type: "expense",
      legs: [{ accountId: card, amount: -usd(300) }],
      lines: [{ categoryId: travel, amount: usd(300) }],
    });
    await transfer("2026-04-12", vacation, card, 300);
    await seedTransaction({
      workspaceId,
      userId,
      date: "2026-04-20",
      type: "transfer",
      legs: [
        { accountId: escrow, amount: -usd(100) },
        { accountId: mortgage, amount: usd(80) },
      ],
      lines: [{ categoryId: mortgageInterest, amount: usd(20) }],
    });
    await transfer(null, checking, escrow, 999);

    return {
      workspaceId,
      cardGroupId,
      escrow,
      vacation,
      salary,
      propertyTax,
      travel,
      mortgageInterest,
    };
  }

  const run = (
    workspaceId: string,
    dimension: CashFlowDimension,
    extra: {
      granularity?: "weekly" | "monthly";
      accountGroupIds?: string[];
      setAsideId?: string;
    } = {},
  ) =>
    runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension,
        ...WINDOW,
        ...extra,
      },
      workspaceId,
    );

  it("counts money moved in as out, and money moved back against it", async () => {
    const w = await seedWorld();

    // The round trip cancels; April's $300 back offsets its $400 in.
    assert.deepEqual((await run(w.workspaceId, "outTop")).buckets, [
      { period: "2026-03", setAside: 500 },
      { period: "2026-04", expense: 300, setAside: 100 },
    ]);
    const categories = await run(w.workspaceId, "outCategories");
    assert.deepEqual(categories.items, [
      SET_ASIDES,
      { id: w.travel, name: "Travel" },
    ]);
    assert.deepEqual(categories.buckets, [
      { period: "2026-03", [SET_ASIDES.id]: 500 },
      { period: "2026-04", [SET_ASIDES.id]: 100, [w.travel]: 300 },
    ]);
    // What left the everyday accounts: March kept $2500 of the salary,
    // and April lost $400 into escrow and $300 to the trip but got $300
    // back.
    assert.deepEqual((await run(w.workspaceId, "net")).buckets, [
      { period: "2026-03", in: 3000, out: -500, net: 2500 },
      { period: "2026-04", in: 0, out: -400, net: -400 },
    ]);

    // Only the card's group: the trip and the $300 that paid it off.
    const cards = await run(w.workspaceId, "outCategories", {
      accountGroupIds: [w.cardGroupId],
    });
    assert.deepEqual(cards.buckets, [
      { period: "2026-04", [SET_ASIDES.id]: -300, [w.travel]: 300 },
    ]);
  });

  it("breaks the set-asides out per account, or one alone with setAsideId", async () => {
    const w = await seedWorld();

    const all = await run(w.workspaceId, "outSetAsides");
    assert.deepEqual(all.items, [
      { id: w.escrow, name: "Escrow" },
      { id: w.vacation, name: "Vacation" },
    ]);
    assert.deepEqual(all.buckets, [
      { period: "2026-03", [w.escrow]: 400, [w.vacation]: 100 },
      { period: "2026-04", [w.escrow]: 400, [w.vacation]: -300 },
    ]);
    const vacation = await run(w.workspaceId, "outSetAsides", {
      setAsideId: w.vacation,
    });
    assert.deepEqual(vacation.buckets, [
      { period: "2026-03", [w.vacation]: 100 },
      { period: "2026-04", [w.vacation]: -300 },
    ]);
  });

  it("leaves out what happens on a set-aside, which the category charts count", async () => {
    const w = await seedWorld();

    // Escrow's interest isn't cash in, and its tax isn't cash out
    // (outTop above has no March expense), nor is its payment to the
    // mortgage (see below). The category charts count the tax and the
    // payment's interest.
    assert.deepEqual((await run(w.workspaceId, "inTop")).buckets, [
      { period: "2026-03", [w.salary]: 3000 },
    ]);

    const spending = await runCategoryTag(
      {
        granularity: "monthly",
        currency: "USD",
        direction: "expense",
        ...WINDOW,
      },
      w.workspaceId,
    );
    assert.deepEqual(spending.buckets, [
      { period: "2026-03", [w.propertyTax]: 1200 },
      { period: "2026-04", [w.mortgageInterest]: 20, [w.travel]: 300 },
    ]);
  });

  it("doesn't count a loan payment from a set-aside, which counted going in", async () => {
    const w = await seedWorld();
    const april = async (dimension: CashFlowDimension) =>
      (await run(w.workspaceId, dimension)).buckets.find(
        (b) => b.period === "2026-04",
      );

    // April's $100 from escrow to the mortgage, $20 of it interest,
    // touches no everyday account: that money counted as out when it
    // went into escrow. So Out has no loan stack and no expense but
    // the trip, and Net's out stays $400: the $400 into escrow and the
    // $300 trip, less the $300 back.
    assert.deepEqual(await april("outTop"), {
      period: "2026-04",
      expense: 300,
      setAside: 100,
    });
    assert.deepEqual(await april("net"), {
      period: "2026-04",
      in: 0,
      out: -400,
      net: -400,
    });
    assert.deepEqual((await run(w.workspaceId, "outLoans")).buckets, []);
  });

  it("adds up to the same total weekly as monthly", async () => {
    const w = await seedWorld();
    const setAsideTotal = async (granularity: "weekly" | "monthly") => {
      const res = await run(w.workspaceId, "outCategories", { granularity });
      return res.buckets.reduce(
        (sum, b) => sum + ((b[SET_ASIDES.id] as number | undefined) ?? 0),
        0,
      );
    };

    // The $50 round trip lands in two weeks but one month.
    assert.equal(await setAsideTotal("weekly"), 600);
    assert.equal(await setAsideTotal("monthly"), 600);
  });
});

describe("runCashFlow — filters", () => {
  beforeEach(truncateAll);

  /**
   * March, all on checking: $30 of Food › Groceries and $20 of Food ›
   * Dining, tagged Trip; a $100 rent bill; a $300 loan payment, $40 of
   * it interest; $50 into escrow; $1000 of salary; and $500 from the
   * loan.
   */
  async function seedWorld() {
    const { workspaceId, userId } = await seedWorkspaceAndUser();
    const accountGroupId = await seedAccountGroup(workspaceId);
    const account = (
      name: string,
      type: "checking_savings" | "loan" | "set_aside",
    ) => seedAccount({ workspaceId, accountGroupId, name, type });
    const checking = await account("Checking", "checking_savings");
    const loan = await account("Car loan", "loan");
    const escrow = await account("Escrow", "set_aside");
    const food = await seedCategory(workspaceId, "Food", "expense");
    const groceries = await seedSubcategory(food, "Groceries");
    const dining = await seedSubcategory(food, "Dining");
    const rent = await seedCategory(workspaceId, "Rent", "expense");
    const interest = await seedCategory(workspaceId, "Interest", "expense");
    const salary = await seedCategory(workspaceId, "Salary", "income");
    const trip = await seedTag(workspaceId, "Trip");
    const billId = await seedBill({ workspaceId, name: "Rent", type: "other" });

    const tx = (opts: Omit<SeedTxOpts, "workspaceId" | "userId" | "date">) =>
      seedTransaction({ workspaceId, userId, date: "2026-03-10", ...opts });
    const transfer = (from: string, to: string, amount: number) => [
      { accountId: from, amount: -usd(amount) },
      { accountId: to, amount: usd(amount) },
    ];
    await tx({
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(30) }],
      lines: [{ categoryId: food, subcategoryId: groceries, amount: usd(30) }],
    });
    await tx({
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(20) }],
      lines: [
        {
          categoryId: food,
          subcategoryId: dining,
          amount: usd(20),
          tagIds: [trip],
        },
      ],
    });
    await tx({
      type: "expense",
      billId,
      legs: [{ accountId: checking, amount: -usd(100) }],
      lines: [{ categoryId: rent, amount: usd(100) }],
    });
    await tx({
      type: "transfer",
      legs: [
        { accountId: checking, amount: -usd(300) },
        { accountId: loan, amount: usd(260) },
      ],
      lines: [{ categoryId: interest, amount: usd(40) }],
    });
    await tx({ type: "transfer", legs: transfer(checking, escrow, 50) });
    await tx({
      type: "income",
      legs: [{ accountId: checking, amount: usd(1000) }],
      lines: [{ categoryId: salary, amount: usd(1000) }],
    });
    await tx({ type: "transfer", legs: transfer(loan, checking, 500) });
    return {
      workspaceId,
      food,
      groceries,
      dining,
      rent,
      interest,
      salary,
      trip,
    };
  }
  type World = Awaited<ReturnType<typeof seedWorld>>;

  /** March's bucket, if any. */
  async function march(
    w: World,
    dimension: CashFlowDimension,
    extra: Pick<CashFlowQuery, "hiddenIds" | "tagIds" | "categoryId"> = {},
  ) {
    const res = await runCashFlow(
      {
        granularity: "monthly",
        currency: "USD",
        dimension,
        ...WINDOW,
        ...extra,
      },
      w.workspaceId,
    );
    return res.buckets.find((b) => b.period === "2026-03");
  }
  const everything = {
    period: "2026-03",
    expense: 90,
    bill: 100,
    loan: 260,
    setAside: 50,
  };

  it("hides a subcategory, a category or a made-up row from every view", async () => {
    const w = await seedWorld();
    const outTop = (hiddenIds: string[]) => march(w, "outTop", { hiddenIds });

    assert.deepEqual(await outTop([]), everything);
    assert.deepEqual(await outTop([w.dining]), { ...everything, expense: 70 });
    assert.deepEqual(await outTop([w.food]), { ...everything, expense: 40 });
    // Hiding the interest doesn't make it principal.
    assert.deepEqual(await outTop([w.interest]), {
      ...everything,
      expense: 50,
    });
    assert.deepEqual(await outTop([w.rent, LOAN_PRINCIPAL.id, SET_ASIDES.id]), {
      period: "2026-03",
      expense: 90,
    });

    // Drilled in, and in and net, too.
    assert.deepEqual(
      await march(w, "outExpensesByCategory", {
        categoryId: w.food,
        hiddenIds: [w.dining],
      }),
      { period: "2026-03", [w.groceries]: 30 },
    );
    for (const [dimension, hidden] of [
      ["outLoans", LOAN_PRINCIPAL.id],
      ["outSetAsides", SET_ASIDES.id],
      ["outBills", w.rent],
    ] as const) {
      assert.equal(
        await march(w, dimension, { hiddenIds: [hidden] }),
        undefined,
        dimension,
      );
    }
    assert.deepEqual(
      await march(w, "inTop", { hiddenIds: [LOAN_DISBURSEMENTS.id] }),
      { period: "2026-03", [w.salary]: 1000 },
    );
    assert.deepEqual(
      await march(w, "net", { hiddenIds: [w.food, LOAN_DISBURSEMENTS.id] }),
      { period: "2026-03", in: 1000, out: -450, net: 550 },
    );
  });

  it("keeps the picked tags' lines, a transfer's other side counting as untagged", async () => {
    const w = await seedWorld();
    const outTop = (tagIds: string[]) => march(w, "outTop", { tagIds });

    assert.deepEqual(await outTop([w.trip]), {
      period: "2026-03",
      expense: 20,
    });
    assert.deepEqual(await outTop([UNTAGGED.id]), {
      ...everything,
      expense: 70,
    });
    assert.deepEqual(await outTop([w.trip, UNTAGGED.id]), everything);
    assert.deepEqual(await march(w, "inTop", { tagIds: [UNTAGGED.id] }), {
      period: "2026-03",
      [LOAN_DISBURSEMENTS.id]: 500,
      [w.salary]: 1000,
    });
    assert.equal(await march(w, "net", { tagIds: [] }), undefined);
    // Both filters at once: the Trip line is Dining.
    assert.equal(
      await march(w, "net", { tagIds: [w.trip], hiddenIds: [w.dining] }),
      undefined,
    );
  });
});
