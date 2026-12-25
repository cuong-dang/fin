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
import { ChartTitle } from "./chart-title";
import { DrillRow } from "./drill-row";

/**
 * The header shared by the two "By category & tag" charts: the title
 * row, with the Expense/Income switch and the filters at its end, then
 * the drill breadcrumb and picker on their own row. The switch comes
 * first because it decides which categories the filters list. `title`,
 * `info` and `description` are ChartTitle's.
 */
export function CategoryTagHeader({
  title,
  info,
  description,
  state,
  items,
}: {
  title: string;
  info: ReactNode;
  description?: ReactNode;
  state: CategoryTagState;
  /** The chart's items at the current level, to drill into. */
  items: ChartItem[];
}) {
  const drillable = drillableItems(state.drill, items, state.categories);

  return (
    <>
      <ChartTitle
        description={description}
        info={info}
        right={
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
        }
        title={title}
      />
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
