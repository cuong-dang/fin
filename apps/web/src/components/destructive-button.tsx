import { Button } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The text version of DestructiveIconButton, for a page's Danger zone:
 * a red button that asks with `window.confirm` before invoking
 * `onConfirm`.
 */
export function DestructiveButton({
  children,
  confirmMessage,
  onConfirm,
}: {
  children: ReactNode;
  confirmMessage: string;
  onConfirm: () => void;
}) {
  return (
    <Button
      color="red"
      variant="light"
      onClick={() => {
        if (confirm(confirmMessage)) onConfirm();
      }}
    >
      {children}
    </Button>
  );
}
