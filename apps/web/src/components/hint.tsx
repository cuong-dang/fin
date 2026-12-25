import { Text, type TextProps } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * Secondary information: dimmed, smaller text, such as the line under
 * an account's name or a transaction's.
 */
export function Hint(props: TextProps & { children: ReactNode }) {
  return <Text c="dimmed" size="xs" {...props} />;
}
