import { Heading } from "@/components/heading";
import { TransactionsList } from "@/features/transactions/transactions-list";
import { listAccounts } from "@/lib/endpoints";

import { CloseButton, Group, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

export function TransactionsRoute() {
  const [params] = useSearchParams();
  const accountId = params.get("accountId") ?? undefined;
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: listAccounts });
  const accountName = accountId
    ? accountsQ.data?.find((a) => a.id === accountId)?.name
    : undefined;

  return (
    <>
      {accountName && (
        <Group>
          <Text c="dimmed">Filtered by:</Text>
          <Heading>{accountName}</Heading>
          <CloseButton
            aria-label="Clear filter"
            component={Link}
            to="/transactions"
          />
        </Group>
      )}
      <TransactionsList accountId={accountId} />
    </>
  );
}
