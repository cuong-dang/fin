import { Group } from "@mantine/core";

import { DrillBreadcrumb } from "./drill-breadcrumb";
import { type DrillOption, DrillPicker } from "./drill-picker";

/**
 * A chart's drill row: the breadcrumb once drilled, then the picker
 * for the next level when there's one. Renders nothing when both are
 * empty (the top level with nothing to drill into, or a view that
 * can't drill, like Cash flow's Net), so an empty row doesn't add a
 * gap above the chart.
 */
export function DrillRow({
  labels,
  options,
  onPick,
  onPopTo,
}: {
  /** One label per drilled level; empty at the top. */
  labels: string[];
  options: DrillOption[];
  onPick: (id: string) => void;
  /** depth=0 resets drill; depth=N keeps the first N segments. */
  onPopTo: (depth: number) => void;
}) {
  if (labels.length === 0 && options.length === 0) return null;
  return (
    <Group>
      <DrillBreadcrumb labels={labels} onPopTo={onPopTo} />
      <DrillPicker options={options} onPick={onPick} />
    </Group>
  );
}
