import { listAccountGroups } from "@/lib/endpoints";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useListFilter } from "./use-list-filter";

/**
 * A chart's account-group filter: the workspace's groups, the user's
 * pick of them (persisted under `storageKey`; see `useListFilter`),
 * and the filter to send to the server. While a saved pick waits for
 * the group list, `pending` is true and the chart holds its fetch.
 */
export function useAccountGroupFilter(storageKey: string) {
  const groupsQ = useQuery({
    queryKey: ["account-groups"],
    queryFn: listAccountGroups,
  });
  // Memoize so the `?? []` fallback doesn't mint a fresh array on
  // every render.
  const groups = useMemo(() => groupsQ.data ?? [], [groupsQ.data]);
  const groupIds = useMemo(
    () => groupsQ.data?.map((g) => g.id),
    [groupsQ.data],
  );
  const filter = useListFilter(storageKey, groupIds, groupsQ.isPending);

  return {
    groups,
    selectedGroupIds: filter.selected,
    setSelectedGroupIds: filter.setSelected,
    accountGroupIds: filter.arg,
    filterIsEmpty: filter.isEmpty,
    pending: filter.pending,
  };
}
