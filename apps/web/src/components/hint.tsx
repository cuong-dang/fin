import { Text, type TextProps } from "@mantine/core";
import type { ReactNode } from "react";

import { Figure } from "./figure";

/**
 * Secondary information: dimmed, smaller text, such as the line under
 * an account's name or a transaction's. With `figure`, it's a Figure.
 */
export function Hint({
  figure,
  ...props
}: TextProps & { children: ReactNode; figure?: boolean }) {
  const Root = figure ? Figure : Text;
  return <Root c="dimmed" size="xs" {...props} />;
}
