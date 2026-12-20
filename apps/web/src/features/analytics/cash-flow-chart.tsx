import {
  EmptyState,
  LoadError,
  loadError,
  Loading,
} from "@/components/load-state";
import { MultiSelectChecklist } from "@/components/multi-select-checklist";
import { getCashFlow } from "@/lib/endpoints";
import { oneOf, usePersistedState } from "@/lib/use-persisted-state";

import type { Granularity } from "@fin/schemas";
import { Card, Group, SegmentedControl, Stack } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  appendSegment,
  type ChartState,
  crumbLabel,
  type Direction,
  DIRECTION_LABEL,
  displayItemName,
  type DrillSegment,
  interpretItem,
  isLeaf,
  popToDepth,
  stateToQuery,
} from "./cash-flow-state";
import { ChartTitle } from "./chart-title";
import { DivergingNetChart } from "./diverging-net-chart";
import { DrillRow } from "./drill-row";
import { SortedBarChart } from "./sorted-bar-chart";
import { useAccountGroupFilter } from "./use-account-group-filter";
import { useCurrencyFormatters } from "./use-currency-formatters";

const DIRECTION_OPTIONS: { value: Direction; label: string }[] = [
  { value: "out", label: DIRECTION_LABEL.out },
  { value: "in", label: DIRECTION_LABEL.in },
  { value: "net", label: DIRECTION_LABEL.net },
];

/**
 * The Cash flow chart: Out, In or Net per period, with drills into Out
 * and In. What each counts, and how Out and In mirror each other and
 * add up to Net, is spelled out on `cashFlowQuery` in @fin/schemas.
 */
export function CashFlowChart({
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
  // Direction persists across reloads; the drill path is transient
  // navigation (stale category ids after a rename/delete would rehydrate
  // into a confusing empty view) and resets on direction change.
  const [direction, setDirection] = usePersistedState<Direction>(
    "fin:charts.cash-flow.direction",
    "out",
    oneOf(["out", "in", "net"]),
  );
  const [drill, setDrill] = useState<DrillSegment[]>([]);
  const state: ChartState = useMemo(
    () => ({ direction, drill }),
    [direction, drill],
  );

  const {
    groups,
    selectedGroupIds,
    setSelectedGroupIds,
    accountGroupIds,
    filterIsEmpty,
    pending,
  } = useAccountGroupFilter("fin:charts.cash-flow.groupIds");

  const query = useMemo(
    () =>
      stateToQuery(state, {
        granularity,
        start,
        end,
        currency,
        ...(accountGroupIds && { accountGroupIds }),
      }),
    [state, granularity, start, end, currency, accountGroupIds],
  );

  const q = useQuery({
    queryKey: ["cash-flow", query],
    queryFn: () => getCashFlow(query),
    enabled: !!currency && !filterIsEmpty && !pending,
  });

  const items = q.data?.items ?? [];
  const buckets = q.data?.buckets ?? [];

  // Item ids on the wire are UUIDs, short enum strings or a made-up
  // row's id — any of them works as a data-row key. SortedBarChart
  // re-orders the series for stacking and assigns palette colors by
  // rank; we just need each entry to have a stable name/label.
  const series = items.map((item) => ({
    name: item.id,
    label: displayItemName(state, item),
  }));

  // Pair each drillable item with the segment it produces; non-drillable
  // items (a made-up row, or item kind unrecognized at this level) drop
  // out. A leaf, Net included, has nothing further to drill into.
  const drillable = isLeaf(state)
    ? []
    : items
        .map((item) => {
          const seg = interpretItem(state, item);
          if (!seg) return null;
          return {
            id: item.id,
            label: displayItemName(state, item),
            seg,
          };
        })
        .filter(
          (x): x is { id: string; label: string; seg: DrillSegment } =>
            x !== null,
        );

  const fmt = useCurrencyFormatters(currency);

  const error = loadError(q);

  return (
    <Card>
      <Stack>
        <Group justify="space-between">
          <ChartTitle
            info={`How much cash is going in and out of your everyday accounts each period — checking, savings, and credit cards. Loan payments count as cash out (real cash leaves your account, even though they're recorded as transfers), but purchases charged directly to a loan account (e.g., BNPL) don't — that's debt incurred, not cash leaving, and surfaces here only when you actually pay the loan.

Out is split into four buckets:
• Bill — charges linked to a recurring bill template.
• Loan — principal portion of loan payments (the part that pays down debt).
• Set-asides — money moved into a set-aside account, such as escrow or a sinking fund: it's spoken for once it's there. Money moved back out takes away from it, so a period can come out negative. What a set-aside itself pays or earns stays out of cash flow; the by-category chart still counts it.
• Other — everything else: day-to-day spending, one-offs, and the interest portion of loan payments. Equals what the by-category chart shows under Expense, minus bills and what's charged to a loan or paid from a set-aside.

In is split by income category, plus (Loan disbursements): money moved into your account from a loan. It counts as cash in because it lands in your account, and paying it back counts as cash out.

Useful for: do I have enough cushion this month? Could I afford another $X recurring payment?`}
            title="Cash flow"
          />
          <Group>
            <SegmentedControl
              data={DIRECTION_OPTIONS}
              value={state.direction}
              onChange={(v) => {
                if (v === direction) return;
                setDirection(v as Direction);
                setDrill([]);
              }}
            />
            {groups.length > 0 && (
              <MultiSelectChecklist
                ariaLabel="Account groups"
                noun="groups"
                options={groups.map((g) => ({ value: g.id, label: g.name }))}
                value={selectedGroupIds}
                onChange={setSelectedGroupIds}
              />
            )}
          </Group>
        </Group>
        {/* Net never has a drill: switching direction clears it, and
            Net is a leaf, so there's nothing to pick. */}
        <DrillRow
          labels={state.drill.map(crumbLabel)}
          options={drillable.map((d) => ({ id: d.id, label: d.label }))}
          rootLabel={DIRECTION_LABEL[direction]}
          onPick={(id) => {
            const hit = drillable.find((d) => d.id === id);
            if (hit) {
              setDrill(
                (d) => appendSegment({ direction, drill: d }, hit.seg).drill,
              );
            }
          }}
          onPopTo={(depth) =>
            setDrill((d) => popToDepth({ direction, drill: d }, depth).drill)
          }
        />
        {q.isLoading || pending ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : buckets.length === 0 ? (
          <EmptyState>No data for this view.</EmptyState>
        ) : state.direction === "net" ? (
          // Net direction returns three server-side series — `in`,
          // `out`, `net` — that fit DivergingNetChart's positive /
          // negative / net contract exactly. The other directions
          // remain stacked-area territory.
          <DivergingNetChart
            data={buckets}
            negative={{ name: "out", label: "Cash out" }}
            net={{ name: "net", label: "Net" }}
            positive={{ name: "in", label: "Cash in" }}
            valueFormatter={fmt?.tooltipFormatter}
            withPointLabels={withPointLabels}
            yAxisProps={fmt ? { tickFormatter: fmt.axisFormatter } : undefined}
          />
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
