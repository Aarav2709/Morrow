// the rows of a csv put into a database, a new one or one that is already there, each column going where it
// was mapped: the rows' names, a property the database has, a new property of a chosen type, or nowhere
import {
  CHECKED,
  inferType,
  newOption,
  parseCellValue,
  RESERVED_COLUMNS,
  tableViews,
  UNCHECKED,
} from './database';
import { hasOptions, PROP_TYPES } from './model';
import type { DatabaseDef, PageId, PageMeta, PropDef, PropType, PropValue } from './model';
import { newStatusOption } from './status';

// where one column of a csv goes
export type CsvTarget =
  | { kind: 'title' }
  | { kind: 'skip' }
  | { kind: 'prop'; id: string }
  | { kind: 'new'; name: string; type: PropType };

export interface CsvRows {
  database: DatabaseDef;
  // lines that become new rows
  rows: Array<{ title: string; values: Record<string, PropValue> }>;
  // rows already in the database that a line of the csv names, with the values that line gives them
  updates: Array<{ id: PageId; values: Record<string, PropValue> }>;
}

// the types a column of text can become. the others are worked out by morrow, hold files or keep more than
// a cell can say. a type joins here once it is one a property can have
const FROM_TEXT: readonly PropType[] = [
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'place',
  'relation',
];
export const CSV_TYPES: readonly PropType[] = PROP_TYPES.filter((type) => FROM_TEXT.includes(type));

// a property a column can fill: one whose value a cell of text can say. the others are worked out, hold
// files, or keep a value morrow gives them, which a cell read as it is would break
export function csvFillable(prop: PropDef): boolean {
  return FROM_TEXT.includes(prop.type);
}

// the lines of a csv as the names of its columns and its rows. without a line of names there is an empty name for
// each column the longest line has
export function splitCsv(lines: string[][], headed: boolean): { header: string[]; rows: string[][] } {
  if (headed) return { header: lines[0] ?? [], rows: lines.slice(1) };
  const columns = lines.reduce((most, line) => Math.max(most, line.length), 0);
  return { header: Array.from({ length: columns }, () => ''), rows: lines };
}

export function columnName(header: string[], column: number): string {
  return header[column]?.trim() || `Column ${column + 1}`;
}

function columnValues(rows: string[][], column: number): string[] {
  return rows.map((row) => row[column] ?? '');
}

// what a column is mapped to before anyone picks: a property of the same name in any case, else a new one
// of the type its values look like. an empty column adds nothing to a database that is already there, but a
// new database keeps it as the column it was
function suggestColumn(
  database: DatabaseDef | null,
  header: string[],
  rows: string[][],
  column: number,
): CsvTarget {
  const name = columnName(header, column);
  const existing = database?.properties.find((prop) => prop.name.toLowerCase() === name.toLowerCase());
  // a formula works its value out, so a column of the same name has nowhere to go
  if (existing) return csvFillable(existing) ? { kind: 'prop', id: existing.id } : { kind: 'skip' };
  const values = columnValues(rows, column);
  if (database && values.every((value) => !value.trim())) return { kind: 'skip' };
  return { kind: 'new', name, type: inferType(values) };
}

// the column called Name or Title, or else the first, names the rows, and the others go where suggestColumn
// says. database is null for a csv that becomes a database of its own
export function suggestMapping(
  database: DatabaseDef | null,
  header: string[],
  rows: string[][],
): CsvTarget[] {
  const named = header.findIndex((name) => /^(name|title)$/i.test(name.trim()));
  const titleColumn = named >= 0 ? named : 0;
  return header.map((_name, column) =>
    column === titleColumn ? { kind: 'title' } : suggestColumn(database, header, rows, column),
  );
}

// one column mapped somewhere else. only one column names the rows and only one fills each property, so the
// column that did before goes where it would have been suggested if it wasn't naming the rows, or nowhere
export function pickTarget(
  mapping: CsvTarget[],
  column: number,
  target: CsvTarget,
  database: DatabaseDef | null,
  header: string[],
  rows: string[][],
): CsvTarget[] {
  const next = [...mapping];
  next[column] = target;
  next.forEach((current, index) => {
    if (index === column) return;
    if (target.kind === 'title' && current.kind === 'title') {
      const fallback = suggestColumn(database, header, rows, index);
      const taken = fallback.kind === 'prop' && next.some((item) => sameProp(item, fallback.id));
      next[index] = taken ? { kind: 'skip' } : fallback;
    } else if (target.kind === 'prop' && sameProp(current, target.id)) next[index] = { kind: 'skip' };
  });
  return next;
}

function sameProp(target: CsvTarget, id: string): boolean {
  return target.kind === 'prop' && target.id === id;
}

// whether a cell reads as a value of a type, so the cells that would be left empty can be counted first
export function cellFits(type: PropType, raw: string): boolean {
  const value = raw.trim();
  if (!value) return true;
  switch (type) {
    case 'number':
    case 'date':
      return parseCellValue({ id: 'cell', name: 'cell', type, options: [] }, value) !== null;
    case 'checkbox':
      return CHECKED.test(value) || UNCHECKED.test(value);
    default:
      return true;
  }
}

// for each column, how many of its cells say something its target can't keep, such as words in a number
// column, which would be left empty
export function unreadableCells(
  database: DatabaseDef | null,
  rows: string[][],
  mapping: CsvTarget[],
): number[] {
  return mapping.map((target, column) => {
    const type =
      target.kind === 'new'
        ? target.type
        : target.kind === 'prop'
          ? database?.properties.find((prop) => prop.id === target.id)?.type
          : undefined;
    if (!type) return 0;
    return rows.reduce((count, row) => count + (cellFits(type, row[column] ?? '') ? 0 : 1), 0);
  });
}

// the rows already in the database each line of the csv names, in any case. two lines with the same name
// take two rows of that name, in order, and a line with no name or no row left is added as a new one
export function matchRows(existing: PageMeta[], titles: string[]): Array<PageId | null> {
  const byName = new Map<string, PageId[]>();
  for (const row of existing) {
    const key = row.title.trim().toLowerCase();
    if (!key) continue;
    byName.set(key, [...(byName.get(key) ?? []), row.id]);
  }
  return titles.map((title) => byName.get(title.trim().toLowerCase())?.shift() ?? null);
}

export function titleColumnOf(mapping: CsvTarget[]): number {
  return mapping.findIndex((target) => target.kind === 'title');
}

// the rows of a csv put into a database as mapped. a new property gets a name no other property and no key
// morrow keeps for itself has, and a select gets the options its cells name. existing is the database's
// rows when a line with the name of one of them should fill that row instead of adding another
export function applyCsvMapping(
  database: DatabaseDef,
  header: string[],
  rows: string[][],
  mapping: CsvTarget[],
  newId: () => string,
  existing: PageMeta[] = [],
): CsvRows {
  const properties = database.properties.map((prop) => ({ ...prop, options: [...prop.options] }));
  const used = new Set(properties.map((prop) => prop.name.toLowerCase()));
  const columns: Array<PropDef | null> = header.map((_name, column) => {
    const target = mapping[column];
    if (target?.kind === 'prop') {
      const prop = properties.find((candidate) => candidate.id === target.id);
      return prop && csvFillable(prop) ? prop : null;
    }
    if (target?.kind !== 'new') return null;
    const base = target.name.trim() || columnName(header, column);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()) || RESERVED_COLUMNS.has(name); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    const prop: PropDef = { id: newId(), name, type: target.type, options: [] };
    properties.push(prop);
    return prop;
  });
  // options a select, multi-select or status property doesn't have yet, in the order the cells first name
  // them, a status's in the stage its name sounds like
  columns.forEach((prop, column) => {
    if (!prop || !hasOptions(prop.type)) return;
    for (const row of rows) {
      const raw = row[column] ?? '';
      for (const part of prop.type === 'multiSelect' ? raw.split(',') : [raw]) {
        const name = part.trim();
        if (name && !prop.options.some((option) => option.name.toLowerCase() === name.toLowerCase()))
          prop.options.push(
            prop.type === 'status'
              ? newStatusOption(name, prop.options.length, newId)
              : newOption(name, prop.options.length, newId),
          );
      }
    }
  });
  const titleColumn = titleColumnOf(mapping);
  const titles = rows.map((row) => (titleColumn >= 0 ? (row[titleColumn] ?? '').trim() : ''));
  const matches = existing.length ? matchRows(existing, titles) : titles.map(() => null);
  const current = new Map(existing.map((row) => [row.id, row.properties]));
  const result: CsvRows = { database: { ...database, properties }, rows: [], updates: [] };
  rows.forEach((row, index) => {
    const values: Record<string, PropValue> = {};
    columns.forEach((prop, column) => {
      // two columns of one property: the first that says something fills it
      if (!prop || values[prop.id] !== undefined) return;
      const value = parseCellValue(prop, row[column] ?? '');
      if (value !== null && !(Array.isArray(value) && value.length === 0)) values[prop.id] = value;
    });
    const match = matches[index];
    if (match) result.updates.push({ id: match, values: changedValues(values, current.get(match) ?? {}) });
    else result.rows.push({ title: titles[index]!, values });
  });
  return result;
}

// the values a line gives a row that differ from what the row has, so a row the csv says nothing new about
// keeps its file as it is. an unchecked box is the same as one never checked
function changedValues(
  values: Record<string, PropValue>,
  had: Record<string, PropValue>,
): Record<string, PropValue> {
  const changed: Record<string, PropValue> = {};
  for (const [key, value] of Object.entries(values)) {
    const before = had[key] ?? (value === false ? false : undefined);
    if (JSON.stringify(before) !== JSON.stringify(value)) changed[key] = value;
  }
  return changed;
}

// the rows of a table, such as a csv, put into a database that is already there, mapped the way
// suggestMapping would unless a mapping is given
export function tableIntoDatabase(
  database: DatabaseDef,
  header: string[],
  rows: string[][],
  newId: () => string,
  mapping: CsvTarget[] = suggestMapping(database, header, rows),
): CsvRows {
  return applyCsvMapping(database, header, rows, mapping, newId);
}

// a csv as a database of its own, with the views databaseFromTable would give it
export function databaseFromCsv(
  header: string[],
  rows: string[][],
  mapping: CsvTarget[],
  newId: () => string,
): CsvRows {
  const made = applyCsvMapping({ properties: [], views: [] }, header, rows, mapping, newId);
  return { ...made, database: { ...made.database, views: tableViews(made.database, newId) } };
}
