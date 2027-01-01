import type { CategoryWithSubs, TransactionLineBody } from "@fin/schemas";

/**
 * The categories to ask about before saving `lines`: they have
 * subcategories, but a line of theirs has none. Left out are those set
 * not to ask, and those that already had such a line when the form
 * opened (`openedWith`), since that was answered when it was saved.
 */
export function categoriesToAsk(
  lines: TransactionLineBody[],
  openedWith: TransactionLineBody[],
  categories: CategoryWithSubs[],
): CategoryWithSubs[] {
  return categories.filter((c) => {
    const lacksSubcategory = (l: TransactionLineBody) =>
      l.categoryId === c.id && !l.subcategoryId && !l.newSubcategoryName;
    return (
      c.askForSubcategory &&
      c.subcategories.length > 0 &&
      lines.some(lacksSubcategory) &&
      !openedWith.some(lacksSubcategory)
    );
  });
}
