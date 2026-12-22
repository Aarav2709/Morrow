import { displayTitle } from './model';
import type { DatabaseDef, PageId, PageMeta, PropDef, PropValue } from './model';

// sub-items: rows nested under other rows of the same database. a row names its parent in the parent
// relation, by title as every relation does, and the two-way children relation lists the rows under it

// how deep rows are indented before deeper ones line up with the last level, so a long chain can't run off the
// table
export const MAX_SUB_ITEM_DEPTH = 10;

export interface TreeEntry {
  row: PageMeta;
  // 0 for a row with no parent among the rows
  depth: number;
  // how many of the rows sit right under this one
  childCount: number;
  parentId: PageId | null;
}

export const relationTitles = (value: PropValue | undefined): string[] =>
  Array.isArray(value)
    ? value.filter((item) => typeof item === 'string' && item.trim() !== '')
    : typeof value === 'string' && value.trim()
      ? [value]
      : [];

const titleKey = (title: string) => title.trim().toLowerCase();

// finds rows by the titles relations keep, the first of the rows with a title when two share it, as the
// two-way relations do
export function titleIndex(rows: readonly PageMeta[]): Map<string, PageMeta> {
  const index = new Map<string, PageMeta>();
  for (const row of rows) {
    const key = titleKey(displayTitle(row));
    if (!index.has(key)) index.set(key, row);
  }
  return index;
}

export function resolveRows(
  index: Map<string, PageMeta>,
  value: PropValue | undefined,
  self?: PageId,
): PageMeta[] {
  const found: PageMeta[] = [];
  for (const title of relationTitles(value)) {
    const row = index.get(titleKey(title));
    if (row && row.id !== self && !found.includes(row)) found.push(row);
  }
  return found;
}

// the row a row sits under: the first one its parent relation names that is a row of the database
export function parentOf(
  row: PageMeta,
  database: DatabaseDef,
  index: Map<string, PageMeta>,
): PageMeta | null {
  if (!database.subItems) return null;
  return resolveRows(index, row.properties[database.subItems.parent], row.id)[0] ?? null;
}

// the rows in the order a nested table shows them: each row right after its parent, the ones under a parent
// in the order they came in. a row whose parent is not among the rows, filtered out or in another group,
// shows at the top level, and rows that name each other as parents are broken off where the loop closes.
// allRows are every row of the database, which parents are found among
export function rowTree(
  rows: readonly PageMeta[],
  database: DatabaseDef,
  allRows: readonly PageMeta[] = rows,
): TreeEntry[] {
  if (!database.subItems) return rows.map((row) => ({ row, depth: 0, childCount: 0, parentId: null }));
  const index = titleIndex(allRows);
  const present = new Set(rows.map((row) => row.id));
  const children = new Map<PageId, PageMeta[]>();
  const roots: PageMeta[] = [];
  for (const row of rows) {
    const parent = parentOf(row, database, index);
    if (parent && present.has(parent.id)) {
      const list = children.get(parent.id) ?? [];
      list.push(row);
      children.set(parent.id, list);
    } else roots.push(row);
  }
  const out: TreeEntry[] = [];
  const placed = new Set<PageId>();
  const place = (row: PageMeta, depth: number, parentId: PageId | null) => {
    if (placed.has(row.id)) return;
    placed.add(row.id);
    const under = (children.get(row.id) ?? []).filter((child) => !placed.has(child.id));
    out.push({ row, depth, childCount: under.length, parentId });
    for (const child of under) place(child, depth + 1, row.id);
  };
  for (const row of roots) place(row, 0, null);
  // rows caught in a loop of parents have no way in from the top, so the first of each loop starts it
  for (const row of rows) if (!placed.has(row.id)) place(row, 0, null);
  return out;
}

// the entries left showing when the rows not in expanded are folded, hiding every row under them
export function foldTree(entries: readonly TreeEntry[], expanded: ReadonlySet<PageId>): TreeEntry[] {
  const out: TreeEntry[] = [];
  // the depth of the folded row whose rows are being skipped, while there is one
  let skipping: number | null = null;
  for (const entry of entries) {
    if (skipping !== null && entry.depth > skipping) continue;
    skipping = null;
    out.push(entry);
    if (entry.childCount > 0 && !expanded.has(entry.row.id)) skipping = entry.depth;
  }
  return out;
}

// the rows that sit under a row, at any depth
export function descendantsOf(rowId: PageId, entries: readonly TreeEntry[]): PageId[] {
  const at = entries.findIndex((entry) => entry.row.id === rowId);
  if (at < 0) return [];
  const depth = entries[at]!.depth;
  const out: PageId[] = [];
  for (const entry of entries.slice(at + 1)) {
    if (entry.depth <= depth) break;
    out.push(entry.row.id);
  }
  return out;
}

// the two relations of a database to its own rows that point at each other and go by these names, made when
// there are none yet. new ones are hidden from the database's views, which show the rows nested or linked
// rather than the names in a column
export function withRelationPair(
  database: DatabaseDef,
  databaseId: PageId,
  names: [string, string],
  newId: () => string,
): { database: DatabaseDef; ids: [string, string] } {
  const relations = database.properties.filter(
    (prop) => prop.type === 'relation' && prop.relation === databaseId,
  );
  const named = (prop: PropDef, name: string) => titleKey(prop.name) === titleKey(name);
  for (const first of relations) {
    const second = relations.find(
      (prop) => prop.id !== first.id && prop.id === first.backProp && prop.backProp === first.id,
    );
    if (second && named(first, names[0]) && named(second, names[1]))
      return { database, ids: [first.id, second.id] };
  }
  const taken = new Set(database.properties.map((prop) => titleKey(prop.name)));
  const unique = (base: string) => {
    let name = base;
    for (let n = 2; taken.has(titleKey(name)); n++) name = `${base} ${n}`;
    taken.add(titleKey(name));
    return name;
  };
  const ids: [string, string] = [newId(), newId()];
  const made: PropDef[] = [
    {
      id: ids[0],
      name: unique(names[0]),
      type: 'relation',
      options: [],
      relation: databaseId,
      backProp: ids[1],
    },
    {
      id: ids[1],
      name: unique(names[1]),
      type: 'relation',
      options: [],
      relation: databaseId,
      backProp: ids[0],
    },
  ];
  return {
    database: {
      ...database,
      properties: [...database.properties, ...made],
      views: database.views.map((view) => ({ ...view, hidden: [...view.hidden, ...ids] })),
    },
    ids,
  };
}
