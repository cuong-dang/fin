import type { CategoryChartDirection, ChartItem } from "@fin/schemas";
import { Group, SegmentedControl } from "@mantine/core";
import type { ReactNode } from "react";

import { drillableItems } from "./category-tag-drill";
import {
  type CategoryTagState,
  DIRECTION_LABEL,
  DIRECTION_OPTIONS,
} from "./category-tag-state";
import { ChartFilterPanel } from "./chart-filter-panel";
import { DrillRow } from "./drill-row";

/**
 * Controls shared by the two "By category & tag" charts: the
 * Expense/Income switch and the filters, then the drill breadcrumb and
 * picker on their own row. The switch comes first because it decides
 * which categories the filters list.
 */
export function CategoryTagHeader({
  title,
  state,
  items,
}: {
  title: ReactNode;
  state: CategoryTagState;
  /** The chart's items at the current level, to drill into. */
  items: ChartItem[];
}) {
  const drillable = drillableItems(state.drill, items, state.categories);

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
          <ChartFilterPanel filters={state.filters} />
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
