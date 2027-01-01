import { CreateNameModal } from "@/components/create-name-modal";
import { EmptyState, loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import { SectionHeader } from "@/components/section-header";
import {
  createCategory,
  createTag,
  listCategories,
  listTags,
} from "@/lib/endpoints";

import type { CategoryKind, CategoryWithSubs, Tag } from "@fin/schemas";
import { ActionIcon, Group, NavLink, Stack } from "@mantine/core";
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";

export function SettingsCategoriesRoute() {
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: listCategories,
  });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: () => listTags() });
  const categories = categoriesQ.data ?? [];

  if (categoriesQ.isLoading || tagsQ.isLoading) return null;
  const error = loadError(categoriesQ, tagsQ);
  if (error) return <PageLoadError error={error} title="Categories & tags" />;

  return (
    <PageShell title="Categories & tags">
      <CategorySection
        categories={categories.filter((c) => c.kind === "expense")}
        kind="expense"
      />
      <CategorySection
        categories={categories.filter((c) => c.kind === "income")}
        kind="income"
      />
      <TagSection tags={tagsQ.data ?? []} />
    </PageShell>
  );
}

function CategorySection({
  categories,
  kind,
}: {
  categories: CategoryWithSubs[];
  kind: CategoryKind;
}) {
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (name: string) => createCategory({ kind, name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });
  return (
    <Section
      create={create}
      newLabel={`New ${kind} category`}
      title={`${kind} categories`}
    >
      {categories.length === 0 && (
        <EmptyState>No {kind} categories yet.</EmptyState>
      )}
      {categories.map((c) => (
        <NavLink
          key={c.id}
          component={Link}
          description={c.subcategories.map((s) => s.name).join(", ")}
          label={c.name}
          to={`/categories/${c.id}/edit`}
        />
      ))}
    </Section>
  );
}

function TagSection({ tags }: { tags: Tag[] }) {
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (name: string) => createTag({ name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tags"] }),
  });
  return (
    <Section create={create} newLabel="New tag" title="Tags">
      {tags.length === 0 && <EmptyState>No tags yet.</EmptyState>}
      {tags.map((t) => (
        <NavLink
          key={t.id}
          component={Link}
          label={t.name}
          to={`/tags/${t.id}/edit`}
        />
      ))}
    </Section>
  );
}

/**
 * A list under its title, with a + that asks for a name and creates it.
 * If that fails, the name stays up to fix.
 */
function Section({
  children,
  create,
  newLabel,
  title,
}: {
  children: ReactNode;
  create: UseMutationResult<unknown, Error, string>;
  newLabel: string;
  title: string;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <Stack>
      <Group justify="space-between">
        <SectionHeader>{title}</SectionHeader>
        <ActionIcon aria-label={newLabel} onClick={() => setCreating(true)}>
          <Plus />
        </ActionIcon>
      </Group>
      {children}
      {creating && (
        <CreateNameModal
          pending={create.isPending}
          title={newLabel}
          onCancel={() => setCreating(false)}
          onSubmit={(name) =>
            create.mutate(name, { onSuccess: () => setCreating(false) })
          }
        />
      )}
    </Stack>
  );
}
