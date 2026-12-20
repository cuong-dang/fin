import type { CategoryResolverInput } from "@fin/schemas";
import { and, eq, isNull, ne } from "drizzle-orm";

import { schema, type Tx } from "../db/index.js";
import { HttpError } from "./http-error.js";

// The subcategory rule: a line has a subcategory exactly when its
// category has subcategories, deleted ones included. So a chart drills
// only into categories with subcategories, and every line there has
// one to go under.
//
// `resolveCategory` holds it for every line written. Two guards keep a
// category's lines in line with it as its subcategories change:
// `checkNewSubcategory` and `checkSubcategoryDelete`.

/**
 * The category and subcategory for a line, a transaction's or a bill's
 * or loan's default, creating the new ones it names. Every line's
 * category is written through here, so this is where the subcategory
 * rule holds.
 *
 * The category must be the workspace's and of `kind`, and the
 * subcategory one of that category's. Deleted ones are accepted, so an
 * old transaction can still be saved as it was.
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
        name: input.newCategoryName,
        kind,
      }
    : await workspaceCategory(tx, input.categoryId!, workspaceId);
  if (!category) throw new HttpError(400, "Category not found");
  if (category.kind !== kind) {
    throw new HttpError(400, `Category must be ${kind}-kind`);
  }

  if (input.newSubcategoryName) {
    await checkNewSubcategory(tx, category);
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
  if (await hasSubcategories(tx, category.id)) {
    throw new HttpError(422, `Pick a subcategory of ${category.name}.`);
  }
  return { categoryId: category.id, subcategoryId: null };
}

/**
 * Refuses `category` a new subcategory that would be its first while
 * transactions use it: their lines have no subcategory.
 */
export async function checkNewSubcategory(
  tx: Tx,
  category: { id: string; name: string },
): Promise<void> {
  if (await hasSubcategories(tx, category.id)) return;
  const [line] = await tx
    .select({ id: schema.transactionLines.id })
    .from(schema.transactionLines)
    .where(eq(schema.transactionLines.categoryId, category.id))
    .limit(1);
  if (line) {
    throw new HttpError(
      422,
      `${category.name} already has transactions, so it can't get subcategories. Create a new category instead.`,
    );
  }
}

/**
 * Refuses deleting `subcategory` when it's its category's last live
 * one, even if no line uses it: new lines in the category would have
 * none to pick.
 */
export async function checkSubcategoryDelete(
  tx: Tx,
  subcategory: { id: string; categoryId: string },
): Promise<void> {
  const [other] = await tx
    .select({ id: schema.subcategories.id })
    .from(schema.subcategories)
    .where(
      and(
        eq(schema.subcategories.categoryId, subcategory.categoryId),
        ne(schema.subcategories.id, subcategory.id),
        isNull(schema.subcategories.deletedAt),
      ),
    )
    .limit(1);
  if (other) return;
  const [category] = await tx
    .select({ name: schema.categories.name })
    .from(schema.categories)
    .where(eq(schema.categories.id, subcategory.categoryId));
  if (!category) {
    throw new Error(`Invariant: subcategory ${subcategory.id} has no category`);
  }
  throw new HttpError(
    422,
    `${category.name} needs at least one subcategory. Delete the category instead, or create a new one.`,
  );
}

/** Whether the category has a subcategory, deleted ones included. */
async function hasSubcategories(tx: Tx, categoryId: string): Promise<boolean> {
  const [sub] = await tx
    .select({ id: schema.subcategories.id })
    .from(schema.subcategories)
    .where(eq(schema.subcategories.categoryId, categoryId))
    .limit(1);
  return sub !== undefined;
}

/** The workspace's category `id`, deleted or not. */
async function workspaceCategory(tx: Tx, id: string, workspaceId: string) {
  const [row] = await tx
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      kind: schema.categories.kind,
    })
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
