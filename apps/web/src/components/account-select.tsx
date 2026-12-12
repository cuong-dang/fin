import { pickerAccounts } from "@/lib/account-pickers";
import { listAccountGroups } from "@/lib/endpoints";

import type { Account, AccountPicker } from "@fin/schemas";
import { CheckIcon, Combobox, Select } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";

// Option value for "Show all accounts". Account ids are UUIDs, so it
// can't collide with one.
const SHOW_ALL = "show-all";

/**
 * Account picker that renders Mantine `Select` with options grouped by
 * `accountGroupId`. The caller pre-filters the `accounts` pool (CC
 * only, exclude-current, etc.); this component only handles the UI
 * presentation — fetching the account-group names and building the
 * grouped data.
 *
 * The cached `["account-groups"]` query is shared across instances —
 * callers don't need to wire up an extra `useQuery`.
 *
 * With `picker` set, the dropdown lists only the accounts ticked for
 * it in Settings › Account pickers, plus the current value, and ends
 * with "Show all accounts", which expands it to the whole pool in
 * place. The pickers for which card or loan to pay leave `picker`
 * unset and list the whole pool.
 *
 * `allowNone` toggles Mantine's built-in clear button (the X). When
 * cleared, the parent receives "" (empty string) as the new value.
 * Required pickers omit it — there's no clear affordance.
 *
 * Deliberately not searchable: search-as-you-type would pop the mobile
 * soft keyboard on tap, which eats half the screen. "Show all
 * accounts" is the way to a rarely used account.
 */
export function AccountSelect({
  accounts,
  picker,
  value,
  onChange,
  label,
  description,
  placeholder = "Select…",
  required = false,
  allowNone = false,
  disabled = false,
}: {
  accounts: Account[];
  picker?: AccountPicker | undefined;
  value: string;
  onChange: (id: string) => void;
  label?: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  /** Surface Mantine's clear (X) button. Use for optional fields where
   *  the parent should accept "" when cleared. */
  allowNone?: boolean;
  disabled?: boolean;
}) {
  const groupsQ = useQuery({
    queryKey: ["account-groups"],
    queryFn: listAccountGroups,
  });
  const [showAll, setShowAll] = useState(false);
  const [opened, setOpened] = useState(false);
  // Select closes its dropdown after every pick. Picking "Show all
  // accounts" sets this to skip that close, so the list expands in
  // place.
  const keepOpen = useRef(false);

  const { shown, hasMore } = pickerAccounts(accounts, picker, value, showAll);
  // Walk groups (the source of truth for naming + ordering) and slot
  // accounts into them. Empty groups — no accounts in this picker's
  // filtered pool — are skipped so the dropdown isn't littered with
  // bare headers.
  const groups = (groupsQ.data ?? [])
    .map((g) => ({
      group: g.name,
      items: shown
        .filter((a) => a.accountGroupId === g.id)
        .map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` })),
    }))
    .filter((g) => g.items.length > 0);
  const data = hasMore
    ? [...groups, { value: SHOW_ALL, label: "Show all accounts" }]
    : groups;

  return (
    <Select
      clearable={allowNone}
      data={data}
      description={description}
      disabled={disabled}
      dropdownOpened={opened}
      label={label}
      placeholder={placeholder}
      // A chevron, the app's sign for a list that expands, sets "Show
      // all accounts" apart from the accounts. `renderOption` replaces
      // all Mantine draws in an option, so the accounts get its check
      // mark back, with its own class.
      renderOption={({ option, checked }) =>
        option.value === SHOW_ALL ? (
          <>
            <ChevronDown size={14} />
            <span>{option.label}</span>
          </>
        ) : (
          <>
            {checked && (
              <CheckIcon
                className={Combobox.classes.optionsDropdownCheckIcon}
              />
            )}
            <span>{option.label}</span>
          </>
        )
      }
      required={required}
      value={value || null}
      onChange={(v) => v !== SHOW_ALL && onChange(v ?? "")}
      onDropdownClose={() => {
        if (keepOpen.current) keepOpen.current = false;
        else setOpened(false);
      }}
      onDropdownOpen={() => setOpened(true)}
      onOptionSubmit={(v) => {
        if (v !== SHOW_ALL) return;
        keepOpen.current = true;
        setShowAll(true);
      }}
    />
  );
}
