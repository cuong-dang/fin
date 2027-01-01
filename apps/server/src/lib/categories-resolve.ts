import type { CategoryResolverInput } from "@fin/schemas";
import { and, eq, isNull } from "drizzle-orm";

import { schema, type Tx } from "../db/index.js";
import { HttpError } from "./http-error.js";

/**
 * The category and subcategory for a line, a transaction's or a bill's
 * or loan's default, creating the new ones it names. Every line's
 * category is written through here.
 *
 * The category must be the workspace's and of `kind`. The subcategory
 * is optional, whether or not the category has some; given, it must be
 * one of that category's. Deleted ones are accepted, so an old
 * transaction can still be saved as it was.
 */
export async function resolveCategory(
  tx: Tx,
  input: CategoryResolverInput,
  kind: "income" | "expense",
  workspaceId: string,
): Promise<{ categoryId: string; subcategoryId: string | null }> {
  if (!input.categoryId && !input.newCategoryName) {
    throw new HttpError(400, "Pick a category.");
  }
  if (input.categoryId && input.newCategoryName) {
    throw new Error(
      "Invariant: Expect either category id or new category name.",
    );
  }
  if (input.subcategoryId && input.newSubcategoryName) {
    throw new Error(
      "Invariant: Expect either subcategory id or new subcategory name.",
    );
  }

  const category = input.newCategoryName
    ? {
        id: await upsertCategory(tx, kind, input.newCategoryName, workspaceId),
        kind,
      }
    : await workspaceCategory(tx, input.categoryId!, workspaceId);
  if (!category) throw new HttpError(400, "Category not found");
  if (category.kind !== kind) {
    throw new HttpError(400, `Category must be ${kind}-kind`);
  }

  if (input.newSubcategoryName) {
    return {
      categoryId: category.id,
      subcategoryId: await upsertSubcategory(
        tx,
        category.id,
        input.newSubcategoryName,
      ),
    };
  }
  if (input.subcategoryId) {
    const [sub] = await tx
      .select({ id: schema.subcategories.id })
      .from(schema.subcategories)
      .where(
        and(
          eq(schema.subcategories.id, input.subcategoryId),
          eq(schema.subcategories.categoryId, category.id),
        ),
      );
    if (!sub) throw new HttpError(400, "Subcategory not found");
    return { categoryId: category.id, subcategoryId: sub.id };
  }
  return { categoryId: category.id, subcategoryId: null };
}

/** The workspace's category `id`, deleted or not. */
async function workspaceCategory(tx: Tx, id: string, workspaceId: string) {
  const [row] = await tx
    .select({ id: schema.categories.id, kind: schema.categories.kind })
    .from(schema.categories)
    .where(
      and(
        eq(schema.categories.id, id),
        eq(schema.categories.workspaceId, workspaceId),
      ),
    );
  return row;
}

/**
 * Insert a category by `(workspaceId, kind, name)`, or return the
 * existing row's id if one already exists. Needed because multi-line
 * forms (bills, transactions) can reference the same `newCategoryName`
 * across several lines in one transaction; the first insert succeeds,
 * the second would trip the partial unique index. `onConflictDoNothing`
 * + a fallback SELECT picks up the row inserted earlier in the same tx.
 */
async function upsertCategory(
  tx: Tx,
  kind: "income" | "expense",
  name: string,
  workspaceId: string,
): Promise<string> {
  const [inserted] = await tx
    .insert(schema.categories)
    .values({ workspaceId, kind, name })
    .onConflictDoNothing()
    .returning({ id: schema.categories.id });
  if (inserted) return inserted.id;

  const [existing] = await tx
    .select({ id: schema.categories.id })
    .from(schema.categories)
    .where(
      and(
        eq(schema.categories.workspaceId, workspaceId),
        eq(schema.categories.kind, kind),
        eq(schema.categories.name, name),
        isNull(schema.categories.deletedAt),
      ),
    )
    .limit(1);
  return existing.id;
}

/** Subcategory analog of `upsertCategory`, keyed by `(categoryId, name)`. */
async function upsertSubcategory(
  tx: Tx,
  categoryId: string,
  name: string,
): Promise<string> {
  const [inserted] = await tx
    .insert(schema.subcategories)
    .values({ categoryId, name })
    .onConflictDoNothing()
    .returning({ id: schema.subcategories.id });
  if (inserted) return inserted.id;

  const [existing] = await tx
    .select({ id: schema.subcategories.id })
    .from(schema.subcategories)
    .where(
      and(
        eq(schema.subcategories.categoryId, categoryId),
        eq(schema.subcategories.name, name),
        isNull(schema.subcategories.deletedAt),
      ),
    )
    .limit(1);
  return existing.id;
}
