import { rowsOf } from './database';
import { displayTitle, UNTITLED } from './model';
import type { DatabaseDef, PageId, PageMeta, PropDef, PropValue, WorkspaceState } from './model';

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
// linked get the row's name added, rows unlinked have it taken off. a side that holds one page at most swaps the
// old page for the new one, and the page it let go of stops pointing at it, so the two sides stay the same
export function backRelationUpdates(
  prior: WorkspaceState,
  next: WorkspaceState,
  rowIds: Iterable<PageId>,
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const changes = new Map<PageId, Record<string, PropValue>>();
  const valueIn = (page: PageMeta, propId: string) =>
    titlesOf(changes.get(page.id)?.[propId] ?? page.properties[propId]);
  const put = (page: PageMeta, propId: string, value: string[]) =>
    changes.set(page.id, { ...changes.get(page.id), [propId]: value.length ? value : null });
  for (const id of rowIds) {
    const row = next.pages[id];
    if (!row || row.trashedAt !== null || !row.parentId) continue;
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
        const current = valueIn(other, back.id);
        const has = current.some((item) => same(item, name));
        if (!adds) {
          if (has)
            put(
              other,
              back.id,
              current.filter((item) => !same(item, name)),
            );
          continue;
        }
        if (back.limit === 1) {
          if (has && current.length === 1) continue;
          put(other, back.id, [name]);
          const displaced = current.filter((item) => !same(item, name));
          for (const left of rowsOf(next, row.parentId)) {
            if (left.id === id || !displaced.some((item) => same(item, displayTitle(left)))) continue;
            const links = valueIn(left, prop.id);
            if (links.some((item) => same(item, title)))
              put(
                left,
                prop.id,
                links.filter((item) => !same(item, title)),
              );
          }
          continue;
        }
        if (!has) put(other, back.id, [...current, name]);
      }
    }
  }
  return [...changes].map(([id, values]) => ({ id, values }));
}

// a relation that holds one page at most keeps the newest one when it is given more
export function limitRelation(prop: PropDef, value: PropValue): PropValue {
  if (prop.type !== 'relation' || prop.limit !== 1) return value;
  const titles = titlesOf(value);
  return titles.length > 1 ? [titles[titles.length - 1]!] : value;
}

// the relation made on the other side when a relation becomes two-way: in another database it is named for
// this one, in the same database for the property it answers, either way under a name not yet taken there
export function backPropDef(
  target: DatabaseDef,
  sourceId: PageId,
  prop: PropDef,
  base: string,
  id: string,
): PropDef {
  const taken = new Set(target.properties.map((item) => item.name.toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return { id, name, type: 'relation', options: [], relation: sourceId, backProp: prop.id };
}

// a renamed page keeps its links: relations that named it by its old title name it by its new one. a title
// another page still has is left alone, the links may well mean that page
export function renamedRelationUpdates(
  state: WorkspaceState,
  renames: Iterable<{ id: PageId; from: string }>,
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const changes = new Map<PageId, Record<string, PropValue>>();
  const live = Object.values(state.pages).filter((page) => page.trashedAt === null);
  const databases = live.filter((page) => page.kind === 'database' && page.database);
  for (const { id, from } of renames) {
    const page = state.pages[id];
    // a page that had no title was linked under the name it is shown by, such as one an automation linked as
    // soon as it was added
    const old = from.trim() || UNTITLED;
    if (!page || page.trashedAt !== null) continue;
    const name = displayTitle(page);
    if (name === old) continue;
    for (const database of databases)
      for (const prop of database.database!.properties) {
        if (prop.type !== 'relation') continue;
        if (prop.relation && prop.relation !== page.parentId) continue;
        const candidates = prop.relation ? rowsOf(state, prop.relation) : live;
        if (candidates.some((other) => other.id !== id && same(displayTitle(other), old))) continue;
        for (const row of rowsOf(state, database.id)) {
          const current = titlesOf(changes.get(row.id)?.[prop.id] ?? row.properties[prop.id]);
          if (!current.some((item) => same(item, old))) continue;
          const renamed = current.map((item) => (same(item, old) ? name : item));
          const unique = renamed.filter(
            (item, index) => renamed.findIndex((other) => same(other, item)) === index,
          );
          changes.set(row.id, { ...changes.get(row.id), [prop.id]: unique });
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

// relations name rows by title, so when a row is renamed every relation to its database that named it by the
// old title is given the new one. a title another row of the database also had is only changed in the rows
// the renamed row links to through a two-way relation, the ones whose link back can only mean it, and in the
// links an earlier rename of the row wrote, which a title is renamed through on every key typed
export interface RenamedLinks {
  // the title the links were given
  title: string;
  links: ReadonlyArray<{ id: PageId; prop: string }>;
}

export function relationRenameUpdates(
  prior: WorkspaceState,
  next: WorkspaceState,
  renamedIds: Iterable<PageId>,
  earlier: ReadonlyMap<PageId, RenamedLinks> = new Map(),
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const changes = new Map<PageId, Record<string, PropValue>>();
  // a row the renamed one links to through a two-way relation lists it back, so it is given the new name
  // even when it had lost the old one, such as when two rows without a name were linked and one was named
  const rename = (row: PageMeta, propId: string, oldName: string, newName: string, linkedBack = false) => {
    const pending = changes.get(row.id) ?? {};
    const current = titlesOf(pending[propId] ?? row.properties[propId]);
    if (!current.some((title) => same(title, oldName))) {
      if (linkedBack && !current.some((title) => same(title, newName)))
        changes.set(row.id, { ...pending, [propId]: [...current, newName] });
      return;
    }
    const renamed = current.map((title) => (same(title, oldName) ? newName : title));
    changes.set(row.id, { ...pending, [propId]: renamed });
  };
  for (const id of renamedIds) {
    const before = prior.pages[id];
    const after = next.pages[id];
    const databaseId = after?.parentId;
    // only rows are linked by relations, a page renamed anywhere else changes nothing
    if (!before || !after || !databaseId || before.parentId !== databaseId || after.trashedAt !== null)
      continue;
    if (!next.pages[databaseId]?.database) continue;
    const oldName = displayTitle(before);
    const newName = displayTitle(after);
    if (oldName === newName) continue;
    for (const { prop, target, back } of twoWayProps(next, after)) {
      const linked = titlesOf(after.properties[prop.id]);
      for (const other of rowsOf(next, target))
        if (other.id !== id && linked.some((title) => same(title, displayTitle(other))))
          rename(other, back.id, oldName, newName, true);
    }
    const known = earlier.get(id);
    if (known && same(known.title, oldName))
      for (const link of known.links) {
        const row = next.pages[link.id];
        if (row && row.trashedAt === null) rename(row, link.prop, oldName, newName);
      }
    if (rowsOf(prior, databaseId).some((other) => other.id !== id && same(displayTitle(other), oldName)))
      continue;
    for (const page of Object.values(next.pages)) {
      if (page.kind !== 'database' || !page.database || page.trashedAt !== null) continue;
      const props = page.database.properties.filter(
        (prop) => prop.type === 'relation' && prop.relation === databaseId,
      );
      if (!props.length) continue;
      for (const row of rowsOf(next, page.id))
        for (const prop of props) rename(row, prop.id, oldName, newName);
    }
  }
  return [...changes].map(([id, values]) => ({ id, values }));
}
