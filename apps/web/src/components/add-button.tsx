import { Button } from "@mantine/core";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Adds one more to a form's list, under the last: a transaction's line,
 * or a category's subcategory.
 */
export function AddButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button
      leftSection={<Plus />}
      variant="subtle"
      // A Stack stretches its children, which would make this a
      // full-width button.
      w="fit-content"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
