import { CHART_SELECT_WIDTH } from "@/theme";

import {
  Button,
  Checkbox,
  Combobox,
  Group,
  Input,
  InputBase,
  ScrollArea,
  Text,
  useCombobox,
} from "@mantine/core";

type Option = { value: string; label: string };

// Mantine's Select dropdowns stop at this height and scroll (their
// `maxDropdownHeight` default). Same cap here, so a long list can't
// run off the screen.
const MAX_DROPDOWN_HEIGHT = 220;

/**
 * Multi-select dropdown that shows a one-line summary instead of
 * pills. Click the trigger to open a list of options with checkboxes;
 * clicking an option toggles its membership.
 *
 * State model mirrors the existing chart filters: `value === null`
 * means "uninitialized" (display the "All …" placeholder, treat
 * every option as effectively selected). An explicit array — even
 * one matching every option — replaces that. Empty array = "none
 * selected" (intentional filter that excludes everything).
 *
 * Built on Mantine's `Combobox` primitive because the prebuilt
 * `MultiSelect` is pill-based; the checklist pattern needs custom
 * target + option content.
 */
export function MultiSelectChecklist({
  options,
  value,
  onChange,
  noun,
  ariaLabel,
}: {
  options: Option[];
  /** null = uninitialized (all-selected placeholder). */
  value: string[] | null;
  onChange: (next: string[]) => void;
  /** What the options are, plural and lowercase, for the summary:
   *  "tags" gives "All tags", "3 tags selected", "No tags selected". */
  noun: string;
  ariaLabel: string;
}) {
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  const allValues = options.map((o) => o.value);
  // Treat null AND the array-form of "every option selected" as the
  // same logical state — lets the user deselect and re-select all
  // options and have the placeholder come back.
  const effectiveSelected = value ?? allValues;
  const isAllSelected =
    effectiveSelected.length === allValues.length &&
    allValues.every((v) => effectiveSelected.includes(v));

  // The summary counts the rows that show as checked. A saved value
  // can also hold ids that are no longer options (a deleted tag, say);
  // those don't count.
  const checked = options.filter((o) => effectiveSelected.includes(o.value));
  const displayed = (() => {
    if (isAllSelected) return `All ${noun}`;
    if (checked.length === 0) return `No ${noun} selected`;
    if (checked.length === 1) return checked[0]!.label;
    return `${checked.length} ${noun} selected`;
  })();

  const toggle = (v: string) => {
    const curr = value ?? allValues;
    onChange(curr.includes(v) ? curr.filter((x) => x !== v) : [...curr, v]);
  };

  return (
    <Combobox store={combobox} onOptionSubmit={toggle}>
      <Combobox.Target>
        <InputBase
          aria-label={ariaLabel}
          component="button"
          pointer
          rightSection={<Combobox.Chevron />}
          rightSectionPointerEvents="none"
          type="button"
          w={CHART_SELECT_WIDTH}
          onClick={() => combobox.toggleDropdown()}
        >
          {isAllSelected || checked.length === 0 ? (
            <Input.Placeholder>{displayed}</Input.Placeholder>
          ) : (
            // A single pick shows its name, which can be longer than
            // the box. Clip it with "…", as a Select clips its value.
            <Text truncate>{displayed}</Text>
          )}
        </InputBase>
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Options>
          <ScrollArea.Autosize mah={MAX_DROPDOWN_HEIGHT} type="scroll">
            {options.map((o) => {
              const checked = effectiveSelected.includes(o.value);
              return (
                <Combobox.Option key={o.value} active={checked} value={o.value}>
                  <Group wrap="nowrap">
                    <Checkbox.Indicator checked={checked} />
                    <Text>{o.label}</Text>
                  </Group>
                </Combobox.Option>
              );
            })}
          </ScrollArea.Autosize>
        </Combobox.Options>
        {/* Bulk actions. Outside `<Combobox.Options>` so they aren't
            keyboard-navigable as options — they're not selections,
            they replace the whole selection in one shot. */}
        <Combobox.Footer>
          <Group justify="space-between">
            <Button
              disabled={isAllSelected}
              size="compact-xs"
              variant="subtle"
              onClick={() => onChange(allValues)}
            >
              Select all
            </Button>
            <Button
              disabled={effectiveSelected.length === 0}
              size="compact-xs"
              variant="subtle"
              onClick={() => onChange([])}
            >
              Clear
            </Button>
          </Group>
        </Combobox.Footer>
      </Combobox.Dropdown>
    </Combobox>
  );
}
