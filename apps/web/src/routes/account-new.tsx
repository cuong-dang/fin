import { loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import { AccountForm } from "@/features/accounts/account-form";
import {
  createAccount,
  listAccountGroups,
  listAccounts,
  listCategories,
  listTags,
} from "@/lib/endpoints";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

export function AccountNewRoute() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const groupsQ = useQuery({
    queryKey: ["account-groups"],
    queryFn: listAccountGroups,
  });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: listAccounts });
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: listCategories,
  });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: () => listTags() });

  const goBack = () => navigate(-1);
  const mutation = useMutation({
    mutationFn: createAccount,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["account-groups"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
      qc.invalidateQueries({ queryKey: ["tags"] });
      goBack();
    },
  });

  if (
    groupsQ.isLoading ||
    accountsQ.isLoading ||
    categoriesQ.isLoading ||
    tagsQ.isLoading
  ) {
    return null;
  }
  const error = loadError(groupsQ, accountsQ, categoriesQ, tagsQ);
  if (error) return <PageLoadError error={error} title="New account" />;

  return (
    <PageShell title="New account" withBackLink={false}>
      <AccountForm
        allAccounts={accountsQ.data ?? []}
        categories={categoriesQ.data ?? []}
        error={mutation.error ? (mutation.error as Error).message : null}
        groups={groupsQ.data ?? []}
        mode={{ kind: "new", onSubmit: (body) => mutation.mutate(body) }}
        pending={mutation.isPending}
        submitLabel="Create"
        tags={tagsQ.data ?? []}
        onCancel={goBack}
      />
    </PageShell>
  );
}
