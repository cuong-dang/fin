import { MEDIUM_WEIGHT } from "@/theme";

import { Breadcrumbs, Button, Text } from "@mantine/core";

/**
 * Drill-state breadcrumb, shown once drilled; at the top level there's
 * nothing to show, so it renders nothing. The first crumb names the top
 * level, such as Expense or Out, then comes one per drilled level. Each
 * crumb is a button that pops the drill back to its depth, except the
 * last: plain text in the buttons' weight, marking the current
 * position. The caller computes the labels — this component is
 * state-shape agnostic.
 */
export function DrillBreadcrumb({
  rootLabel,
  labels,
  onPopTo,
}: {
  rootLabel: string;
  labels: string[];
  /** depth=0 resets drill; depth=N keeps the first N segments. */
  onPopTo: (depth: number) => void;
}) {
  if (labels.length === 0) return null;
  // Crumb N is depth N: the top level, then each drilled level.
  const crumbs = [rootLabel, ...labels];
  return (
    <Breadcrumbs separator="›">
      {crumbs.map((label, depth) =>
        depth === labels.length ? (
          <Text key={depth} fw={MEDIUM_WEIGHT}>
            {label}
          </Text>
        ) : (
          <Button
            key={depth}
            size="compact-sm"
            variant="subtle"
            onClick={() => onPopTo(depth)}
          >
            {label}
          </Button>
        ),
      )}
    </Breadcrumbs>
  );
}
