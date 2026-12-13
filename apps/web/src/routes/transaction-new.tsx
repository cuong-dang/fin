import { loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import { TransactionForm } from "@/features/transactions/transaction-form.js";
import {
  createTransaction,
  listAccounts,
  listBills,
  listCategories,
  listTags,
} from "@/lib/endpoints";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

export function TransactionNewRoute() {
  const navigate = useNavigate();
  const goBack = () => navigate(-1);

  const qc = useQueryClient();
  const accountsQ = useQuery({
    queryKey: ["accounts"],
    queryFn: listAccounts,
  });
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: listCategories,
  });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: () => listTags() });
  const billsQ = useQuery({
    queryKey: ["bills"],
    queryFn: listBills,
  });

  const mutation = useMutation({
    mutationFn: createTransaction,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] }); // balance changes
      qc.invalidateQueries({ queryKey: ["categories"] });
      goBack();
    },
  });

  if (
    accountsQ.isLoading ||
    categoriesQ.isLoading ||
    tagsQ.isLoading ||
    billsQ.isLoading
  ) {
    return null;
  }
  const error = loadError(accountsQ, categoriesQ, tagsQ, billsQ);
  if (error) return <PageLoadError error={error} title="New transaction" />;

  return (
    <PageShell title="New transaction" withBackLink={false}>
      <TransactionForm
        accounts={accountsQ.data ?? []}
        bills={billsQ.data ?? []}
        categories={categoriesQ.data ?? []}
        error={mutation.error ? (mutation.error as Error).message : null}
        pending={mutation.isPending}
        submitLabel="Create"
        tags={tagsQ.data ?? []}
        onCancel={goBack}
        onSubmit={(body) => mutation.mutate(body)}
      />
    </PageShell>
  );
}
