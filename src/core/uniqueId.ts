// numbers a database gives its rows by itself, such as TASK-12. the next one to give out is kept with the
// property in the database's file, so a number is never given twice, not even after its row is deleted
import { isSourceOf } from './model';
import type { DatabaseDef, PageId, PageMeta, PropDef, PropValue } from './model';
import { childrenOf } from './tree';
import { findKey } from './vault/frontmatter';

export const MAX_UNIQUE_ID = 1_000_000_000;
export const MAX_PREFIX_LENGTH = 20;

type Pages = Readonly<Record<PageId, PageMeta>>;

// a prefix is one word, such as TASK or BUG, the dash before the number is added when it shows
export function cleanPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\s\p{Cc}]+/gu, '')
    .replace(/^-+/, '')
    .slice(0, MAX_PREFIX_LENGTH)
    .replace(/-+$/, '');
}

export function formatUniqueId(prop: Pick<PropDef, 'prefix'>, number: number): string {
  return prop.prefix ? `${prop.prefix}-${number}` : String(number);
}

// the number in TASK-12, 12 or "12", whatever its prefix, so a file still reads after the prefix changes
export function parseUniqueId(raw: unknown): number | null {
  const number =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(/(\d+)$/.exec(raw.trim())?.[1] ?? NaN)
        : NaN;
  return Number.isInteger(number) && number >= 1 && number <= MAX_UNIQUE_ID ? number : null;
}

export function uniqueIdProps(database: DatabaseDef | null | undefined): PropDef[] {
  return database?.properties.filter((prop) => prop.type === 'uniqueId') ?? [];
}

function databaseOf(pages: Pages, page: PageMeta | undefined): PageMeta | null {
  const parent = page?.parentId ? pages[page.parentId] : undefined;
  return parent?.kind === 'database' && parent.database && !isSourceOf(parent.database, page!.id)
    ? parent
    : null;
}

// the numbers each row of the database holds now, the trashed ones too as they may come back. a row about
// to get a new number does not count, so a copy or a row moved in with a high number leaves no gap
function held(
  pages: Pages,
  databaseId: PageId,
  prop: PropDef,
  except: ReadonlySet<PageId>,
  renumbered: (id: PageId) => boolean = () => false,
) {
  const taken = new Set<number>();
  let highest = 0;
  for (const row of childrenOf(pages, databaseId, true)) {
    const number = parseUniqueId(row.properties[prop.id]);
    if (number === null || (except.has(row.id) && renumbered(row.id))) continue;
    highest = Math.max(highest, number);
    if (!except.has(row.id)) taken.add(number);
  }
  return { taken, highest };
}

// the number the database's next row gets
export function nextUniqueId(pages: Pages, databaseId: PageId, prop: PropDef): number {
  return Math.max(prop.nextNumber ?? 1, held(pages, databaseId, prop, new Set()).highest + 1);
}

// gives rows of databases the numbers they need. a fresh row gets a new number whatever it holds, such as
// a copy or a row moved in from elsewhere, any other keeps its own unless another row has it already. the
// next number is past the property's own count and past every number a row holds, so one written in a file
// by hand or by another computer is not given again. returns the rows and databases that changed
export function assignUniqueIds(pages: Pages, ids: PageId[], fresh: (id: PageId) => boolean): PageMeta[] {
  const updated = new Map<PageId, PageMeta>();
  const get = (id: PageId): PageMeta | undefined => updated.get(id) ?? pages[id];
  const rows = [...new Set(ids)]
    .map((id) => pages[id])
    .filter((row): row is PageMeta => !!row && uniqueIdProps(databaseOf(pages, row)?.database).length > 0)
    .sort((a, b) => a.createdAt - b.createdAt || a.order - b.order || a.id.localeCompare(b.id));
  if (rows.length === 0) return [];
  const asked = new Set(rows.map((row) => row.id));
  const counters = new Map<string, { taken: Set<number>; next: number }>();
  for (const original of rows) {
    const parent = databaseOf(pages, original)!;
    let row = get(original.id)!;
    for (const prop of uniqueIdProps(parent.database)) {
      const key = `${parent.id}\n${prop.id}`;
      let counter = counters.get(key);
      if (!counter) {
        const { taken, highest } = held(pages, parent.id, prop, asked, fresh);
        counter = { taken, next: Math.max(prop.nextNumber ?? 1, highest + 1) };
        counters.set(key, counter);
      }
      const own = parseUniqueId(row.properties[prop.id]);
      if (!fresh(row.id) && own !== null && !counter.taken.has(own)) {
        counter.taken.add(own);
        continue;
      }
      const number = counter.next;
      counter.next += 1;
      counter.taken.add(number);
      row = { ...row, properties: { ...row.properties, [prop.id]: number } };
      updated.set(row.id, row);
      const database = get(parent.id)!;
      updated.set(parent.id, {
        ...database,
        database: {
          ...database.database!,
          properties: database.database!.properties.map((item) =>
            item.id === prop.id ? { ...item, nextNumber: counter.next } : item,
          ),
        },
      });
    }
  }
  return [...updated.values()];
}

// what a database's new definition does to the numbers. a count never goes down, so undoing a change to the
// property can't give a number out again. a property that has just become a unique id keeps the numbers its
// rows hold already, like 12 or TASK-12 in a column turned from text, taking that prefix when it has none,
// so turning a unique id into text and back changes nothing. other rows are numbered after them, in the
// order they were made
export function settleUniqueIds(
  pages: Pages,
  databaseId: PageId,
  before: DatabaseDef | null,
  after: DatabaseDef,
): { database: DatabaseDef; rows: PageMeta[] } {
  if (uniqueIdProps(after).length === 0) return { database: after, rows: [] };
  let rows: PageMeta[] | null = null;
  const changed = new Map<PageId, PageMeta>();
  const database: DatabaseDef = {
    ...after,
    properties: after.properties.map((prop) => {
      if (prop.type !== 'uniqueId') return prop;
      const old = before?.properties.find((item) => item.id === prop.id);
      if (old?.type === 'uniqueId') {
        const nextNumber = Math.max(prop.nextNumber ?? 1, old.nextNumber ?? 1);
        return nextNumber > 1 ? { ...prop, nextNumber } : prop;
      }
      // a value that is not a number this property could have given, even in a row in the trash, is let go
      const prefixes = new Set<string>();
      rows ??= childrenOf(pages, databaseId, true);
      for (const row of rows) {
        const value = row.properties[prop.id] ?? written(row, prop.name);
        if (value === undefined) continue;
        const carried = carriedId(value);
        if (carried?.prefix) prefixes.add(carried.prefix);
        if (carried && carried.number === row.properties[prop.id]) continue;
        if (!carried && row.properties[prop.id] === undefined) continue;
        const current = changed.get(row.id) ?? row;
        const properties = { ...current.properties };
        if (carried) properties[prop.id] = carried.number;
        else delete properties[prop.id];
        changed.set(row.id, { ...current, properties });
      }
      const prefix = prefixes.size === 1 ? cleanPrefix([...prefixes][0]) : '';
      return !prop.prefix && prefix ? { ...prop, prefix } : prop;
    }),
  };
  if (
    !database.properties.some(
      (prop) =>
        prop.type === 'uniqueId' &&
        !before?.properties.some((item) => item.id === prop.id && item.type === 'uniqueId'),
    )
  )
    return { database, rows: [] };
  const staged: Record<PageId, PageMeta> = {
    ...pages,
    ...Object.fromEntries(changed),
    [databaseId]: { ...pages[databaseId]!, database },
  };
  for (const page of assignUniqueIds(
    staged,
    childrenOf(staged, databaseId).map((row) => row.id),
    () => false,
  ))
    changed.set(page.id, page);
  const settled = changed.get(databaseId)?.database ?? database;
  changed.delete(databaseId);
  return { database: settled, rows: [...changed.values()] };
}

// a value under the property's name in a row's other frontmatter, such as ID: TASK-3 in a note that joined
// the database, which the property takes over when it is added
function written(row: PageMeta, name: string): PropValue | undefined {
  const key = findKey(row.extra, name);
  const value = key === undefined ? undefined : row.extra[key];
  return typeof value === 'string' || typeof value === 'number' ? value : undefined;
}

// the number a value of another type stands for, with the prefix before it: 12, "12" or TASK-12, but not a
// date or a sentence
function carriedId(value: PropValue): { number: number; prefix: string } | null {
  if (typeof value === 'number') {
    const number = parseUniqueId(value);
    return number === null ? null : { number, prefix: '' };
  }
  if (typeof value !== 'string') return null;
  const match = /^(?:(\S*[^\s\d-])-)?(\d+)$/.exec(value.trim());
  const number = match ? parseUniqueId(match[2]) : null;
  return number === null ? null : { number, prefix: match?.[1] ?? '' };
}

// a page's values with every unique id kept as it was, as only morrow gives them out. undoing a change to a
// row puts its other values back and leaves its number alone
export function keepUniqueIds(
  page: PageMeta,
  database: DatabaseDef | null | undefined,
  properties: Record<string, PropValue>,
): Record<string, PropValue> {
  const props = uniqueIdProps(database);
  if (props.length === 0) return properties;
  const kept = { ...properties };
  for (const prop of props) {
    const own = page.properties[prop.id];
    if (own === undefined) delete kept[prop.id];
    else kept[prop.id] = own;
  }
  return kept;
}
