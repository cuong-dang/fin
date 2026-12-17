import { MultiSelectChecklist } from "@/components/multi-select-checklist";

import type { CategoryChartDirection, ChartItem } from "@fin/schemas";
import { Group, SegmentedControl } from "@mantine/core";
import type { ReactNode } from "react";

import {
  type CategoryTagState,
  DIRECTION_OPTIONS,
  drillableItems,
  itemKey,
  UNTAGGED,
} from "./category-tag-state";
import { DrillBreadcrumb } from "./drill-breadcrumb";
import { DrillPicker } from "./drill-picker";

/**
 * Controls shared by the two "By category & tag" charts: the
 * Expense/Income switch, the category and tag filters, then the drill
 * breadcrumb and picker on their own row. The switch comes first
 * because it decides what both filters list.
 *
 * The category filter lists the chart's own items at the current
 * level: categories at the top, then a category's subcategories (and
 * Other) once drilled into it.
 */
export function CategoryTagHeader({
  title,
  state,
  items,
}: {
  title: ReactNode;
  state: CategoryTagState;
  /** The chart's items at the current level, hidden ones included. */
  items: ChartItem[];
}) {
  const keys = items.map(itemKey);
  const drilled = state.drill.length > 0;
  const drillable = drillableItems(state.drill, items);

  return (
    <>
      <Group justify="space-between">
        {title}
        <Group>
          <SegmentedControl
            data={DIRECTION_OPTIONS}
            value={state.direction}
            onChange={(v) =>
              state.onDirectionChange(v as CategoryChartDirection)
            }
          />
          {/* The state keeps what's hidden; the checklist works with
              what's shown. A change covers only the items listed, so
              ones hidden earlier that have nothing in this window
              stay hidden. */}
          <MultiSelectChecklist
            allLabel={drilled ? "All subcategories" : "All categories"}
            ariaLabel={drilled ? "Subcategories" : "Categories"}
            options={items.map((item) => ({
              value: itemKey(item),
              label: item.name,
            }))}
            value={keys.filter((k) => !state.hiddenItemIds.includes(k))}
            onChange={(shown) =>
              state.setHiddenItemIds([
                ...state.hiddenItemIds.filter((k) => !keys.includes(k)),
                ...keys.filter((k) => !shown.includes(k)),
              ])
            }
          />
          <MultiSelectChecklist
            allLabel="All tags"
            ariaLabel="Tags"
            options={[
              { value: UNTAGGED, label: "Untagged" },
              ...state.tags.map((t) => ({ value: t.id, label: t.name })),
            ]}
            value={state.selectedTagIds}
            onChange={state.setSelectedTagIds}
          />
        </Group>
      </Group>
      <Group>
        <DrillBreadcrumb
          labels={state.drill.map((s) => s.label)}
          onPopTo={state.popTo}
        />
        <DrillPicker
          options={drillable.map((d) => ({ id: d.id, label: d.label }))}
          onPick={(id) => {
            const hit = drillable.find((d) => d.id === id);
            if (hit) state.drillInto(hit);
          }}
        />
      </Group>
    </>
  );
}
