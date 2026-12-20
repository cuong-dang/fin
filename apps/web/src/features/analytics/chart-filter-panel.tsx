import { SectionHeader } from "@/components/section-header";

import {
  ActionIcon,
  Box,
  Button,
  Checkbox,
  Group,
  Popover,
  type RenderTreeNodePayload,
  ScrollArea,
  Stack,
  Tree,
  UnstyledButton,
  useTree,
} from "@mantine/core";
import { ChevronDown, ChevronRight, Funnel } from "lucide-react";

import type { FilterNode } from "./filter-tree";
import type { ChartFiltersState } from "./use-chart-filters";

// A tree row: its chevron, as in the sidebar, then its checkbox.
function renderNode({
  node,
  expanded,
  hasChildren,
  elementProps,
  tree,
}: RenderTreeNodePayload) {
  const checked = tree.isNodeChecked(node.value);
  // `nowrap`: a long name wraps inside its checkbox's label, rather
  // than the checkbox dropping onto a line of its own.
  return (
    <Group wrap="nowrap" {...elementProps}>
      {hasChildren ? (
        <UnstyledButton
          aria-label={expanded ? "Collapse" : "Expand"}
          // Sizes the button to its icon, so the row centers the icon on
          // the checkbox. Otherwise the icon sits on the button's line of
          // text, below the checkbox's middle.
          display="flex"
          onClick={() => tree.toggleExpanded(node.value)}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </UnstyledButton>
      ) : (
        // Keeps a row without a chevron in line with the rows that
        // have one.
        <Box w={14} />
      )}
      <Checkbox
        checked={checked}
        indeterminate={tree.isNodeIndeterminate(node.value)}
        label={node.label}
        onChange={() =>
          checked ? tree.uncheckNode(node.value) : tree.checkNode(node.value)
        }
      />
    </Group>
  );
}

/** A tree of checkboxes; `checked` is its checked leaves. */
function FilterTree({
  data,
  checked,
  onCheckedChange,
}: {
  data: FilterNode[];
  checked: string[];
  onCheckedChange: (checked: string[]) => void;
}) {
  const tree = useTree({
    checkedState: checked,
    onCheckedStateChange: onCheckedChange,
  });
  return (
    <Tree
      data={data}
      // A row's name checks it, so only its chevron expands it.
      expandOnClick={false}
      renderNode={renderNode}
      tree={tree}
    />
  );
}

/**
 * A chart's filters (`useChartFilters`), behind a funnel beside its
 * toggle: the category tree, then the tags in the same tree, flat. The
 * funnel fills while something in the view is filtered out.
 */
export function ChartFilterPanel({ filters }: { filters: ChartFiltersState }) {
  return (
    <Popover
      position="bottom-end"
      shadow="md"
      // Room for a subcategory two levels down, as under Net's Out, on a
      // 360px phone. Left to size itself, the panel would grow with its
      // longest name.
      width={300}
    >
      <Popover.Target>
        <ActionIcon
          aria-label="Filters"
          {...(filters.filtered && { variant: "filled" })}
        >
          <Funnel size={14} />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack>
          {/* At most half the screen, so the panel fits on a phone. */}
          <ScrollArea.Autosize mah="50dvh">
            <Stack>
              <SectionHeader compact>Categories</SectionHeader>
              <FilterTree
                checked={filters.checked}
                data={filters.tree}
                onCheckedChange={filters.setChecked}
              />
              <SectionHeader compact>Tags</SectionHeader>
              <FilterTree
                checked={filters.checkedTags}
                data={filters.tagTree}
                onCheckedChange={filters.setCheckedTags}
              />
            </Stack>
          </ScrollArea.Autosize>
          <Group justify="flex-end">
            <Button
              disabled={!filters.filtered}
              size="xs"
              variant="subtle"
              onClick={filters.reset}
            >
              Reset
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
