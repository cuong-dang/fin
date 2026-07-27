import { localDateKey } from "@/lib/dates";

import type { Granularity } from "@fin/schemas";
import { SegmentedControl } from "@mantine/core";

const OPTIONS: { value: Granularity; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

export function GranularityToggle({
  value,
  onChange,
}: {
  value: Granularity;
  onChange: (g: Granularity) => void;
}) {
  return (
    <SegmentedControl
      data={OPTIONS}
      value={value}
      onChange={(v) => onChange(v as Granularity)}
    />
  );
}

/**
 * Default trailing window per granularity. Chosen so a single chart
 * fits a screen without overcrowding (~30 ticks max).
 *
 *   daily   → trailing 30 days
 *   weekly  → trailing 12 weeks
 *   monthly → trailing 12 months
 *   yearly  → trailing 5 years
 *
 * The end date is always today (in the user's local tz, per the date
 * convention — server stores date-only with no tz).
 */
export function defaultRange(granularity: Granularity): {
  start: string;
  end: string;
} {
  const today = new Date();
  const end = localDateKey(today);
  const start = new Date(today);
  switch (granularity) {
    case "daily":
      start.setDate(start.getDate() - 30);
      break;
    case "weekly": {
      // Snap to the Sunday on/before the calculated start so the first
      // bucket is a full week. Server's weekly trunc shifts the ISO
      // boundary to land on Sunday — without snapping here, the
      // leftmost bucket would include only the partial-week range
      // from the calendar-day start.
      start.setDate(start.getDate() - 12 * 7);
      const day = start.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
      start.setDate(start.getDate() - day);
      break;
    }
    case "monthly":
      start.setMonth(start.getMonth() - 12);
      break;
    case "yearly":
      start.setFullYear(start.getFullYear() - 5);
      break;
  }
  return { start: localDateKey(start), end };
}

/**
 * The current calendar period at `granularity`, from its first day
 * through today (in the user's local tz):
 *
 *   daily   → today only
 *   weekly  → this week, Sunday-start (matching the server's weekly
 *             truncation) through today
 *   monthly → this month so far
 *   yearly  → this year so far
 *
 * Period-total charts use this window ("what has this month cost?");
 * trend charts use `defaultRange`'s trailing windows instead.
 */
export function currentPeriodRange(granularity: Granularity): {
  start: string;
  end: string;
} {
  const today = new Date();
  const end = localDateKey(today);
  const start = new Date(today);
  switch (granularity) {
    case "daily":
      break;
    case "weekly":
      start.setDate(start.getDate() - start.getDay());
      break;
    case "monthly":
      start.setDate(1);
      break;
    case "yearly":
      start.setMonth(0, 1);
      break;
  }
  return { start: localDateKey(start), end };
}
