import type { CategoryChartDirection, CategoryWithSubs } from "@fin/schemas";

// Two drill levels, mirroring cash-flow's category branch: a
// category, then optionally one subcategory beneath it.
export type DrillSeg =
  | { kind: "category"; id: string; label: string }
  | { kind: "subcategory"; id: string; label: string };

/**
 * The drill a saved path of ids (a category, then optionally one of
 * its subcategories) leads to in `categories`. The path stops at the
 * first id that isn't there (a category must also be of `direction`'s
 * kind), so the chart opens at the deepest level that's left. Labels
 * come from `categories`, so renames show up.
 */
export function resolveDrill(
  path: readonly string[],
  categories: readonly CategoryWithSubs[],
  direction: CategoryChartDirection,
): DrillSeg[] {
  const [categoryId, subcategoryId] = path;
  const category = categories.find(
    (c) => c.id === categoryId && c.kind === direction,
  );
  if (!category) return [];
  const categorySeg: DrillSeg = {
    kind: "category",
    id: category.id,
    label: category.name,
  };
  const subcategory = category.subcategories.find(
    (s) => s.id === subcategoryId,
  );
  if (!subcategory) return [categorySeg];
  return [
    categorySeg,
    { kind: "subcategory", id: subcategory.id, label: subcategory.name },
  ];
}
