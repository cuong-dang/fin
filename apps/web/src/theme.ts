import {
  ActionIcon,
  Card,
  createTheme,
  Group,
  NavLink,
  Select,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";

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

/**
 * One width for the selects on the Charts page: the category, tag and
 * account-group filters, Drill into, Currency and Budget history. Left
 * alone, each sizes itself (a Select to the browser's default input
 * width, a filter to its summary), so they don't line up where they
 * stack, as on a phone. 240px leaves room for the longest filter
 * summary, "No subcategories selected".
 */
export const CHART_SELECT_WIDTH = 240;
