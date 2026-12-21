import { Text } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * Uppercase, dimmed bold label used to mark sections in lists and forms.
 * `compact` drops to "xs" for tight list contexts (date headers, line markers).
 */
export function SectionHeader({
  children,
  compact,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <Text c="dimmed" fw={600} tt="uppercase" {...(compact && { size: "xs" })}>
      {children}
    </Text>
  );
}
