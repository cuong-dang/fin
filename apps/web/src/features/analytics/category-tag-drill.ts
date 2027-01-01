import type {
  CategoryChartDirection,
  CategoryWithSubs,
  ChartItem,
} from "@fin/schemas";

// Two drill levels, mirroring cash-flow's category branch: a
// category, then optionally one subcategory beneath it.
export type DrillSeg =
  | { kind: "category"; id: string; label: string }
  | { kind: "subcategory"; id: string; label: string };

/**
 * Whether a chart drills into item `id`: a category with subcategories,
 * or a subcategory. Not a category without any, which has nothing under
 * it to show, nor a made-up row, such as (No subcategory).
 */
export function canDrillInto(
  categories: readonly CategoryWithSubs[],
  id: string,
): boolean {
  return categories.some(
    (c) =>
      (c.id === id && c.subcategories.length > 0) ||
      c.subcategories.some((s) => s.id === id),
  );
}

/**
 * The drill a saved path of ids (a category, then optionally one of
 * its subcategories) leads to in `categories`. The path stops at the
 * first id that isn't there (a category must also be of `direction`'s
 * kind, and have subcategories), so the chart opens at the deepest
 * level that's left. Labels come from `categories`, so renames show
 * up.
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
  if (!category || !canDrillInto(categories, category.id)) return [];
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

/**
 * Items offered as the next drill target at the current depth, of those
 * the chart drills into (`canDrillInto`):
 *
 *   depth 0 (top)            → a category
 *   depth 1 (category drill) → a subcategory
 *   depth 2 (subcategory)    → leaf, no further drill
 */
export function drillableItems(
  drill: readonly DrillSeg[],
  items: readonly ChartItem[],
  categories: readonly CategoryWithSubs[],
): DrillSeg[] {
  if (drill.length >= 2) return [];
  const kind = drill.length === 0 ? "category" : "subcategory";
  return items
    .filter((i) => canDrillInto(categories, i.id))
    .map((i) => ({ kind, id: i.id, label: i.name }));
}
