import { MEDIUM_WEIGHT } from "@/theme";

import { Text } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * A name that heads a group of rows, such as a budget over its history
 * or a refund's line over its fields. It's in Mantine's medium weight,
 * as Mantine's own labels are.
 */
export function Heading({ children }: { children: ReactNode }) {
  return <Text fw={MEDIUM_WEIGHT}>{children}</Text>;
}
