import {
  ActionIcon,
  Card,
  createTheme,
  Group,
  NavLink,
  Popover,
  Select,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";

/**
 * Every icon's size, set for all of lucide's icons in main.tsx: the
 * theme's text size, sm (14px), rather than lucide's 24. A spacer that
 * stands in for an icon is as wide.
 */
export const ICON_SIZE = 14;

/**
 * The weight of text that stands out, such as a Heading or a
 * transaction's amount: Mantine's medium (600), which its own labels
 * and buttons use. `fw` passes its value through as is, so it takes
 * this rather than "medium".
 */
export const MEDIUM_WEIGHT = "var(--mantine-font-weight-medium)";

export const theme = createTheme({
  components: {
    ActionIcon: ActionIcon.extend({
      defaultProps: {
        variant: "subtle",
      },
    }),
    Card: Card.extend({
      defaultProps: {
        withBorder: true,
        padding: "xs",
      },
      // Mantine's Card clips with `overflow: hidden`, which cuts off
      // chart tooltips (a tall category breakdown extends past the card
      // edge). Nothing here relies on the clip — we use no `Card.Section`
      // — so let content escape and tooltips render in full.
      styles: {
        root: { overflow: "visible" },
      },
    }),
    Group: Group.extend({
      defaultProps: {
        gap: "xs",
      },
    }),
    NavLink: NavLink.extend({
      defaultProps: {
        px: "xs",
      },
    }),
    // Menus and Select dropdowns are Popovers too. The shadow sets a
    // floating panel off the bordered cards beneath it. Ours open from
    // a control at the end of a row, such as the chart filters' funnel
    // or the header's menus, so they line up with its end. A dropdown
    // as wide as its input sits the same either way.
    Popover: Popover.extend({
      defaultProps: {
        position: "bottom-end",
        shadow: "md",
      },
    }),
    // Tapping the selected option would clear it, emptying a required
    // field. Optional fields clear with `clearable` (the X) instead.
    Select: Select.extend({
      defaultProps: {
        allowDeselect: false,
      },
    }),
    Stack: Stack.extend({
      defaultProps: {
        gap: "xs",
      },
    }),
    Text: Text.extend({
      defaultProps: {
        size: "sm",
      },
    }),
    Title: Title.extend({
      defaultProps: {
        order: 4,
      },
    }),
    // By default Mantine opens tooltips on mouse hover only, not on a
    // tap. `touch` lets a tap open one too. Long labels wrap at 300px;
    // short ones stay narrow.
    Tooltip: Tooltip.extend({
      defaultProps: {
        events: { hover: true, focus: false, touch: true },
        maw: 300,
        multiline: true,
      },
    }),
  },
});
