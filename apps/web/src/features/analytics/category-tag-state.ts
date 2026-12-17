import {
  getCategoryTag,
  listCategoriesWithDeleted,
  listTags,
} from "@/lib/endpoints";
import {
  isStringArray,
  isStringArrayOrNull,
  isStringArrayRecord,
  oneOf,
  usePersistedState,
} from "@/lib/use-persisted-state";

import type {
  CategoryChartDirection,
  ChartItem,
  Granularity,
} from "@fin/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { type DrillSeg, resolveDrill } from "./category-tag-drill";

export const DIRECTION_OPTIONS: {
  value: CategoryChartDirection;
  label: string;
}[] = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
];

// Client-side sentinel matching the server's "untagged" filter — a
// virtual tag that, when present in the selection, includes lines
// with no tags alongside any concrete tags also selected.
export const UNTAGGED = "__none__";

// Item id of the synthetic "Other" row the server emits in drill mode
// for lines with no subcategory (`null` before response shaping).
// Shares its literal with UNTAGGED by server convention, but names a
// different concept: an item id, not a tag-filter value.
const OTHER_ITEM_ID = "__none__";

/** A saved drill: a category id, then optionally one subcategory id. */
function isDrillPath(v: unknown): v is string[] {
  return isStringArray(v) && v.length <= 2;
}

// A level with nothing hidden. One shared empty list, so the hidden
// list keeps its identity across renders.
const NOTHING_HIDDEN: readonly string[] = [];

/**
 * The key a chart item goes by: the field its values sit under in each
 * bucket, its series name and its category-filter value. ChartItem
 * allows a null `id`, but the server always sends one; it keys the
 * "Other" row as "__none__".
 */
export function itemKey(item: ChartItem): string {
  if (item.id === null) {
    throw new Error(`Invariant: category-tag item "${item.name}" has no id`);
  }
  return item.id;
}

/**
 * Toolbar + drill state shared by the two "By category & tag" charts
 * (period and trend). Each chart mounts its own copy under its own
 * localStorage prefix, so the charts filter independently while the
 * filter semantics stay identical by construction.
 *
 * Direction, tag selection, the drill and the category filter all
 * persist across reloads.
 */
export function useCategoryTagState(persistPrefix: string) {
  const [direction, setDirection] = usePersistedState<CategoryChartDirection>(
    `${persistPrefix}.direction`,
    "expense",
    oneOf(["expense", "income"]),
  );

  // The drill is saved as ids only. `resolveDrill` turns them into the
  // drill using all of the workspace's categories, deleted ones too
  // (their lines still count here), so names are current. A level
  // drops off only when its id isn't one of the workspace's, as with a
  // drill saved under another account in the same browser. Until the
  // list loads, a saved drill is pending and the chart waits, rather
  // than loading the top level first.
  const [drillPath, setDrillPath] = usePersistedState<string[]>(
    `${persistPrefix}.drill`,
    [],
    isDrillPath,
  );
  const categoriesQ = useQuery({
    queryKey: ["categories", { includeDeleted: true }],
    queryFn: listCategoriesWithDeleted,
  });
  const drillPending = drillPath.length > 0 && categoriesQ.isPending;
  const drill = useMemo(
    () => resolveDrill(drillPath, categoriesQ.data ?? [], direction),
    [drillPath, categoriesQ.data, direction],
  );

  // The category filter, remembered per level: the keys (`itemKey`) of
  // the items hidden at each one. A level is the direction plus the
  // drill path, so each direction's top level and each drilled
  // category keep their own list, and categories hidden at the top
  // stay hidden after drilling in and back out. It keeps what's hidden
  // rather than what's shown because its list follows the data: a
  // category that turns up later, say next month, starts out shown.
  const [hiddenByLevel, setHiddenByLevel] = usePersistedState<
    Record<string, string[]>
  >(`${persistPrefix}.hiddenByLevel`, {}, isStringArrayRecord);
  const level = [direction, ...drill.map((s) => s.id)].join("/");
  const hiddenItemIds = hiddenByLevel[level] ?? NOTHING_HIDDEN;
  const setHiddenItemIds = (ids: string[]) =>
    setHiddenByLevel((prev) => {
      const { [level]: _, ...rest } = prev;
      return ids.length > 0 ? { ...rest, [level]: ids } : rest;
    });

  const drillInto = (seg: DrillSeg) =>
    setDrillPath([...drill.map((s) => s.id), seg.id]);
  /** depth=0 resets drill; depth=N keeps the first N segments. */
  const popTo = (depth: number) =>
    setDrillPath(drill.slice(0, depth).map((s) => s.id));

  // Tag list scoped by direction — only tags that have been used on
  // lines of the current kind show up. Switching direction triggers
  // a refetch via the queryKey.
  const tagsQ = useQuery({
    queryKey: ["tags", direction],
    queryFn: () => listTags(direction),
  });
  const tags = useMemo(() => tagsQ.data ?? [], [tagsQ.data]);

  // Multi-select for the tag filter. `null` = uninitialized (use all
  // tags including untagged, no filter sent to server); a string[] =
  // explicit user selection (`UNTAGGED` as a member is valid and
  // matches lines with no tags). Empty array = "show none".
  // Persisted; deleted tag ids simply match nothing.
  const [selectedTagIds, setSelectedTagIds] = usePersistedState<
    string[] | null
  >(`${persistPrefix}.tagIds`, null, isStringArrayOrNull);
  const allTagIds = useMemo(() => [UNTAGGED, ...tags.map((t) => t.id)], [tags]);
  const tagIdsArg = useMemo(() => {
    if (selectedTagIds === null) return undefined;
    if (
      selectedTagIds.length === allTagIds.length &&
      selectedTagIds.every((id) => allTagIds.includes(id))
    )
      return undefined;
    return selectedTagIds;
  }, [selectedTagIds, allTagIds]);

  const categorySeg = drill.find((s) => s.kind === "category");
  const subcategorySeg = drill.find((s) => s.kind === "subcategory");

  // User explicitly emptied the multi-select → show nothing. Same
  // reasoning as `CashFlowChart`: empty array serializes to no query
  // param, which the server would misread as "no filter".
  const filterIsEmpty = selectedTagIds !== null && selectedTagIds.length === 0;

  // Direction change resets the drill (different categories per kind)
  // and the tag filter (a previously-selected tag may not appear in
  // the new direction's tag list — the picker would then render an
  // empty selection). The category filter is kept per direction.
  const onDirectionChange = (next: CategoryChartDirection) => {
    setDirection(next);
    setDrillPath([]);
    // Reset to "all" since the new direction's tag list is different.
    setSelectedTagIds(null);
  };

  return {
    direction,
    drill,
    drillPending,
    drillInto,
    popTo,
    hiddenItemIds,
    setHiddenItemIds,
    tags,
    selectedTagIds,
    setSelectedTagIds,
    tagIdsArg,
    categorySeg,
    subcategorySeg,
    filterIsEmpty,
    onDirectionChange,
  };
}

export type CategoryTagState = ReturnType<typeof useCategoryTagState>;

/**
 * Chart data for the current filter/drill state. Both charts derive
 * their query from the same state shape and key structure; they fetch
 * separately because their windows differ (current period vs trailing
 * trend window).
 */
export function useCategoryTagQuery(
  state: CategoryTagState,
  base: {
    granularity: Granularity;
    start: string;
    end: string;
    currency: string;
  },
) {
  const {
    direction,
    drillPending,
    categorySeg,
    subcategorySeg,
    tagIdsArg,
    filterIsEmpty,
  } = state;
  return useQuery({
    queryKey: [
      "category-tag",
      {
        ...base,
        direction,
        categoryId: categorySeg?.id ?? null,
        subcategoryId: subcategorySeg?.id ?? null,
        tagIds: tagIdsArg ?? null,
      },
    ],
    queryFn: () =>
      getCategoryTag({
        ...base,
        direction,
        ...(categorySeg && { categoryId: categorySeg.id }),
        ...(subcategorySeg && { subcategoryId: subcategorySeg.id }),
        ...(tagIdsArg && { tagIds: tagIdsArg }),
      }),
    enabled: !!base.currency && !filterIsEmpty && !drillPending,
  });
}

/**
 * Items offered as the next drill target at the current depth:
 *
 *   depth 0 (top)            → drill into a category
 *   depth 1 (category drill) → drill into a subcategory
 *   depth 2 (subcategory)    → leaf, no further drill
 *
 * The synthetic "Other" row (lines with no subcategory in drill mode)
 * is excluded: it isn't a real subcategory, and its sentinel id would
 * fail the server's uuid validation if sent as `subcategoryId`.
 */
export function drillableItems(
  drill: DrillSeg[],
  items: ChartItem[],
): DrillSeg[] {
  if (drill.length >= 2) return [];
  const kind: DrillSeg["kind"] =
    drill.length === 0 ? "category" : "subcategory";
  return items
    .filter(
      (i): i is ChartItem & { id: string } =>
        i.id !== null && i.id !== OTHER_ITEM_ID,
    )
    .map((i) => ({ kind, id: i.id, label: i.name }));
}
