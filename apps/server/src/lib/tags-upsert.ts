import { and, eq, inArray } from "drizzle-orm";

import { schema, type Tx } from "../db/index.js";

/**
 * Upsert each tag name for the workspace and return a `name → id` map.
 *
 * Insert-then-read, both through `tx`: one request can upsert the same
 * new name more than once (e.g., two lines of a split, or two default
 * lines of a bill / loan template, all tagged "trip"), and only the
 * transaction itself can see a tag it inserted moments earlier.
 * `ON CONFLICT DO NOTHING` also covers two requests racing to create
 * the same tag: the later insert waits, no-ops, and the read picks up
 * the winner's row.
 */
export async function upsertTags(
  tx: Tx,
  names: string[],
  workspaceId: string,
): Promise<Map<string, string>> {
  if (names.length === 0)
    throw new Error("upsertTags called with no tag names.");
  const unique = [...new Set(names)];

  await tx
    .insert(schema.tags)
    .values(unique.map((name) => ({ workspaceId, name })))
    .onConflictDoNothing({
      target: [schema.tags.workspaceId, schema.tags.name],
    });

  const rows = await tx
    .select({ id: schema.tags.id, name: schema.tags.name })
    .from(schema.tags)
    .where(
      and(
        eq(schema.tags.workspaceId, workspaceId),
        inArray(schema.tags.name, unique),
      ),
    );
  return new Map(rows.map((t) => [t.name, t.id]));
}
