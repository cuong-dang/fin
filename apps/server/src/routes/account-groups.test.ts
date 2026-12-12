/**
 * Account-group routes — integration tests through `app.inject()`
 * against the testcontainers Postgres (see `test/setup.ts`).
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { eq } from "drizzle-orm";

import { db, schema } from "../db/index.js";
import {
  seedAccount,
  seedAccountGroup,
  seedWorkspaceAndUser,
  truncateAll,
} from "../test/helpers.js";
import { authHeaders, buildTestApp, type TestApp } from "../test/http.js";

async function groupDeletedAt(groupId: string): Promise<Date | null> {
  const [row] = await db
    .select({ deletedAt: schema.accountGroups.deletedAt })
    .from(schema.accountGroups)
    .where(eq(schema.accountGroups.id, groupId));
  if (!row) throw new Error(`Invariant: group ${groupId} not found`);
  return row.deletedAt;
}

describe("DELETE /api/account-groups/:id", () => {
  let app: TestApp;
  before(async () => {
    app = await buildTestApp();
  });
  after(() => app.close());
  beforeEach(truncateAll);

  async function deleteGroup(
    ids: { userId: string; workspaceId: string },
    groupId: string,
  ) {
    return app.inject({
      method: "DELETE",
      url: `/api/account-groups/${groupId}`,
      headers: authHeaders(app, ids),
    });
  }

  // Regression: the guard used to count accounts whose *id* matched the
  // group id — always zero — so non-empty groups were deleted, and every
  // account in them vanished from the sidebar, pickers, and net worth.
  it("refuses with 409 while an account still belongs to the group", async () => {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);
    await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: groupId,
      name: "Checking",
      type: "checking_savings",
    });

    const res = await deleteGroup(ids, groupId);

    assert.equal(res.statusCode, 409, res.body);
    assert.equal(await groupDeletedAt(groupId), null, "group still active");
  });

  it("counts archived accounts too (deleting the group would hide them for good)", async () => {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);
    const accountId = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: groupId,
      name: "Old car loan",
      type: "loan",
    });
    await db
      .update(schema.accounts)
      .set({ archivedAt: new Date() })
      .where(eq(schema.accounts.id, accountId));

    const res = await deleteGroup(ids, groupId);

    assert.equal(res.statusCode, 409, res.body);
    assert.equal(await groupDeletedAt(groupId), null, "group still active");
  });

  it("deletes a group whose accounts are all deleted", async () => {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);
    const accountId = await seedAccount({
      workspaceId: ids.workspaceId,
      accountGroupId: groupId,
      name: "Closed checking",
      type: "checking_savings",
    });
    await db
      .update(schema.accounts)
      .set({ deletedAt: new Date() })
      .where(eq(schema.accounts.id, accountId));

    const res = await deleteGroup(ids, groupId);

    assert.equal(res.statusCode, 204, res.body);
    assert.notEqual(await groupDeletedAt(groupId), null, "group soft-deleted");
  });

  it("deletes an empty group", async () => {
    const ids = await seedWorkspaceAndUser();
    const groupId = await seedAccountGroup(ids.workspaceId);

    const res = await deleteGroup(ids, groupId);

    assert.equal(res.statusCode, 204, res.body);
    assert.notEqual(await groupDeletedAt(groupId), null, "group soft-deleted");
  });
});
