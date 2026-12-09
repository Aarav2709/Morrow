import { rowsOf } from './database';
import { displayTitle } from './model';
import type { PageId, PageMeta, PropDef, PropValue, WorkspaceState } from './model';

// a two-way relation: a relation property to another database's rows with a property there that points back,
// each kept with the other's id in backProp. a row linked on one side shows up on the other by itself

const titlesOf = (value: PropValue | undefined): string[] =>
  Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// the two-way relation properties of a row's database, each with the property on the other side
function twoWayProps(
  state: WorkspaceState,
  row: PageMeta,
): Array<{ prop: PropDef; target: PageId; back: PropDef }> {
  const database = row.parentId ? state.pages[row.parentId]?.database : undefined;
  if (!database) return [];
  return database.properties.flatMap((prop) => {
    if (prop.type !== 'relation' || !prop.relation || !prop.backProp) return [];
    const back = state.pages[prop.relation]?.database?.properties.find(
      (candidate) => candidate.id === prop.backProp && candidate.type === 'relation',
    );
    return back ? [{ prop, target: prop.relation, back }] : [];
  });
}

// what the other side of a row's two-way relations has to change to after the row's links changed: rows newly
// linked get the row's name added, rows unlinked have it taken off
export function backRelationUpdates(
  prior: WorkspaceState,
  next: WorkspaceState,
  rowIds: Iterable<PageId>,
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const changes = new Map<PageId, Record<string, PropValue>>();
  for (const id of rowIds) {
    const row = next.pages[id];
    if (!row || row.trashedAt !== null) continue;
    const name = displayTitle(row);
    for (const { prop, target, back } of twoWayProps(next, row)) {
      const before = titlesOf(prior.pages[id]?.properties[prop.id]);
      const after = titlesOf(row.properties[prop.id]);
      const added = after.filter((title) => !before.some((other) => same(other, title)));
      const removed = before.filter((title) => !after.some((other) => same(other, title)));
      if (!added.length && !removed.length) continue;
      for (const other of rowsOf(next, target)) {
        if (other.id === id && target === row.parentId && back.id === prop.id) continue;
        const title = displayTitle(other);
        const adds = added.some((wanted) => same(wanted, title));
        const takes = removed.some((wanted) => same(wanted, title));
        if (!adds && !takes) continue;
        const pending = changes.get(other.id) ?? {};
        const current = titlesOf(pending[back.id] ?? other.properties[back.id]);
        const has = current.some((item) => same(item, name));
        const updated = adds
          ? has
            ? current
            : [...current, name]
          : current.filter((item) => !same(item, name));
        if (updated.length === current.length && adds === has) continue;
        changes.set(other.id, { ...pending, [back.id]: updated.length ? updated : null });
      }
    }
  }
  return [...changes].map(([id, values]) => ({ id, values }));
}

// when a relation is first made two-way, the rows on the other side are given the links they should already
// have, keeping the ones they had
export function fillBackRelation(
  state: WorkspaceState,
  sourceId: PageId,
  prop: PropDef,
  target: PageId,
  backId: string,
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const sources = rowsOf(state, sourceId);
  return rowsOf(state, target).flatMap((other) => {
    const title = displayTitle(other);
    const pointing = sources
      .filter((row) => titlesOf(row.properties[prop.id]).some((item) => same(item, title)))
      .map(displayTitle);
    if (!pointing.length) return [];
    const current = titlesOf(other.properties[backId]);
    const merged = [...current, ...pointing.filter((name) => !current.some((item) => same(item, name)))];
    return merged.length === current.length ? [] : [{ id: other.id, values: { [backId]: merged } }];
  });
}
