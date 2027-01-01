import { AddButton } from "@/components/add-button";
import { DangerZone } from "@/components/danger-zone";
import { DestructiveButton } from "@/components/destructive-button";
import { FormActions } from "@/components/form-actions";
import { loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import {
  deleteCategory,
  listCategories,
  updateCategory,
} from "@/lib/endpoints";

import type { CategoryWithSubs, UpdateCategoryBody } from "@fin/schemas";
import {
  Checkbox,
  CloseButton,
  Group,
  Input,
  Stack,
  TextInput,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { NotFoundRoute } from "./not-found";

export function CategoryEditRoute() {
  const { id } = useParams<{ id: string }>();
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: listCategories,
  });
  const category = categoriesQ.data?.find((c) => c.id === id);
  if (categoriesQ.isLoading) return null;
  const error = loadError(categoriesQ);
  if (error) return <PageLoadError error={error} title="Edit category" />;
  if (!category) return <NotFoundRoute />;
  return <Form category={category} />;
}

function Form({ category }: { category: CategoryWithSubs }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState(category.name);
  // As the form opened. A refetch can bring `category` one that was
  // added elsewhere, which isn't for Save to delete.
  const [saved] = useState(category.subcategories);
  // One added here has no id until it's saved.
  const [subcategories, setSubcategories] =
    useState<{ id?: string; name: string }[]>(saved);
  const [askForSubcategory, setAskForSubcategory] = useState(
    category.askForSubcategory,
  );

  const goBack = () => navigate(-1);
  function go() {
    qc.invalidateQueries({ queryKey: ["categories"] });
    goBack();
  }
  const save = useMutation({
    mutationFn: (body: UpdateCategoryBody) => updateCategory(category.id, body),
    onSuccess: go,
  });
  const del = useMutation({
    mutationFn: () => deleteCategory(category.id),
    onSuccess: go,
  });

  const rename = (index: number, next: string) =>
    setSubcategories((prev) =>
      prev.map((s, i) => (i === index ? { ...s, name: next } : s)),
    );
  const remove = (index: number) =>
    setSubcategories((prev) => prev.filter((_, i) => i !== index));

  const handleSubmit: ComponentProps<"form">["onSubmit"] = (e) => {
    e.preventDefault();
    const kept = new Set(subcategories.map((s) => s.id));
    const deleted = saved.filter((s) => !kept.has(s.id));
    if (deleted.length > 0) {
      const names = deleted.map((s) => `"${s.name}"`).join(", ");
      if (!confirm(deleteMessage(names))) return;
    }
    save.mutate({
      name,
      subcategories,
      deletedSubcategoryIds: deleted.map((s) => s.id),
      askForSubcategory,
    });
  };

  return (
    <PageShell title={`Edit ${category.kind} category`} withBackLink={false}>
      <form onSubmit={handleSubmit}>
        <Stack>
          <TextInput
            label="Name"
            maxLength={100}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input.Wrapper label="Subcategories">
            <Stack>
              {subcategories.map((s, i) => (
                <Group key={i}>
                  <TextInput
                    aria-label={`Subcategory ${i + 1}`}
                    autoFocus={!s.id}
                    flex={1}
                    maxLength={100}
                    required
                    value={s.name}
                    onChange={(e) => rename(i, e.target.value)}
                  />
                  <CloseButton
                    aria-label={`Remove subcategory ${i + 1}`}
                    onClick={() => remove(i)}
                  />
                </Group>
              ))}
              <AddButton
                onClick={() =>
                  setSubcategories((prev) => [...prev, { name: "" }])
                }
              >
                Add subcategory
              </AddButton>
            </Stack>
          </Input.Wrapper>
          {subcategories.length > 0 && (
            <Checkbox
              checked={askForSubcategory}
              label="Ask before saving a transaction without a subcategory"
              onChange={(e) => setAskForSubcategory(e.currentTarget.checked)}
            />
          )}
          <FormActions
            pending={save.isPending}
            submitLabel="Save"
            onCancel={goBack}
          />
        </Stack>
      </form>
      <DangerZone description="Deleting takes the category and its subcategories out of the pickers. Past transactions and charts keep them.">
        <DestructiveButton
          confirmMessage={deleteMessage(`"${category.name}"`)}
          onConfirm={() => del.mutate()}
        >
          Delete category
        </DestructiveButton>
      </DangerZone>
    </PageShell>
  );
}

const deleteMessage = (names: string) =>
  `Delete ${names}? Past transactions won't change. This cannot be undone.`;
