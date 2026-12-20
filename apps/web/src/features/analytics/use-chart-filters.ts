import { listCategoriesWithDeleted, listTags } from "@/lib/endpoints";
import { isStringArray, usePersistedState } from "@/lib/use-persisted-state";

import { type ChartFilters, UNTAGGED } from "@fin/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import {
  checkedLeaves,
  type FilterNode,
  type FilterScope,
  filterTree,
  hiddenAfter,
  hiddenInTree,
} from "./filter-tree";
import { useListFilter } from "./use-list-filter";

/**
 * A chart's filters (`chartFilters` in @fin/schemas), saved under
 * `storageKey` and shown by `ChartFilterPanel`: the rows of its
 * category tree left unchecked, and its pick of tags (see
 * `useListFilter`), `UNTAGGED` among them.
 *
 * The hidden ids are one list for all of the chart's views. A category
 * is of one kind, so each view's tree (`filterTree`) shows its own, and
 * only those go to the server. The tree lists deleted categories too,
 * when lines still use them, since those lines still count. The tags
 * are the workspace's, the same in every view.
 */
export function useChartFilters(storageKey: string, scope: FilterScope) {
  const categoriesQ = useQuery({
    queryKey: ["categories", { includeDeleted: true }],
    queryFn: listCategoriesWithDeleted,
  });
  const [hidden, setHidden] = usePersistedState<string[]>(
    `${storageKey}.hiddenIds`,
    [],
    isStringArray,
  );
  const tree = useMemo(
    () => filterTree(scope, categoriesQ.data ?? []),
    [scope, categoriesQ.data],
  );
  const checked = useMemo(() => checkedLeaves(tree, hidden), [tree, hidden]);
  // If the categories fail to load, the hidden ids go out as saved.
  const hiddenIds = useMemo(
    () => (categoriesQ.data ? hiddenInTree(tree, hidden) : hidden),
    [categoriesQ.data, tree, hidden],
  );

  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: () => listTags() });
  // A stable list: Mantine's `Tree` starts over whenever its data
  // changes.
  const tagTree = useMemo<FilterNode[]>(
    () =>
      [UNTAGGED, ...(tagsQ.data ?? [])].map((t) => ({
        value: t.id,
        label: t.name,
      })),
    [tagsQ.data],
  );
  const tagIds = useMemo(
    () => tagsQ.data && tagTree.map((t) => t.value),
    [tagsQ.data, tagTree],
  );
  const tags = useListFilter(`${storageKey}.tagIds`, tagIds, tagsQ.isPending);
  const checkedTags = useMemo(
    () => tags.selected ?? tagTree.map((t) => t.value),
    [tags.selected, tagTree],
  );

  const query = useMemo<ChartFilters>(
    () => ({
      ...(hiddenIds.length > 0 && { hiddenIds }),
      ...(tags.arg && { tagIds: tags.arg }),
    }),
    [hiddenIds, tags.arg],
  );

  return {
    tree,
    checked,
    setChecked: (next: string[]) => setHidden(hiddenAfter(tree, hidden, next)),
    tagTree,
    checkedTags,
    setCheckedTags: tags.setSelected,
    /** The filters to send with the chart's query. */
    query,
    /** Something in this view is filtered out. */
    filtered: hiddenIds.length > 0 || tags.arg !== undefined,
    /**
     * No tag is picked, so nothing can show. Callers skip the fetch:
     * an empty list can't go in a query string.
     */
    isEmpty: tags.isEmpty,
    /** A saved filter waits for its list, so callers hold the fetch. */
    pending: (hidden.length > 0 && categoriesQ.isPending) || tags.pending,
    /** Shows everything in this view, leaving other views' rows hidden. */
    reset: () => {
      setHidden(hidden.filter((id) => !hiddenIds.includes(id)));
      tags.setSelected(null);
    },
  };
}

export type ChartFiltersState = ReturnType<typeof useChartFilters>;
