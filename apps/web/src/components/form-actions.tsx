import { Alert, Button, Group } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The end of a form: the error from saving, if any, then the submit
 * button and Cancel. `extraActions` go between the two, such as a
 * transaction's Refund.
 */
export function FormActions({
  error,
  extraActions,
  pending,
  submitLabel,
  onCancel,
}: {
  error: Error | null;
  extraActions?: ReactNode;
  pending: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <>
      {error && <Alert color="red">{error.message}</Alert>}
      <Group>
        <Button loading={pending} type="submit">
          {submitLabel}
        </Button>
        {extraActions}
        <Button variant="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </Group>
    </>
  );
}
