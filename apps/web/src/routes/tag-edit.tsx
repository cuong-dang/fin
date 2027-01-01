import { DangerZone } from "@/components/danger-zone";
import { DestructiveButton } from "@/components/destructive-button";
import { FormActions } from "@/components/form-actions";
import { loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import { deleteTag, listTags, updateTag } from "@/lib/endpoints";

import type { Tag } from "@fin/schemas";
import { Stack, TextInput } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { NotFoundRoute } from "./not-found";

export function TagEditRoute() {
  const { id } = useParams<{ id: string }>();
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: () => listTags() });
  const tag = tagsQ.data?.find((t) => t.id === id);
  if (tagsQ.isLoading) return null;
  const error = loadError(tagsQ);
  if (error) return <PageLoadError error={error} title="Edit tag" />;
  if (!tag) return <NotFoundRoute />;
  return <Form tag={tag} />;
}

function Form({ tag }: { tag: Tag }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState(tag.name);

  const goBack = () => navigate(-1);
  function go() {
    qc.invalidateQueries({ queryKey: ["tags"] });
    goBack();
  }
  const save = useMutation({
    mutationFn: () => updateTag(tag.id, { name }),
    onSuccess: go,
  });
  const del = useMutation({
    mutationFn: () => deleteTag(tag.id),
    onSuccess: go,
  });

  return (
    <PageShell title="Edit tag" withBackLink={false}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Stack>
          <TextInput
            autoFocus
            label="Name"
            maxLength={100}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <FormActions
            pending={save.isPending}
            submitLabel="Save"
            onCancel={goBack}
          />
        </Stack>
      </form>
      <DangerZone description="Deleting takes the tag off every transaction, bill and loan that has it.">
        <DestructiveButton
          confirmMessage={`Delete "${tag.name}"? Past transactions lose it. This cannot be undone.`}
          onConfirm={() => del.mutate()}
        >
          Delete tag
        </DestructiveButton>
      </DangerZone>
    </PageShell>
  );
}
