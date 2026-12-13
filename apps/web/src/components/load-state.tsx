import { PageShell } from "@/components/page-shell";

import { Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * How a view shows that its data is loading, failed to load or is
 * empty, the same way everywhere. Pages render nothing while they load,
 * which avoids a flash; views inside a page (charts, lists, the
 * sidebar) show `Loading`.
 */
export function Loading() {
  return <Text c="dimmed">Loading…</Text>;
}

export function LoadError({ error }: { error: Error }) {
  return <Text c="red">Failed to load: {error.message}</Text>;
}

/**
 * The error of the first query that failed before it had any data. A
 * failed refresh doesn't count: the query keeps its data, and the view
 * keeps showing it.
 */
export function loadError(
  ...queries: { isLoadingError: boolean; error: Error | null }[]
): Error | null {
  for (const q of queries) if (q.isLoadingError) return q.error;
  return null;
}

/**
 * What a list, chart or picker shows when there's nothing in it, with
 * an optional action below, such as a link to create the first item.
 */
export function EmptyState({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Stack align="center">
      <Text c="dimmed" ta="center">
        {children}
      </Text>
      {action}
    </Stack>
  );
}

/**
 * A page whose data failed to load: its title over the error, with a
 * Back link. When the record itself is missing (`isNotFound`), routes
 * show Not found instead.
 */
export function PageLoadError({
  title,
  error,
}: {
  title: string;
  error: Error;
}) {
  return (
    <PageShell title={title}>
      <LoadError error={error} />
    </PageShell>
  );
}
