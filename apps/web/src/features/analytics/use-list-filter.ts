import {
  isStringArrayOrNull,
  usePersistedState,
} from "@/lib/use-persisted-state";

import { useMemo } from "react";

/**
 * A chart's checklist filter over a fetched list, such as tags or
 * account groups, saved under `storageKey`. `ids` is the list's ids,
 * undefined until it loads; `listPending` is true while it loads.
 *
 * The pick (`selected`) is `null` until the user picks: everything,
 * and no filter sent. Otherwise it's the ids picked; an empty pick
 * means "show none".
 *
 * A saved pick can name ids deleted since, and the server refuses
 * those rather than matching nothing. So once the list loads, only
 * ids still in it count. Until then a saved pick is `pending` and
 * callers hold the fetch. If the list fails to load, the pick goes
 * out as saved.
 */
export function useListFilter(
  storageKey: string,
  ids: readonly string[] | undefined,
  listPending: boolean,
) {
  const [saved, setSelected] = usePersistedState<string[] | null>(
    storageKey,
    null,
    isStringArrayOrNull,
  );
  const selected = useMemo(
    () =>
      saved !== null && ids ? saved.filter((id) => ids.includes(id)) : saved,
    [saved, ids],
  );

  // Ids to send to the server:
  //   - nothing picked (null) → undefined: no filter.
  //   - everything picked → undefined too, so the query key is stable
  //     and the server doesn't burn an IN(<all>) clause.
  //   - an empty pick → returned as is, but callers skip the fetch
  //     (see `isEmpty`).
  const arg = useMemo(() => {
    if (selected === null) return undefined;
    if (
      ids &&
      selected.length === ids.length &&
      ids.every((id) => selected.includes(id))
    )
      return undefined;
    return selected;
  }, [selected, ids]);

  // The user emptied the pick → show nothing. Callers skip the fetch
  // entirely: an empty array serializes to no query param at all,
  // which the server reads as "no filter", the opposite of what the
  // user meant.
  const isEmpty = selected !== null && selected.length === 0;

  return {
    selected,
    setSelected,
    arg,
    isEmpty,
    pending: saved !== null && listPending,
  };
}
