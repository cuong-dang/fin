import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";
import { getCashFlow } from "@/lib/endpoints";
import { oneOf, usePersistedState } from "@/lib/use-persisted-state";

import type { Granularity } from "@fin/schemas";
import { LineChart, type LineChartSeries } from "@mantine/charts";
import { Card, Group, SegmentedControl, Stack } from "@mantine/core";
import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { POINT_LABEL_MARGIN_RIGHT } from "./chart-config";
import { ChartFilterPanel } from "./chart-filter-panel";
import { ChartTitle } from "./chart-title";
import {
  comparisonPeriods,
  comparisonRows,
  dayOfPeriod,
  monthOfPeriod,
} from "./period-comparison";
import { useChartFilters } from "./use-chart-filters";
import { useCurrencyFormatters } from "./use-currency-formatters";
import { useTouchAwareTooltip } from "./use-touch-aware-tooltip";

type Direction = "out" | "in";

const DIRECTION_OPTIONS: { value: Direction; label: string }[] = [
  { value: "out", label: "Out" },
  { value: "in", label: "In" },
];

/** Color of the current-period (solid) line. Prior periods carry
 *  their own colors on the `Period` definition. */
const CURRENT_COLOR = "blue";

/**
 * Compares the running total of cash-flow within the current period
 * against the same point in prior period(s). Each granularity maps to
 * its own comparison set (see `period-comparison.ts`):
 *
 *   - Weekly  → this week vs. last week vs. 2 weeks ago
 *   - Monthly → this month vs. last month vs. same month last year
 *   - Yearly  → this year vs. last year
 *   - Daily   → not applicable
 *
 * X-axis is day-of-period (1, 2, 3, …) so the lines align — comparing
 * "where I am on day 15" across periods. Prior (closed) periods that
 * are shorter than the longest period extend their final cumulative
 * value flat to the right edge so the comparison spans the full
 * chart width. The current (in-progress) period stops at today —
 * the line ends honestly rather than implying a flat plateau into
 * the future. No day-count normalization.
 *
 * Each line is the running total of Cash flow's Out or In, through the
 * chart's own filters: everything in `outTop`'s stacks or `inTop`'s
 * items. With nothing filtered out, the lines are net's Cash out or
 * Cash in; see `cashFlowQuery` in @fin/schemas.
 */
export function CashFlowComparisonChart({
  granularity,
  currency,
  withPointLabels,
}: {
  granularity: Granularity;
  currency: string;
  withPointLabels: boolean;
}) {
  const [direction, setDirection] = usePersistedState<Direction>(
    "fin:charts.cash-flow-comparison.direction",
    "out",
    oneOf(["out", "in"]),
  );

  // Its own filters, apart from the Cash flow chart's.
  const filters = useChartFilters("fin:charts.cash-flow-comparison", direction);

  // Recompute period ranges only when the granularity changes (today
  // shifts at midnight; a stale "today" for the lifetime of a tab is
  // acceptable for this chart).
  const periods = useMemo(() => comparisonPeriods(granularity), [granularity]);

  // Yearly periods cover up to 365 days — far too many points to plot
  // meaningfully. Aggregate to monthly buckets (1–12 across the year)
  // instead. The bucket-index helper changes shape accordingly:
  // `dayOfPeriod` for daily buckets, `monthOfPeriod` for monthly.
  const bucketGranularity = granularity === "yearly" ? "monthly" : "daily";
  const bucketIndex = granularity === "yearly" ? monthOfPeriod : dayOfPeriod;

  const dimension = direction === "out" ? "outTop" : "inTop";
  const queries = useQueries({
    queries: periods.map((p) => ({
      queryKey: [
        "cash-flow-comparison",
        p.label,
        p.start,
        p.end,
        currency,
        filters.query,
        bucketGranularity,
        dimension,
      ],
      queryFn: () =>
        getCashFlow({
          granularity: bucketGranularity,
          start: p.start,
          end: p.end,
          currency,
          dimension,
          ...filters.query,
        }),
      enabled:
        !!currency &&
        periods.length > 0 &&
        !filters.isEmpty &&
        !filters.pending,
    })),
  });

  const isLoading = filters.pending || queries.some((q) => q.isLoading);
  const firstError = loadError(...queries);

  // Build the merged chart rows: { day: 1, "This month": 50, "Last month": 30, ... }.
  // Per period, sum each bucket's items cumulatively and key by
  // bucket-of-period. Both directions come as positive magnitudes,
  // matching CashFlowChart's Out.
  const data = useMemo(
    () =>
      comparisonRows(
        periods,
        queries.map((q) => q.data),
        bucketIndex,
      ),
    [periods, queries, bucketIndex],
  );

  // Only render series that actually have data in at least one row.
  // Otherwise Mantine's point labels format `undefined` through the
  // currency formatter and print "$NaN" for every empty period (e.g.,
  // a user with no transactions a year ago, but data this month).
  const seriesWithData = useMemo(() => {
    const present = new Set<string>();
    for (const row of data) {
      for (const k of Object.keys(row)) if (k !== "day") present.add(k);
    }
    return periods.filter((p) => present.has(p.label));
  }, [data, periods]);

  const series: LineChartSeries[] = seriesWithData.map((p) => ({
    name: p.label,
    label: p.label,
    color: p.isCurrent ? CURRENT_COLOR : (p.color ?? "gray"),
    ...(p.dashArray && { strokeDasharray: p.dashArray }),
  }));

  const fmt = useCurrencyFormatters(currency);
  const {
    tooltipProps: touchTooltipProps,
    wrapperRef,
    resetKey,
  } = useTouchAwareTooltip();

  return (
    <Card>
      <Stack>
        <Group justify="space-between">
          <ChartTitle
            info="Compares the running total of cash flow in the current period against the same
            point in prior periods. Each granularity has its own comparison set: weekly vs. last
            week; monthly vs. last month and same month last year; yearly vs. last year. Daily is
            not applicable. X-axis is bucket-of-period so lines align — day-of-period for weekly /
            monthly (day 15 of this month vs. day 15 of last month), month-of-year for yearly
            (1–12); months of different lengths draw lines of different lengths. Filter by
            category or tag to narrow it down. Besides the categories, Out lists (Loan
            principal), the part of loan payments that pays down the debt, and (Set-asides),
            money moved into set-aside accounts less what came back. In lists (Loan
            disbursements), money moved in from a loan account."
            title="Cash flow pace"
          />
          <Group>
            <SegmentedControl
              data={DIRECTION_OPTIONS}
              value={direction}
              onChange={(v) => setDirection(v as Direction)}
            />
            <ChartFilterPanel filters={filters} />
          </Group>
        </Group>
        <div ref={wrapperRef}>
          {periods.length === 0 ? (
            <EmptyState>Not applicable for daily granularity.</EmptyState>
          ) : isLoading ? (
            <Loading />
          ) : firstError ? (
            <LoadError error={firstError} />
          ) : data.length === 0 ? (
            <EmptyState>No data for this view.</EmptyState>
          ) : (
            <LineChart
              key={resetKey}
              curveType="monotone"
              data={data}
              dataKey="day"
              h={500}
              // Reserve right-side margin when point labels are on so
              // the last bucket's label doesn't clip the SVG edge —
              // same convention as DivergingNetChart.
              {...(withPointLabels && {
                lineChartProps: {
                  margin: { right: POINT_LABEL_MARGIN_RIGHT },
                },
              })}
              series={series}
              tooltipProps={touchTooltipProps}
              withLegend
              withPointLabels={withPointLabels}
              {...(fmt && {
                // Mantine calls `valueFormatter` for every (row × series)
                // cell, including ones where the series has no value
                // (e.g., days past the current period's last bucket).
                // Without this guard those cells render "$NaN" as point
                // labels — empty string instead so nothing prints.
                valueFormatter: (v) =>
                  Number.isFinite(v) ? fmt.tooltipFormatter(v) : "",
                yAxisProps: { tickFormatter: fmt.axisFormatter },
              })}
            />
          )}
        </div>
      </Stack>
    </Card>
  );
}
