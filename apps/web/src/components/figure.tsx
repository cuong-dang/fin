import { Text, type TextProps } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * A number, such as an amount or a balance, in monospace, so its digits
 * line up with the ones above and below it.
 */
export function Figure(props: TextProps & { children: ReactNode }) {
  return <Text ff="monospace" {...props} />;
}
