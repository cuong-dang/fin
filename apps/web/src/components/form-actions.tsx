import { Button, Group } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The end of a form: the submit button and Cancel. `extraActions` go
 * between the two, such as a transaction's Refund.
 */
export function FormActions({
  extraActions,
  pending,
  submitLabel,
  onCancel,
}: {
  extraActions?: ReactNode;
  pending: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <Group>
      <Button loading={pending} type="submit">
        {submitLabel}
      </Button>
      {extraActions}
      <Button variant="subtle" onClick={onCancel}>
        Cancel
      </Button>
    </Group>
  );
}
