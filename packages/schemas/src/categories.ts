import { z } from "zod";

import { optionalTrimmedString, optionalUuid } from "./common.js";

export const categoryKind = z.enum(["income", "expense"]);
export type CategoryKind = z.infer<typeof categoryKind>;

// Shared shape used by every "line" body (transaction / bill / loan).
// Each field accepts `""` from the form layer — preprocess strips it to
// `undefined` so the resolver's XOR check sees absent rather than a
// validation failure.
export const categoryResolverInput = z.object({
  categoryId: optionalUuid,
  newCategoryName: optionalTrimmedString(1, 100),
  subcategoryId: optionalUuid,
  newSubcategoryName: optionalTrimmedString(1, 100),
});
export type CategoryResolverInput = z.infer<typeof categoryResolverInput>;

const categoryName = z.string().trim().min(1).max(100);

export const createCategoryBody = z
  .object({
    kind: categoryKind,
    name: categoryName,
  })
  .strict();
export type CreateCategoryBody = z.infer<typeof createCategoryBody>;

/**
 * A category save: what it leaves out stays as it is. That goes for a
 * subcategory in neither list too, so saving a form can't delete one
 * that was added elsewhere while the form was open.
 */
export const updateCategoryBody = z
  .object({
    name: categoryName.optional(),
    /** Renamed if it has an `id`, which must be one of the category's
     *  (400 otherwise), or else added. */
    subcategories: z
      .array(z.object({ id: z.uuid().optional(), name: categoryName }).strict())
      .optional(),
    deletedSubcategoryIds: z.array(z.uuid()).optional(),
    askForSubcategory: z.boolean().optional(),
  })
  .strict();
export type UpdateCategoryBody = z.infer<typeof updateCategoryBody>;

export const listCategoriesQuery = z.object({
  // Also list the soft-deleted categories and subcategories that
  // transaction lines still use. Those lines still count in the
  // charts, which list them in their filters and resolve a saved drill
  // against this fuller list; pickers and Settings leave it off.
  includeDeleted: z.stringbool().optional(),
});

export type CategoryWithSubs = {
  id: string;
  kind: CategoryKind;
  name: string;
  /** Ask before saving a transaction line here without a subcategory.
   *  Only matters while the category has some. */
  askForSubcategory: boolean;
  subcategories: Array<{ id: string; name: string }>;
};
