import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";
import { getNetWorth } from "@/lib/endpoints";

import type { Granularity } from "@fin/schemas";
import { Card, Stack } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";

import { ChartTitle } from "./chart-title";
import { DivergingNetChart } from "./diverging-net-chart";
import { useCurrencyFormatters } from "./use-currency-formatters";

/**
 * Net-worth chart. Renders a diverging stacked area:
 *
 *   - `assets` stack above zero (positive values from the server)
 *   - `liabilities` stack below zero (the server signs them negative
 *     so debts naturally sit under the X axis)
 *   - `net` line traces assets + liabilities across the period
 *
 * Unlike the other two analytics charts, net-worth has only the
 * shared toolbar (granularity + currency) and no per-chart filters —
 * every bucket has a fixed shape, so there's nothing to drill or
 * scope.
 */
export function NetWorthChart({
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
  const q = useQuery({
    queryKey: ["net-worth", { granularity, start, end, currency }],
    queryFn: () => getNetWorth({ granularity, start, end, currency }),
    enabled: !!currency,
  });

  const buckets = q.data?.buckets ?? [];

  const fmt = useCurrencyFormatters(currency);

  const error = loadError(q);

  return (
    <Card>
      <Stack>
        <ChartTitle
          info="Everything you own minus everything you owe, tracked over time. Assets sit above zero; debts (credit-card balances and loans) sit below zero; the net line is the difference. Useful for: am I building wealth?"
          title="Net worth"
        />
        {q.isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : buckets.length === 0 ? (
          <EmptyState>No data for this view.</EmptyState>
        ) : (
          <DivergingNetChart
            data={buckets}
            negative={{ name: "liabilities", label: "Liabilities" }}
            net={{ name: "net", label: "Net worth" }}
            positive={{ name: "assets", label: "Assets" }}
            valueFormatter={fmt?.tooltipFormatter}
            withPointLabels={withPointLabels}
            // Recharts' YAxis defaults to ~60px width, which crams
            // 6-figure currency labels (e.g., "$150,000") against the
            // chart edge. Net worth realistically reaches that range
            // — give it more room. Other charts (cashflow, by-cat)
            // typically stay in 4-figure territory so they can keep
            // the default.
            yAxisProps={{
              width: 80,
              ...(fmt && { tickFormatter: fmt.axisFormatter }),
            }}
          />
        )}
      </Stack>
    </Card>
  );
}
