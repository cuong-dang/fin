import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";
import { MultiSelectChecklist } from "@/components/multi-select-checklist";

import type { CategoryChartDirection, Granularity } from "@fin/schemas";
import { Card, Group, SegmentedControl, Stack } from "@mantine/core";

import {
  DIRECTION_OPTIONS,
  drillableItems,
  UNTAGGED,
  useCategoryTagQuery,
  useCategoryTagState,
} from "./category-tag-state";
import { ChartTitle } from "./chart-title";
import { DrillBreadcrumb } from "./drill-breadcrumb";
import { DrillPicker } from "./drill-picker";
import { SortedBarChart } from "./sorted-bar-chart";
import { useCurrencyFormatters } from "./use-currency-formatters";

/**
 * "By category & tag (trend)" chart — per-period stacks across the
 * window. Mirrors the cash-flow chart's shape (toolbar + breadcrumb +
 * picker over a SortedBarChart). Filter/drill state and the data
 * query are shared with the period variant via category-tag-state;
 * this instance persists under its own key prefix.
 *
 * Unlike cash-flow's `out` direction, this chart counts every
 * expense/income line wherever it originates, including loan-account
 * expenses (financed purchases) and bill-charged lines. The server's
 * by-category-&-tag query doesn't filter on `accounts.type` or
 * `bill_id`.
 */
export function CategoryTagChart({
  granularity,
  start,
  end,
  currency,
  withPointLabels,
}: {
  granularity: Granularity;
  start: string;
  end: string;
  currency: string;
  withPointLabels: boolean;
}) {
  const state = useCategoryTagState("fin:charts.category-tag");
  const q = useCategoryTagQuery(state, { granularity, start, end, currency });

  const items = q.data?.items ?? [];
  const buckets = q.data?.buckets ?? [];

  // Null ids ("Other" synthetic bucket — lines with no subcategory in
  // drill mode) get a sentinel so the row stays addressable.
  // SortedBarChart re-orders the series for stacking and assigns
  // palette colors by rank; we just need each entry to have a stable
  // name/label.
  const series = items.map((item) => ({
    name: String(item.id ?? "__other__"),
    label: item.name,
  }));

  const fmt = useCurrencyFormatters(currency);

  const drillable = drillableItems(state.drill, items);

  const error = loadError(q);

  return (
    <Card>
      <Stack>
        <Group justify="space-between">
          <ChartTitle
            info="Where your money goes (or comes from), broken down by category — including big-ticket items financed by loans, counted on the day you bought them. Filter by a tag to narrow further. Useful for: what am I actually spending on? Is any category creeping up?"
            title="By category & tag (trend)"
          />
          <Group>
            <SegmentedControl
              data={DIRECTION_OPTIONS}
              value={state.direction}
              onChange={(v) =>
                state.onDirectionChange(v as CategoryChartDirection)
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
            onPopTo={(depth) => state.setDrill((d) => d.slice(0, depth))}
          />
          <DrillPicker
            options={drillable.map((d) => ({ id: d.id, label: d.label }))}
            onPick={(id) => {
              const hit = drillable.find((d) => d.id === id);
              if (hit) state.setDrill((curr) => [...curr, hit]);
            }}
          />
        </Group>
        {q.isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : buckets.length === 0 ? (
          <EmptyState>No data for this view.</EmptyState>
        ) : (
          <SortedBarChart
            data={buckets}
            dataKey="period"
            h={500}
            series={series}
            withLegend
            withPointLabels={withPointLabels}
            {...(fmt && {
              valueFormatter: fmt.tooltipFormatter,
              yAxisProps: { tickFormatter: fmt.axisFormatter },
            })}
          />
        )}
      </Stack>
    </Card>
  );
}
