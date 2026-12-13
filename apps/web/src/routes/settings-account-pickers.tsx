import { EmptyState, loadError, PageLoadError } from "@/components/load-state";
import { PageShell } from "@/components/page-shell";
import { SectionHeader } from "@/components/section-header";
import {
  listAccountGroups,
  listAccounts,
  updateAccountPickers,
} from "@/lib/endpoints";

import {
  type Account,
  type AccountGroup,
  type AccountPicker,
  accountPicker,
  accountPickerLabels,
} from "@fin/schemas";
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { useNavigate } from "react-router";

const PICKERS = accountPicker.options;

/**
 * Settings › Account pickers: which accounts the Expense, Income,
 * Transfer and Payment pickers list before "Show all accounts". One row
 * per active account (archived ones have to be unarchived first), one
 * column per picker. Refunds use the Expense column. Payment from
 * covers card, loan and bill payments and their default pay-from.
 */
export function SettingsAccountPickersRoute() {
  const groupsQ = useQuery({
    queryKey: ["account-groups"],
    queryFn: listAccountGroups,
  });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: listAccounts });

  if (groupsQ.isLoading || accountsQ.isLoading) return null;
  const error = loadError(groupsQ, accountsQ);
  if (error) return <PageLoadError error={error} title="Account pickers" />;
  const active = (accountsQ.data ?? []).filter((a) => a.archivedAt === null);

  if (active.length === 0) {
    return (
      <PageShell title="Account pickers">
        <EmptyState>No accounts yet.</EmptyState>
      </PageShell>
    );
  }
  // The form has its own Cancel, so no Back link (see PageShell). Wider
  // than a form, so the matrix's names and headers fit on one line.
  return (
    <PageShell size="sm" title="Account pickers" withBackLink={false}>
      <PickerForm accounts={active} groups={groupsQ.data ?? []} />
    </PageShell>
  );
}

function PickerForm({
  accounts,
  groups,
}: {
  accounts: Account[];
  groups: AccountGroup[];
}) {
  const navigate = useNavigate();
  const goBack = () => navigate(-1);
  const qc = useQueryClient();
  // Unsaved ticks by account id; accounts not in here show what the
  // server has.
  const [edits, setEdits] = useState<Record<string, AccountPicker[]>>({});
  const ticks = (a: Account) => edits[a.id] ?? a.pickers;
  const changed = accounts.filter((a) => !samePickers(ticks(a), a.pickers));

  const mutation = useMutation({
    mutationFn: () =>
      updateAccountPickers({
        accounts: changed.map((a) => ({ accountId: a.id, pickers: ticks(a) })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      goBack();
    },
  });

  function toggle(a: Account, p: AccountPicker, on: boolean) {
    const current = ticks(a);
    setEdits((prev) => ({
      ...prev,
      [a.id]: PICKERS.filter((q) => (q === p ? on : current.includes(q))),
    }));
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Nothing to save, and the server wants at least one account.
        if (changed.length === 0) goBack();
        else mutation.mutate();
      }}
    >
      <Stack>
        <Table stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              {PICKERS.map((p) => (
                <Table.Th key={p} fw={500}>
                  {accountPickerLabels[p]}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {groups.map((g) => {
              const rows = accounts.filter((a) => a.accountGroupId === g.id);
              if (rows.length === 0) return null;
              return (
                <Fragment key={g.id}>
                  <Table.Tr>
                    <Table.Td colSpan={PICKERS.length + 1}>
                      <SectionHeader>{g.name}</SectionHeader>
                    </Table.Td>
                  </Table.Tr>
                  {rows.map((a) => (
                    <Table.Tr key={a.id}>
                      <Table.Td>
                        <Text>
                          <b>{a.name}</b>{" "}
                          <Text c="dimmed" component="span">
                            {a.currency}
                          </Text>
                        </Text>
                      </Table.Td>
                      {PICKERS.map((p) => (
                        <Table.Td key={p}>
                          <Checkbox
                            aria-label={`${a.name}: ${accountPickerLabels[p]}`}
                            checked={ticks(a).includes(p)}
                            onChange={(e) =>
                              toggle(a, p, e.currentTarget.checked)
                            }
                          />
                        </Table.Td>
                      ))}
                    </Table.Tr>
                  ))}
                </Fragment>
              );
            })}
          </Table.Tbody>
        </Table>
        {mutation.error && (
          <Alert color="red">{(mutation.error as Error).message}</Alert>
        )}
        <Group>
          <Button loading={mutation.isPending} type="submit">
            Save
          </Button>
          <Button variant="subtle" onClick={goBack}>
            Cancel
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function samePickers(a: AccountPicker[], b: AccountPicker[]): boolean {
  return a.length === b.length && a.every((p) => b.includes(p));
}
