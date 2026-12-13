import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";
import { MultiSelectChecklist } from "@/components/multi-select-checklist";

import type { CategoryChartDirection, Granularity } from "@fin/schemas";
import { BarChart, ChartTooltip } from "@mantine/charts";
import { Card, Group, SegmentedControl, Stack, Text } from "@mantine/core";
import { useMemo } from "react";
import type { TooltipContentProps } from "recharts";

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
import { PALETTE } from "./palette";
import { useCurrencyFormatters } from "./use-currency-formatters";
import { useTouchAwareTooltip } from "./use-touch-aware-tooltip";

// One ranked bar: a category (or subcategory when drilled) with its
// window total in major units and its rank-assigned palette color.
type PeriodRow = {
  label: string;
  value: number;
  color: string;
};

// Vertical space per bar row. Bars are capped below the row so
// adjacent rows keep a visible gap.
const ROW_HEIGHT = 34;
const MAX_BAR_THICKNESS = 22;

// Height reserved by recharts for the value-axis strip below the plot.
const X_AXIS_HEIGHT = 30;

// Room for the value label to the right of the longest bar — without
// it the label clips against the SVG edge. Unlike the trend charts'
// centered point labels, these hang entirely to the right of the bar
// end, so the full label width (~11 chars at the 12px font) is needed.
const VALUE_LABEL_MARGIN_RIGHT = 76;

// With value labels off, only the last axis tick's overhang (half a
// tick label) needs clearance.
const AXIS_MARGIN_RIGHT = 40;

// Category-axis labels ellipsize past this length so one verbose name
// can't eat the plot area. The tooltip still shows the full name.
const MAX_LABEL_CHARS = 24;

// The single logical series — every row reads its total from `value`.
// Each bar's fill comes from its row's `color` (Mantine's BarChart
// bar shape prefers the datum's `color` over the series color), so
// the series color is a fallback that never paints.
const SERIES = [{ name: "value", label: "Total", color: PALETTE[0]! }];

function truncateLabel(label: string): string {
  return label.length > MAX_LABEL_CHARS
    ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…`
    : label;
}

/**
 * "Jan 1, 2026" from a canonical "YYYY-MM-DD" key. Parsed by parts —
 * `new Date("YYYY-MM-DD")` would read as UTC midnight and render a
 * day early in timezones west of UTC.
 */
function formatRangeDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

/**
 * "By category & tag (period)" chart — one horizontal bar per
 * category, its total over the current calendar period (today / this
 * week / this month / this year, per the page granularity — the
 * caller passes `currentPeriodRange`), ranked largest-first. The
 * ranked-totals answer to the trend chart's per-period stacks: same
 * endpoint (buckets summed client-side), same direction / tag / drill
 * controls, independently persisted.
 *
 * Palette colors are assigned by rank, matching SortedBarChart's
 * convention — when both charts show the same filters, a category
 * wears the same color in both.
 */
export function CategoryTagPeriodChart({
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
  const state = useCategoryTagState("fin:charts.category-tag-period");
  const q = useCategoryTagQuery(state, { granularity, start, end, currency });

  const fmt = useCurrencyFormatters(currency);
  const {
    tooltipProps: touchTooltipProps,
    wrapperRef,
    resetKey,
  } = useTouchAwareTooltip();

  // Sum each item across the window's buckets, rank descending, and
  // assign palette colors by rank. Bucket keys are item ids; the
  // synthetic "Other" item is keyed by the server's "__none__"
  // sentinel (see the server's shapeResponse).
  const rows = useMemo<PeriodRow[]>(() => {
    const items = q.data?.items ?? [];
    const buckets = q.data?.buckets ?? [];
    const totals = items.map((item) => {
      const key = item.id ?? "__other__";
      let value = 0;
      for (const bucket of buckets) {
        const v = bucket[key];
        if (typeof v === "number") value += v;
      }
      return { label: item.name, value };
    });
    // Stable sort — equal totals keep the server's alphabetical order.
    totals.sort((a, b) => b.value - a.value);
    return totals.map((t, i) => ({
      ...t,
      color: PALETTE[i % PALETTE.length]!,
    }));
  }, [q.data]);

  // Left gutter sized to the longest (post-truncation) label —
  // recharts' 60px default clips real category names.
  const yAxisWidth = useMemo(() => {
    const longest = rows.reduce(
      (n, r) => Math.max(n, truncateLabel(r.label).length),
      0,
    );
    return Math.max(70, Math.round(longest * 6.5) + 14);
  }, [rows]);

  const drillable = drillableItems(state.drill, q.data?.items ?? []);

  // Recharts colors tooltip entries from the series fill — one color
  // for all rows. Remap each entry to its row's color so the swatch
  // matches the hovered bar.
  const renderTooltip = ({
    label,
    payload,
  }: TooltipContentProps<number, string>) => (
    <ChartTooltip
      label={label}
      payload={payload?.map((p) => ({
        ...p,
        color: (p.payload as PeriodRow | undefined)?.color ?? p.color,
      }))}
      series={SERIES}
      {...(fmt && { valueFormatter: fmt.tooltipFormatter })}
    />
  );

  const error = loadError(q);

  return (
    <Card>
      <Stack>
        <Group justify="space-between">
          <Stack gap={0}>
            <ChartTitle
              info="Where your money went (or came from) this period so far — the current day, week, month, or year per the granularity toggle. One total per category, largest first, including big-ticket items financed by loans, counted on the day you bought them. Filter by a tag to narrow further. Useful for: what has this month actually cost, and what dominated it?"
              title="By category & tag (period)"
            />
            <Text c="dimmed" size="sm">
              {start === end
                ? formatRangeDate(start)
                : `${formatRangeDate(start)} – ${formatRangeDate(end)}`}
            </Text>
          </Stack>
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
        ) : rows.length === 0 ? (
          <EmptyState>No data for this view.</EmptyState>
        ) : (
          <div ref={wrapperRef}>
            <BarChart
              key={resetKey}
              barChartProps={{
                margin: {
                  top: 4,
                  right: withPointLabels
                    ? VALUE_LABEL_MARGIN_RIGHT
                    : AXIS_MARGIN_RIGHT,
                  bottom: 4,
                  left: 0,
                },
              }}
              barProps={{ radius: [0, 4, 4, 0] }}
              data={rows}
              dataKey="label"
              // The value axis is X in vertical orientation — "y" draws
              // the dashed lines that mark amounts, mirroring the
              // horizontal-orientation charts' default value gridlines.
              gridAxis="y"
              h={rows.length * ROW_HEIGHT + 8 + X_AXIS_HEIGHT}
              maxBarWidth={MAX_BAR_THICKNESS}
              orientation="vertical"
              series={SERIES}
              tickLine="x"
              tooltipProps={{ content: renderTooltip, ...touchTooltipProps }}
              withBarValueLabel={withPointLabels}
              yAxisProps={{
                interval: 0,
                tickFormatter: truncateLabel,
                width: yAxisWidth,
              }}
              {...(fmt && {
                valueFormatter: fmt.tooltipFormatter,
                xAxisProps: { tickFormatter: fmt.axisFormatter },
              })}
            />
          </div>
        )}
      </Stack>
    </Card>
  );
}
