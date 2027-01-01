import {
  type CategoryWithSubs,
  type ChartItem,
  LOAN_DISBURSEMENTS,
  LOAN_PRINCIPAL,
  noSubcategory,
  SET_ASIDES,
} from "@fin/schemas";

import { DIRECTION_LABEL } from "./cash-flow-state";

/**
 * What a chart shows, which decides its filter's tree: Cash flow's
 * Out, In or Net, or By category & tag's Expense or Income.
 */
export type FilterScope = "out" | "in" | "net" | "expense" | "income";

/**
 * A node of a filter's tree, in the shape Mantine's `Tree` takes. A
 * row the chart can hide: a category, with its subcategories and its
 * (No subcategory) as children, a subcategory, a made-up row or a tag.
 * Or, with `group`, a heading over rows, such as Net's Out and In,
 * which hides nothing by its own value.
 */
export type FilterNode = {
  value: string;
  label: string;
  children?: FilterNode[];
  group?: true;
};

function categoryRows(
  categories: readonly CategoryWithSubs[],
  kind: CategoryWithSubs["kind"],
): FilterNode[] {
  return categories
    .filter((c) => c.kind === kind)
    .map((c) => ({
      value: c.id,
      label: c.name,
      ...(c.subcategories.length > 0 && {
        children: [
          ...c.subcategories.map((s) => ({ value: s.id, label: s.name })),
          madeUpRow(noSubcategory(c.id)),
        ],
      }),
    }));
}

const madeUpRow = (item: ChartItem): FilterNode => ({
  value: item.id,
  label: item.name,
});

/**
 * The category tree for a chart's view: the categories of its kind,
 * and on Cash flow the made-up rows for money with no category, so
 * every entry the view counts goes under one of its rows (see
 * `cashFlowQuery` in @fin/schemas). Net has Out's rows and In's, each
 * under its heading.
 */
export function filterTree(
  scope: FilterScope,
  categories: readonly CategoryWithSubs[],
): FilterNode[] {
  const out = [
    ...categoryRows(categories, "expense"),
    madeUpRow(LOAN_PRINCIPAL),
    madeUpRow(SET_ASIDES),
  ];
  const into = [
    ...categoryRows(categories, "income"),
    madeUpRow(LOAN_DISBURSEMENTS),
  ];
  switch (scope) {
    case "out":
      return out;
    case "in":
      return into;
    case "net":
      return [
        {
          value: "out",
          label: DIRECTION_LABEL.out,
          group: true,
          children: out,
        },
        { value: "in", label: DIRECTION_LABEL.in, group: true, children: into },
      ];
    case "expense":
      return categoryRows(categories, "expense");
    case "income":
      return categoryRows(categories, "income");
  }
}

/** The ids of the tree's rows: everything its view can hide. */
function rowIds(tree: readonly FilterNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (nodes: readonly FilterNode[]) => {
    for (const node of nodes) {
      if (!node.group) ids.add(node.value);
      if (node.children) walk(node.children);
    }
  };
  walk(tree);
  return ids;
}

/** The hidden ids that name one of the tree's rows. */
export function hiddenInTree(
  tree: readonly FilterNode[],
  hidden: readonly string[],
): string[] {
  const ids = rowIds(tree);
  return hidden.filter((id) => ids.has(id));
}

/**
 * The leaves to check: each one not hidden, under no hidden category.
 * Mantine's tree checks a parent when all its leaves are, and shows it
 * half-checked when some are.
 */
export function checkedLeaves(
  tree: readonly FilterNode[],
  hidden: readonly string[],
): string[] {
  const walk = (nodes: readonly FilterNode[], under: boolean): string[] =>
    nodes.flatMap((node) => {
      const isHidden = under || (!node.group && hidden.includes(node.value));
      if (node.children) return walk(node.children, isHidden);
      return isHidden ? [] : [node.value];
    });
  return walk(tree, false);
}

/**
 * The hidden ids once the tree's checked leaves are `checked`: each
 * row left unchecked, except that a category with nothing under it
 * checked hides by its own id, which also takes any subcategory it
 * gets later. Hidden ids that aren't the tree's, such as another
 * view's, stay hidden.
 */
export function hiddenAfter(
  tree: readonly FilterNode[],
  hidden: readonly string[],
  checked: readonly string[],
): string[] {
  const ids = rowIds(tree);
  const walk = (nodes: readonly FilterNode[]): string[] =>
    nodes.flatMap((node) => {
      if (!node.children)
        return checked.includes(node.value) ? [] : [node.value];
      if (!node.group && node.children.every((c) => !checked.includes(c.value)))
        return [node.value];
      return walk(node.children);
    });
  return [...hidden.filter((id) => !ids.has(id)), ...walk(tree)];
}
