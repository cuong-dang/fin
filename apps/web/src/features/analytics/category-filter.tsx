import { MultiSelectChecklist } from "@/components/multi-select-checklist";
import { listCategoriesWithDeleted } from "@/lib/endpoints";

import type { ChartItem } from "@fin/schemas";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import {
  filterItemNames,
  filterListItems,
  hiddenAfterChange,
} from "./category-filter-items";

/**
 * A chart's category filter: a checklist of the chart's own items, the
 * categories (or one category's subcategories) at the level it shows,
 * all checked until some are unchecked. Its state, from
 * `useCategoryFilter`, keeps what's hidden; the checklist works with
 * what's shown.
 *
 * Hidden items stay listed, unchecked, even with nothing in view, such
 * as a category with no lines in the account groups or tags picked.
 * So the filter reads the same whatever else changes what's in view,
 * and Select all shows them again. Their names come from the
 * workspace's categories, fetched here (see `filterListItems`).
 */
export function CategoryFilter({
  items,
  hiddenIds,
  onHiddenIdsChange,
  subcategories = false,
}: {
  /** The chart's items at its level, hidden ones included. */
  items: ChartItem[];
  hiddenIds: readonly string[];
  onHiddenIdsChange: (ids: string[]) => void;
  /** The items are one category's subcategories. */
  subcategories?: boolean;
}) {
  const categoriesQ = useQuery({
    queryKey: ["categories", { includeDeleted: true }],
    queryFn: listCategoriesWithDeleted,
  });
  const names = useMemo(
    () => filterItemNames(categoriesQ.data ?? []),
    [categoriesQ.data],
  );
  const listed = filterListItems(items, hiddenIds, names);
  const ids = listed.map((item) => item.id);
  return (
    <MultiSelectChecklist
      ariaLabel={subcategories ? "Subcategories" : "Categories"}
      noun={subcategories ? "subcategories" : "categories"}
      options={listed.map((item) => ({ value: item.id, label: item.name }))}
      value={ids.filter((id) => !hiddenIds.includes(id))}
      onChange={(shown) =>
        onHiddenIdsChange(hiddenAfterChange(ids, hiddenIds, shown))
      }
    />
  );
}
