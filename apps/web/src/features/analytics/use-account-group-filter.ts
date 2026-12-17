import { listAccountGroups } from "@/lib/endpoints";
import {
  isStringArrayOrNull,
  usePersistedState,
} from "@/lib/use-persisted-state";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

/**
 * A chart's account-group filter: the workspace's groups, the user's
 * pick of them (persisted under `storageKey`), and the filter to send
 * to the server.
 *
 * `selectedGroupIds` is `null` until the user picks: all groups, and
 * no filter sent. A string[] is an explicit selection; an empty one
 * means "show none" (see the schema). Ids that no longer exist simply
 * match nothing.
 */
export function useAccountGroupFilter(storageKey: string) {
  const groupsQ = useQuery({
    queryKey: ["account-groups"],
    queryFn: listAccountGroups,
  });
  // Memoize so the `?? []` fallback doesn't mint a fresh array on
  // every render (which would invalidate `allGroupIds` below).
  const groups = useMemo(() => groupsQ.data ?? [], [groupsQ.data]);

  const [selectedGroupIds, setSelectedGroupIds] = usePersistedState<
    string[] | null
  >(storageKey, null, isStringArrayOrNull);

  // Effective filter to send to the server:
  //   - null (uninitialized) → omit param entirely.
  //   - selection equals the full set → omit param so the query key is
  //     stable + the server doesn't burn an IN(<all>) clause.
  //   - empty array → returned as is, but callers skip the fetch (see
  //     `filterIsEmpty`).
  const allGroupIds = useMemo(() => groups.map((g) => g.id), [groups]);
  const accountGroupIds = useMemo(() => {
    if (selectedGroupIds === null) return undefined;
    if (
      selectedGroupIds.length === allGroupIds.length &&
      selectedGroupIds.every((id) => allGroupIds.includes(id))
    )
      return undefined;
    return selectedGroupIds;
  }, [selectedGroupIds, allGroupIds]);

  // User explicitly emptied the multi-select → show nothing. Callers
  // skip the fetch entirely, because an empty `accountGroupIds` array
  // would serialize to no query param at all (the for-loop in
  // `getCashFlow` iterates zero times), which the server reads as "no
  // filter" — the opposite of what the user meant.
  const filterIsEmpty =
    selectedGroupIds !== null && selectedGroupIds.length === 0;

  return {
    groups,
    selectedGroupIds,
    setSelectedGroupIds,
    accountGroupIds,
    filterIsEmpty,
  };
}
