import {
  type CategoryWithSubs,
  type ChartItem,
  MADE_UP_ITEMS,
} from "@fin/schemas";

/**
 * Every name a category filter's hidden item can have, by id: the
 * workspace's categories and subcategories, deleted ones too (their
 * lines still count in the charts), and the charts' made-up rows.
 */
export function filterItemNames(
  categories: readonly CategoryWithSubs[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const item of MADE_UP_ITEMS) names.set(item.id, item.name);
  for (const category of categories) {
    names.set(category.id, category.name);
    for (const sub of category.subcategories) names.set(sub.id, sub.name);
  }
  return names;
}

/**
 * What a category filter lists: the chart's items, then the hidden
 * ones with nothing in view, by name. Those stay listed, unchecked, so
 * a hidden item doesn't drop off the list when another filter or the
 * window leaves it without data, which would make the filter read
 * "All categories". A hidden id `names` doesn't know, such as one saved
 * in this browser under another workspace, isn't listed.
 */
export function filterListItems(
  items: readonly ChartItem[],
  hiddenIds: readonly string[],
  names: ReadonlyMap<string, string>,
): ChartItem[] {
  const listed = new Set(items.map((item) => item.id));
  const absent: ChartItem[] = [];
  for (const id of hiddenIds) {
    const name = names.get(id);
    if (name === undefined || listed.has(id)) continue;
    listed.add(id);
    absent.push({ id, name });
  }
  absent.sort((a, b) => a.name.localeCompare(b.name));
  return [...items, ...absent];
}

/**
 * The hidden ids once the checklist shows `shownIds` of `listedIds`:
 * the listed ones left unchecked, plus the hidden ones it doesn't list,
 * which stay hidden.
 */
export function hiddenAfterChange(
  listedIds: readonly string[],
  hiddenIds: readonly string[],
  shownIds: readonly string[],
): string[] {
  return [
    ...hiddenIds.filter((id) => !listedIds.includes(id)),
    ...listedIds.filter((id) => !shownIds.includes(id)),
  ];
}
