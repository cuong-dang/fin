import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";

import type { Granularity } from "@fin/schemas";
import { Card, Stack } from "@mantine/core";

import { CategoryTagHeader } from "./category-tag-header";
import {
  itemKey,
  useCategoryTagQuery,
  useCategoryTagState,
} from "./category-tag-state";
import { ChartTitle } from "./chart-title";
import { SortedBarChart } from "./sorted-bar-chart";
import { useCurrencyFormatters } from "./use-currency-formatters";

/**
 * "By category & tag (trend)" chart — per-period stacks across the
 * window. Mirrors the cash-flow chart's shape (toolbar + breadcrumb +
 * picker over a SortedBarChart). The controls (CategoryTagHeader),
 * filter/drill state and the data query are shared with the period
 * variant; this instance persists under its own key prefix.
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

  // The items the category filter leaves shown. SortedBarChart
  // re-orders them for stacking and assigns palette colors by rank.
  const series = items
    .filter((item) => !state.hiddenItemIds.includes(itemKey(item)))
    .map((item) => ({ name: itemKey(item), label: item.name }));

  const fmt = useCurrencyFormatters(currency);

  const error = loadError(q);

  return (
    <Card>
      <Stack>
        <CategoryTagHeader
          items={items}
          state={state}
          title={
            <ChartTitle
              info="Where your money goes (or comes from), broken down by category — including big-ticket items financed by loans, counted on the day you bought them. Filter by category or tag to narrow further. Useful for: what am I actually spending on? Is any category creeping up?"
              title="By category & tag (trend)"
            />
          }
        />
        {q.isLoading || state.drillPending ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : series.length === 0 ? (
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
