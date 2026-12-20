import { MultiSelectChecklist } from "@/components/multi-select-checklist";

import {
  type CategoryChartDirection,
  type ChartItem,
  UNTAGGED,
} from "@fin/schemas";
import { Group, SegmentedControl } from "@mantine/core";
import type { ReactNode } from "react";

import { CategoryFilter } from "./category-filter";
import {
  type CategoryTagState,
  DIRECTION_LABEL,
  DIRECTION_OPTIONS,
  drillableItems,
} from "./category-tag-state";
import { DrillRow } from "./drill-row";

/**
 * Controls shared by the two "By category & tag" charts: the
 * Expense/Income switch, the category and tag filters, then the drill
 * breadcrumb and picker on their own row. The switch comes first
 * because it decides what both filters list.
 *
 * The category filter lists the chart's own items at the current
 * level: categories at the top, then a category's subcategories (and
 * "(No subcategory)") once drilled into it. Hidden ones stay listed
 * even when the tags picked or the window have none of their lines.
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
          <CategoryFilter
            hiddenIds={state.hiddenItemIds}
            items={items}
            subcategories={drilled}
            onHiddenIdsChange={state.setHiddenItemIds}
          />
          <MultiSelectChecklist
            ariaLabel="Tags"
            noun="tags"
            options={[
              { value: UNTAGGED.id, label: UNTAGGED.name },
              ...state.tags.map((t) => ({ value: t.id, label: t.name })),
            ]}
            value={state.selectedTagIds}
            onChange={state.setSelectedTagIds}
          />
        </Group>
      </Group>
      <DrillRow
        labels={state.drill.map((s) => s.label)}
        options={drillable.map((d) => ({ id: d.id, label: d.label }))}
        rootLabel={DIRECTION_LABEL[state.direction]}
        onPick={(id) => {
          const hit = drillable.find((d) => d.id === id);
          if (hit) state.drillInto(hit);
        }}
        onPopTo={state.popTo}
      />
    </>
  );
}
