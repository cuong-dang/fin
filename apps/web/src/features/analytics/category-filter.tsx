import { MultiSelectChecklist } from "@/components/multi-select-checklist";

import type { ChartItem } from "@fin/schemas";

/**
 * A chart's category filter: a checklist of the chart's own items, the
 * categories (or one category's subcategories) at the level it shows,
 * all checked until some are unchecked. Its state, from
 * `useCategoryFilter`, keeps what's hidden; the checklist works with
 * what's shown. A change covers only the items listed, so ones hidden
 * earlier that have nothing in this window stay hidden.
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
  const ids = items.map((item) => item.id);
  return (
    <MultiSelectChecklist
      ariaLabel={subcategories ? "Subcategories" : "Categories"}
      noun={subcategories ? "subcategories" : "categories"}
      options={items.map((item) => ({ value: item.id, label: item.name }))}
      value={ids.filter((id) => !hiddenIds.includes(id))}
      onChange={(shown) =>
        onHiddenIdsChange([
          ...hiddenIds.filter((id) => !ids.includes(id)),
          ...ids.filter((id) => !shown.includes(id)),
        ])
      }
    />
  );
}
