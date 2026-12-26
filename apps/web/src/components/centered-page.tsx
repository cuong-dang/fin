import { Stack, Title } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * A page outside the app's shell, such as Sign in or Not found: its
 * title over what to do next, centred on the screen.
 */
export function CenteredPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack align="center" h="100%" justify="center">
      <Title>{title}</Title>
      {children}
    </Stack>
  );
}
