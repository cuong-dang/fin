import { updateCategory } from "@/lib/endpoints";

import type { CategoryWithSubs } from "@fin/schemas";
import { Button, Checkbox, Group, Modal, Stack } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

/**
 * Asks before saving a transaction that has no subcategory in some of
 * its `categories`. Each can be set not to ask again, for the whole
 * workspace; its page in Settings turns the question back on.
 */
export function NoSubcategoryDialog({
  categories,
  onCancel,
  onSave,
}: {
  categories: CategoryWithSubs[];
  onCancel: () => void;
  onSave: () => void;
}) {
  const qc = useQueryClient();
  const [ticked, setTicked] = useState<string[]>([]);
  const stopAsking = useMutation({
    mutationFn: (ids: string[]) =>
      Promise.all(
        ids.map((id) => updateCategory(id, { askForSubcategory: false })),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });
  return (
    <Modal
      centered
      opened
      title="Save without a subcategory?"
      onClose={onCancel}
    >
      <Stack>
        <Checkbox.Group value={ticked} onChange={setTicked}>
          <Stack>
            {categories.map((c) => (
              <Checkbox
                key={c.id}
                label={`Don't ask again for ${c.name}`}
                value={c.id}
              />
            ))}
          </Stack>
        </Checkbox.Group>
        <Group justify="flex-end">
          <Button
            // Enter says yes, as in a `confirm`. By default the focus
            // would go to the header's X.
            data-autofocus
            onClick={() => {
              if (ticked.length > 0) stopAsking.mutate(ticked);
              onSave();
            }}
          >
            Save
          </Button>
          <Button variant="subtle" onClick={onCancel}>
            Cancel
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
