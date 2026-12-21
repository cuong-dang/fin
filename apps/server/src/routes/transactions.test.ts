/**
 * Transaction routes — integration tests through `app.inject()`
 * against the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { EnrichedTransaction } from "@fin/schemas";
import { eq } from "drizzle-orm";

import { db, schema } from "../db/index.js";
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

/** Every tag in the workspace, keyed by name. */
async function tagIdsByName(workspaceId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: schema.tags.id, name: schema.tags.name })
    .from(schema.tags)
    .where(eq(schema.tags.workspaceId, workspaceId));
  return new Map(rows.map((r) => [r.name, r.id]));
}

describe("transaction lines sharing a new tag", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(
      ids.workspaceId,
      "Groceries",
      "expense",
    );
    const household = await seedCategory(
      ids.workspaceId,
      "Household",
      "expense",
    );
    return { ids, checking, groceries, household };
  }

  async function getTx(
    ids: { userId: string; workspaceId: string },
    txId: string,
  ): Promise<EnrichedTransaction> {
    const res = await app.inject({
      method: "GET",
      url: `/api/transactions/${txId}`,
      headers: authHeaders(app, ids),
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<EnrichedTransaction>();
  }

  /** Tag ids on the line filed under `categoryId` (lines tag-sorted by name). */
  function lineTagIds(tx: EnrichedTransaction, categoryId: string): string[] {
    const line = tx.lines.find((l) => l.categoryId === categoryId);
    if (!line) throw new Error(`Invariant: no line under ${categoryId}`);
    return line.tags.map((t) => t.id);
  }

  // Regression: the tag lookup ran outside the write transaction, so the
  // second line couldn't see the tag the first line had just created,
  // inserted it again, and the request failed with 409 "A tag with this
  // name already exists."
  it("creates a split whose lines share a new tag", async () => {
    const { ids, checking, groceries, household } = await seedWorld();
    const costco = await seedTag(ids.workspaceId, "costco");

    const res = await app.inject({
      method: "POST",
      url: "/api/transactions",
      headers: authHeaders(app, ids),
      payload: {
        type: "expense",
        accountId: checking,
        date: "2026-03-15",
        lines: [
          {
            amount: "50.00",
            categoryId: groceries,
            tagNames: ["trip", "costco"],
          },
          { amount: "25.00", categoryId: household, tagNames: ["trip"] },
        ],
      },
    });
    assert.equal(res.statusCode, 201, res.body);

    // One "trip" row shared by both lines; the existing tag is reused.
    const tags = await tagIdsByName(ids.workspaceId);
    assert.deepEqual([...tags.keys()].sort(), ["costco", "trip"]);
    assert.equal(tags.get("costco"), costco);
    const trip = tags.get("trip")!;

    const tx = await getTx(ids, res.json<{ id: string }>().id);
    assert.deepEqual(lineTagIds(tx, groceries), [costco, trip]);
    assert.deepEqual(lineTagIds(tx, household), [trip]);
  });

  it("edits a transaction into a split whose lines share a new tag", async () => {
    const { ids, checking, groceries, household } = await seedWorld();
    const txId = await seedTransaction({
      ...ids,
      date: "2026-03-15",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(75) }],
      lines: [{ categoryId: groceries, amount: usd(75) }],
    });

    const res = await app.inject({
      method: "PATCH",
      url: `/api/transactions/${txId}`,
      headers: authHeaders(app, ids),
      payload: {
        type: "expense",
        accountId: checking,
        date: "2026-03-15",
        lines: [
          { amount: "50.00", categoryId: groceries, tagNames: ["gift"] },
          { amount: "25.00", categoryId: household, tagNames: ["gift"] },
        ],
      },
    });
    assert.equal(res.statusCode, 204, res.body);

    const tags = await tagIdsByName(ids.workspaceId);
    assert.deepEqual([...tags.keys()], ["gift"]);
    const gift = tags.get("gift")!;

    const tx = await getTx(ids, txId);
    assert.deepEqual(lineTagIds(tx, groceries), [gift]);
    assert.deepEqual(lineTagIds(tx, household), [gift]);
  });
});

describe("GET /api/transactions query", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("accepts accountId and cursor", async () => {
    const ids = await seedWorkspaceAndUser();
    const accountId = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const res = await app.inject({
      method: "GET",
      url: `/api/transactions?accountId=${accountId}&cursor=2026-03-01`,
      headers: authHeaders(app, ids),
    });
    assert.equal(res.statusCode, 200, res.body);
    // Pending rows only come back on the first page (no cursor).
    assert.deepEqual(res.json<{ pending: unknown[] }>().pending, []);
  });

  it("rejects a malformed accountId or cursor with 400", async () => {
    const headers = authHeaders(app, await seedWorkspaceAndUser());
    for (const qs of ["accountId=not-a-uuid", "cursor=yesterday"]) {
      const res = await app.inject({
        method: "GET",
        url: `/api/transactions?${qs}`,
        headers,
      });
      assert.equal(res.statusCode, 400, qs);
      assert.equal(res.json<{ error: string }>().error, "Validation failed");
    }
  });
});

// A refund counts on its original's date, so a posted refund must never
// point at a pending expense: it would count alone, on its own date.
describe("refunds and pending expenses", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function seedWorld(originalDate: string | null) {
    const ids = await seedWorkspaceAndUser();
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const groceries = await seedCategory(
      ids.workspaceId,
      "Groceries",
      "expense",
    );
    const original = await seedTransaction({
      workspaceId: ids.workspaceId,
      userId: ids.userId,
      date: originalDate,
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(100) }],
      lines: [{ categoryId: groceries, amount: usd(100) }],
    });
    return {
      ids,
      headers: authHeaders(app, ids),
      checking,
      groceries,
      original,
    };
  }

  it("rejects refunding a pending expense with 422", async () => {
    const w = await seedWorld(null);
    const res = await app.inject({
      method: "POST",
      url: "/api/transactions",
      headers: w.headers,
      payload: {
        type: "refund",
        accountId: w.checking,
        date: "2026-05-10",
        refundedTransactionId: w.original,
        lines: [{ amount: "40.00", categoryId: w.groceries }],
      },
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.deepEqual(res.json(), {
      error: "Only completed expenses can be refunded",
    });
  });

  it("won't move an expense with refunds back to pending, but allows other edits", async () => {
    const w = await seedWorld("2026-03-15");
    await seedTransaction({
      workspaceId: w.ids.workspaceId,
      userId: w.ids.userId,
      date: "2026-05-10",
      type: "refund",
      refundedTransactionId: w.original,
      legs: [{ accountId: w.checking, amount: usd(40) }],
      lines: [{ categoryId: w.groceries, amount: usd(40) }],
    });
    const patch = (fields: { pending: true } | { date: string }) =>
      app.inject({
        method: "PATCH",
        url: `/api/transactions/${w.original}`,
        headers: w.headers,
        payload: {
          type: "expense",
          accountId: w.checking,
          ...fields,
          lines: [{ amount: "120.00", categoryId: w.groceries }],
        },
      });

    const toPending = await patch({ pending: true });
    assert.equal(toPending.statusCode, 422, toPending.body);
    assert.deepEqual(toPending.json(), {
      error:
        "This expense has refunds linked to it. Delete the refunds before marking it pending.",
    });

    const redated = await patch({ date: "2026-03-16" });
    assert.equal(redated.statusCode, 204, redated.body);
  });
});

describe("transfers between any two accounts", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  it("moves money out of a loan and takes cost lines on any transfer", async () => {
    const ids = await seedWorkspaceAndUser();
    const headers = authHeaders(app, ids);
    const accountGroupId = await seedAccountGroup(ids.workspaceId);
    const account = (name: string, type: "checking_savings" | "loan") =>
      seedAccount({ workspaceId: ids.workspaceId, accountGroupId, name, type });
    const checking = await account("Checking", "checking_savings");
    const savings = await account("Savings", "checking_savings");
    const loan = await account("Personal loan", "loan");
    const fees = await seedCategory(ids.workspaceId, "Fees", "expense");

    const legs = async (payload: Record<string, unknown>) => {
      const created = await app.inject({
        method: "POST",
        url: "/api/transactions",
        headers,
        payload: { type: "transfer", date: "2026-05-01", ...payload },
      });
      assert.equal(created.statusCode, 201, created.body);
      const res = await app.inject({
        method: "GET",
        url: `/api/transactions/${created.json<{ id: string }>().id}`,
        headers,
      });
      return res
        .json<EnrichedTransaction>()
        .legs.map((l) => [l.accountName, l.amount])
        .sort();
    };

    // A personal loan paying out into checking.
    assert.deepEqual(
      await legs({
        accountId: loan,
        destinationAccountId: checking,
        amount: "5000.00",
      }),
      [
        ["Checking", "500000"],
        ["Personal loan", "-500000"],
      ],
    );
    // A fee taken out on the way between two checking accounts.
    assert.deepEqual(
      await legs({
        accountId: checking,
        destinationAccountId: savings,
        amount: "100.00",
        lines: [{ amount: "2.50", categoryId: fees }],
      }),
      [
        ["Checking", "-10000"],
        ["Savings", "9750"],
      ],
    );
  });
});

describe("a line's category and subcategory", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  /**
   * Food › Lunch, and Snacks, deleted; Travel › Flights, Travel
   * deleted; Hobby, with a March expense, and Rent, with none, both
   * without subcategories; Salary, of the other kind; and another
   * workspace's category.
   */
  async function seedWorld() {
    const ids = await seedWorkspaceAndUser();
    const checking = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: await seedAccountGroup(ids.workspaceId),
      name: "Checking",
      type: "checking_savings",
    });
    const category = (name: string, kind: "expense" | "income" = "expense") =>
      seedCategory(ids.workspaceId, name, kind);
    const food = await category("Food");
    const lunch = await seedSubcategory(food, "Lunch");
    const snacks = await seedSubcategory(food, "Snacks");
    const travel = await category("Travel");
    const flights = await seedSubcategory(travel, "Flights");
    const hobby = await category("Hobby");
    const rent = await category("Rent");
    const salary = await category("Salary", "income");
    const other = await seedWorkspaceAndUser();
    const elsewhere = await seedCategory(other.workspaceId, "Food", "expense");
    const deletedAt = new Date();
    await db
      .update(schema.subcategories)
      .set({ deletedAt })
      .where(eq(schema.subcategories.id, snacks));
    await db
      .update(schema.categories)
      .set({ deletedAt })
      .where(eq(schema.categories.id, travel));
    const hobbyTx = await seedTransaction({
      ...ids,
      date: "2026-03-10",
      type: "expense",
      legs: [{ accountId: checking, amount: -usd(10) }],
      lines: [{ categoryId: hobby, amount: usd(10) }],
    });
    return {
      ids,
      headers: authHeaders(app, ids),
      checking,
      food,
      lunch,
      snacks,
      travel,
      flights,
      hobby,
      hobbyTx,
      rent,
      salary,
      elsewhere,
    };
  }
  type World = Awaited<ReturnType<typeof seedWorld>>;

  /** A $10 expense with one line. */
  function expense(w: World, line: Record<string, string>, txId?: string) {
    return app.inject({
      method: txId ? "PATCH" : "POST",
      url: txId ? `/api/transactions/${txId}` : "/api/transactions",
      headers: w.headers,
      payload: {
        type: "expense",
        accountId: w.checking,
        date: "2026-03-15",
        lines: [{ amount: "10.00", ...line }],
      },
    });
  }

  async function refused(
    res: Awaited<ReturnType<typeof expense>>,
    statusCode: number,
    error: string,
  ) {
    assert.equal(res.statusCode, statusCode, res.body);
    assert.equal(res.json<{ error: string }>().error, error);
  }

  it("has a subcategory exactly when its category has some", async () => {
    const w = await seedWorld();
    await refused(
      await expense(w, { categoryId: w.food }),
      422,
      "Pick a subcategory of Food.",
    );
    // Refused, it leaves nothing behind: just the Hobby expense.
    const saved = await db
      .select({ id: schema.transactions.id })
      .from(schema.transactions)
      .where(eq(schema.transactions.workspaceId, w.ids.workspaceId));
    assert.deepEqual(
      saved.map((t) => t.id),
      [w.hobbyTx],
    );
    for (const line of [
      { categoryId: w.food, subcategoryId: w.lunch },
      { categoryId: w.rent },
    ]) {
      const res = await expense(w, line);
      assert.equal(res.statusCode, 201, res.body);
    }
    await refused(await expense(w, {}), 400, "Pick a category.");
  });

  it("takes only the workspace's categories of the kind, and their own subcategories", async () => {
    const w = await seedWorld();
    for (const [line, error] of [
      [{ categoryId: w.elsewhere }, "Category not found"],
      [{ categoryId: w.salary }, "Category must be expense-kind"],
      [{ categoryId: w.rent, subcategoryId: w.lunch }, "Subcategory not found"],
    ] as const) {
      await refused(await expense(w, line), 400, error);
    }
  });

  it("keeps a deleted category or subcategory, so an old transaction saves as it was", async () => {
    const w = await seedWorld();
    for (const line of [
      { categoryId: w.travel, subcategoryId: w.flights },
      { categoryId: w.food, subcategoryId: w.snacks },
    ]) {
      const res = await expense(w, line, w.hobbyTx);
      assert.equal(res.statusCode, 204, res.body);
    }
  });

  it("gives a category its first subcategory only while no transaction uses it", async () => {
    const w = await seedWorld();
    await refused(
      await expense(w, { categoryId: w.hobby, newSubcategoryName: "Models" }),
      422,
      "Hobby already has transactions, so it can't get subcategories. Create a new category instead.",
    );
    for (const line of [
      { newCategoryName: "Garden", newSubcategoryName: "Tools" },
      { categoryId: w.rent, newSubcategoryName: "Deposit" },
      { categoryId: w.food, newSubcategoryName: "Dinner" },
    ]) {
      const res = await expense(w, line);
      assert.equal(res.statusCode, 201, res.body);
      const tx = await app.inject({
        method: "GET",
        url: `/api/transactions/${res.json<{ id: string }>().id}`,
        headers: w.headers,
      });
      const [saved] = tx.json<EnrichedTransaction>().lines;
      assert.equal(saved?.subcategoryName, line.newSubcategoryName);
    }
  });
});
