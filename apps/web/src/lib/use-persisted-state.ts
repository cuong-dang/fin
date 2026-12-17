import { useLocalStorage } from "@mantine/hooks";

/**
 * `useState` persisted to localStorage under `key` (JSON-serialized).
 * Reads synchronously on first render — no default-value flash, and
 * query keys derived from the value are stable from the first render.
 * Cross-tab sync comes free with Mantine's useLocalStorage.
 *
 * Stored values are untrusted: hand-edited, corrupted, or written by
 * an older version of the app whose state shape has since changed.
 * `isValid` gates every read; anything failing it falls back to
 * `defaultValue`. localStorage being blocked entirely (private mode,
 * quota) degrades to plain in-memory state — Mantine catches and
 * warns internally.
 */
export function usePersistedState<T>(
  key: string,
  defaultValue: T,
  isValid: (value: unknown) => value is T,
) {
  const [value, setValue] = useLocalStorage<T>({
    key,
    defaultValue,
    getInitialValueInEffect: false,
    deserialize: (str) => {
      if (str === undefined) return defaultValue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(str);
      } catch {
        return defaultValue;
      }
      return isValid(parsed) ? parsed : defaultValue;
    },
  });
  return [value, setValue] as const;
}

/** Guard for a value constrained to a fixed set of string literals. */
export function oneOf<T extends string>(values: readonly T[]) {
  return (v: unknown): v is T => values.includes(v as T);
}

export function isBoolean(v: unknown): v is boolean {
  return typeof v === "boolean";
}

export function isString(v: unknown): v is string {
  return typeof v === "string";
}

export function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** Guard matching the multi-select filter contract: `null` = "all". */
export function isStringArrayOrNull(v: unknown): v is string[] | null {
  return v === null || isStringArray(v);
}

/** Guard for string lists by key, such as a filter per drill level. */
export function isStringArrayRecord(v: unknown): v is Record<string, string[]> {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every(isStringArray)
  );
}
