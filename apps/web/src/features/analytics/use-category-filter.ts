import {
  isStringArrayRecord,
  usePersistedState,
} from "@/lib/use-persisted-state";

// A level with nothing hidden. One shared empty list, so the hidden
// list keeps its identity across renders.
const NOTHING_HIDDEN: readonly string[] = [];

/**
 * A chart's category filter (`CategoryFilter`), saved under
 * `storageKey` and remembered per level: the ids of the items hidden
 * at each one. The caller names the level, such as a direction plus a
 * drill path, so each keeps its own list. It keeps what's hidden
 * rather than what's shown because its list follows the data: a
 * category that turns up later, say next month, starts out shown.
 */
export function useCategoryFilter(storageKey: string, level: string) {
  const [hiddenByLevel, setHiddenByLevel] = usePersistedState<
    Record<string, string[]>
  >(storageKey, {}, isStringArrayRecord);
  const hiddenItemIds = hiddenByLevel[level] ?? NOTHING_HIDDEN;
  const setHiddenItemIds = (ids: string[]) =>
    setHiddenByLevel((prev) => {
      const { [level]: _, ...rest } = prev;
      return ids.length > 0 ? { ...rest, [level]: ids } : rest;
    });
  return { hiddenItemIds, setHiddenItemIds };
}
