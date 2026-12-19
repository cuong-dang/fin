import {
  currentPeriodRange,
  defaultRange,
  GranularityToggle,
} from "@/components/granularity-toggle";
import { CashFlowChart } from "@/features/analytics/cash-flow-chart";
import { CashFlowComparisonChart } from "@/features/analytics/cash-flow-comparison-chart";
import { CategoryTagChart } from "@/features/analytics/category-tag-chart";
import { CategoryTagPeriodChart } from "@/features/analytics/category-tag-period-chart";
import { NetWorthChart } from "@/features/analytics/net-worth-chart";
import { BudgetsChart } from "@/features/budgets/budgets-chart";
import { listAccounts } from "@/lib/endpoints";
import {
  isBoolean,
  isString,
  oneOf,
  usePersistedState,
} from "@/lib/use-persisted-state";
import { CHART_SELECT_WIDTH } from "@/theme";

import type { Granularity } from "@fin/schemas";
import { Group, Select, Stack, Switch } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

const GRANULARITIES: readonly Granularity[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

/**
 * Charts page. Hosts cross-chart controls (granularity + currency) at
 * the top and stacks individual chart components below. Per-chart
 * controls (e.g., direction toggle, account-group filter for cash
 * flow) live inside each chart component.
 */
export function ChartsRoute() {
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: listAccounts });

  // Pick a default currency from the user's accounts. Each chart filters
  // on a single currency since amounts in different currencies aren't
  // commensurable. Multi-currency users can switch via the picker.
  const currencies = useMemo(() => {
    const seen = new Set<string>();
    for (const a of accountsQ.data ?? []) seen.add(a.currency);
    return [...seen].sort();
  }, [accountsQ.data]);

  // Page-level chart controls, persisted across reloads.
  const [granularity, setGranularity] = usePersistedState<Granularity>(
    "fin:charts.granularity",
    "monthly",
    oneOf(GRANULARITIES),
  );
  const [currency, setCurrency] = usePersistedState(
    "fin:charts.currency",
    "",
    isString,
  );
  // A persisted currency may no longer exist (account deleted / not yet
  // loaded) — only honor it when it's in the current account set.
  const activeCurrency = currencies.includes(currency)
    ? currency
    : (currencies[0] ?? "");
  const { start, end } = defaultRange(granularity);
  // The period-totals chart reads the current calendar period, not
  // the trailing trend window.
  const period = currentPeriodRange(granularity);

  const [withPointLabels, setWithPointLabels] = usePersistedState(
    "fin:charts.withPointLabels",
    false,
    isBoolean,
  );

  return (
    <Stack>
      <Group justify="space-between">
        <Group>
          <GranularityToggle value={granularity} onChange={setGranularity} />
          <Switch
            checked={withPointLabels}
            label="Point labels"
            onChange={(e) => setWithPointLabels(e.currentTarget.checked)}
          />
        </Group>
        {currencies.length > 0 && (
          <Select
            aria-label="Currency"
            data={currencies}
            value={activeCurrency}
            w={CHART_SELECT_WIDTH}
            onChange={(v) => setCurrency(v ?? "")}
          />
        )}
      </Group>
      <BudgetsChart
        currency={activeCurrency}
        granularity={granularity}
        withPointLabels={withPointLabels}
      />
      <CashFlowComparisonChart
        currency={activeCurrency}
        granularity={granularity}
        withPointLabels={withPointLabels}
      />
      <CashFlowChart
        currency={activeCurrency}
        end={end}
        granularity={granularity}
        start={start}
        withPointLabels={withPointLabels}
      />
      <CategoryTagPeriodChart
        currency={activeCurrency}
        end={period.end}
        granularity={granularity}
        start={period.start}
        withPointLabels={withPointLabels}
      />
      <CategoryTagChart
        currency={activeCurrency}
        end={end}
        granularity={granularity}
        start={start}
        withPointLabels={withPointLabels}
      />
      <NetWorthChart
        currency={activeCurrency}
        end={end}
        granularity={granularity}
        start={start}
        withPointLabels={withPointLabels}
      />
    </Stack>
  );
}
