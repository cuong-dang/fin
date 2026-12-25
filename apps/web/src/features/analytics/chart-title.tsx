import { Group, Stack, Text, Title, Tooltip } from "@mantine/core";
import { Info } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Chart header: title + dimmed info icon, with `right` at the end of
 * the row, as PageShell has, such as the chart's switch and filters.
 * `description` goes under the title, such as the period the chart
 * covers. Hovering or tapping the icon shows `info` in a multi-line
 * tooltip describing the chart's purpose, filters, and exclusions.
 */
export function ChartTitle({
  title,
  info,
  description,
  right,
}: {
  title: string;
  info: ReactNode;
  description?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <Group justify="space-between">
      <Stack gap={0}>
        <Group>
          <Title>{title}</Title>
          <Tooltip label={info}>
            <Info color="var(--mantine-color-dimmed)" size={14} />
          </Tooltip>
        </Group>
        {description && <Text c="dimmed">{description}</Text>}
      </Stack>
      {right}
    </Group>
  );
}
