// a view's filters: conditions on its rows, and groups of conditions and other groups tested together
import { isFilterGroup } from './model';
import type { FilterNode, FilterRule } from './model';

// how far groups go inside one another where they are made. a file may have more
export const MAX_GROUPS_DEEP = 3;

// the filters with one of them, however deep it is, changed into others: another in its place, a copy beside
// it or nothing
export function changeFilters(
  filters: FilterNode[],
  id: string,
  change: (node: FilterNode) => FilterNode[],
): FilterNode[] {
  return filters.flatMap((node) => {
    if (node.id === id) return change(node);
    return isFilterGroup(node) ? [{ ...node, rules: changeFilters(node.rules, id, change) }] : [node];
  });
}

export function copyFilter(node: FilterNode, newId: () => string): FilterNode {
  return isFilterGroup(node)
    ? { ...node, id: newId(), rules: node.rules.map((rule) => copyFilter(rule, newId)) }
    : { ...node, id: newId() };
}

// only the conditions wanted, without the groups that lose all of theirs
export function keepConditions(filters: FilterNode[], wanted: (rule: FilterRule) => boolean): FilterNode[] {
  return filters.flatMap((node): FilterNode[] => {
    if (!isFilterGroup(node)) return wanted(node) ? [node] : [];
    const rules = keepConditions(node.rules, wanted);
    return rules.length || !node.rules.length ? [{ ...node, rules }] : [];
  });
}

export function conditionsOf(filters: FilterNode[]): FilterRule[] {
  return filters.flatMap((node) => (isFilterGroup(node) ? conditionsOf(node.rules) : [node]));
}
