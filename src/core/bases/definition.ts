// the yaml of a base: its filters, formulas and views, as obsidian writes them in a .base file or a ```base block
import { parse as parseYaml } from 'yaml';
import { isRecord } from '../doc';
import { BaseError } from './expression';

// note.author, file.name or formula.price. a name alone is a property of the note
export type PropertyId = string;
export type PropertySource = 'note' | 'file' | 'formula';

export function readPropertyId(id: PropertyId): { source: PropertySource; name: string } {
  const match = /^(note|file|formula)\.(.+)$/s.exec(id);
  return match ? { source: match[1] as PropertySource, name: match[2]! } : { source: 'note', name: id };
}

export function propertyId(written: string): PropertyId {
  const { source, name } = readPropertyId(written);
  return `${source}.${name}`;
}

// the shortest way to write it, which is how obsidian does
export function writtenId(id: PropertyId): string {
  const { source, name } = readPropertyId(id);
  return source === 'note' && !/^(note|file|formula)\./.test(name) ? name : id;
}

export type Direction = 'ASC' | 'DESC';
export interface BaseSort {
  property: PropertyId;
  direction: Direction;
}

export const VIEW_TYPES = ['table', 'cards', 'list', 'kanban'] as const;
export type BaseViewType = (typeof VIEW_TYPES)[number];

export type RowHeight = 'short' | 'medium' | 'tall' | 'extra';

export interface ViewDefinition {
  // what it is drawn as, and what the file asks for when that is a view morrow doesn't have, such as a map
  type: BaseViewType;
  asked: string;
  name: string;
  filters: unknown;
  // null when the view doesn't say which properties it shows
  order: PropertyId[] | null;
  sort: BaseSort[];
  groupBy: BaseSort | null;
  // the groups that show, in this order, null when all of them do
  groupOrder: unknown[] | null;
  limit: number | null;
  // which total is under each column, by its name
  summaries: Record<PropertyId, string>;
  widths: Record<PropertyId, number>;
  rowHeight: RowHeight;
  cardSize: number;
  columnWidth: number;
  image: PropertyId | null;
  imageFit: 'cover' | 'contain';
  // how high a picture is for its width
  imageRatio: number;
  markers: 'bullet' | 'number' | 'none';
  // the properties of a list's row each on a line of their own under it
  nested: boolean;
  separator: string;
}

export interface BaseDefinition {
  filters: unknown;
  formulas: Record<string, string>;
  names: Record<PropertyId, string>;
  summaries: Record<string, string>;
  views: ViewDefinition[];
}

export const CARD_WIDTH = { min: 80, max: 600, start: 200 };
export const COLUMN_WIDTH = { min: 140, max: 600, start: 260 };
export const IMAGE_RATIO = { min: 0.2, max: 2.5, start: 1 };

const within = (value: unknown, { min, max, start }: { min: number; max: number; start: number }) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : start;

function record(raw: unknown): Record<string, unknown> {
  return isRecord(raw) ? raw : {};
}

function sortOf(raw: unknown): BaseSort | null {
  const property = typeof raw === 'string' ? raw : record(raw).property;
  if (typeof property !== 'string' || !property) return null;
  const direction = String(record(raw).direction ?? '').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
  return { property: propertyId(property), direction };
}

function readView(raw: unknown, index: number): ViewDefinition {
  const view = record(raw);
  const asked = typeof view.type === 'string' && view.type ? view.type : 'table';
  const known = (VIEW_TYPES as readonly string[]).includes(asked);
  const byId = <T>(value: unknown, read: (item: unknown) => T | null): Record<PropertyId, T> => {
    const out: Record<PropertyId, T> = {};
    for (const [key, item] of Object.entries(record(value))) {
      const found = read(item);
      if (found !== null) out[propertyId(key)] = found;
    }
    return out;
  };
  return {
    // a view of a plugin with a picture on each of its rows is closer to cards than to a table
    type: known ? (asked as BaseViewType) : typeof view.image === 'string' && view.image ? 'cards' : 'table',
    asked,
    name:
      typeof view.name === 'string' || typeof view.name === 'number'
        ? String(view.name)
        : `View ${index + 1}`,
    filters: view.filters ?? null,
    order: Array.isArray(view.order)
      ? [
          ...new Set(
            view.order.filter((key): key is string => typeof key === 'string' && !!key).map(propertyId),
          ),
        ]
      : null,
    sort: Array.isArray(view.sort) ? view.sort.flatMap((entry) => sortOf(entry) ?? []) : [],
    groupBy: sortOf(view.groupBy),
    groupOrder: Array.isArray(view.groupOrder) ? view.groupOrder : null,
    limit: typeof view.limit === 'number' && view.limit > 0 ? Math.floor(view.limit) : null,
    summaries: byId(view.summaries, (item) => (typeof item === 'string' && item ? item : null)),
    widths: byId(view.columnSize, (item) => (typeof item === 'number' && item > 0 ? item : null)),
    rowHeight: /^extra/i.test(String(view.rowHeight))
      ? 'extra'
      : view.rowHeight === 'medium' || view.rowHeight === 'tall'
        ? view.rowHeight
        : 'short',
    cardSize: within(view.cardSize, CARD_WIDTH),
    columnWidth: within(view.columnWidth, COLUMN_WIDTH),
    image: typeof view.image === 'string' && view.image ? propertyId(view.image) : null,
    imageFit: view.imageFit === 'contain' ? 'contain' : 'cover',
    imageRatio: within(view.imageAspectRatio, IMAGE_RATIO),
    markers: view.markers === 'number' || view.markers === 'none' ? view.markers : 'bullet',
    nested: view.nestedProperties === true || view.indentProperties === true,
    separator: typeof view.separator === 'string' ? view.separator : ', ',
  };
}

// the first line of what the reader of yaml says is what is wrong and where, the ones after it quote the text
export function yamlMistake(error: unknown): BaseError {
  const [message = ''] = error instanceof Error ? error.message.split('\n') : [];
  return new BaseError('yaml', { name: message.replace(/:$/, '') });
}

export function readDefinition(source: string): BaseDefinition {
  let raw: unknown;
  try {
    raw = parseYaml(source, { uniqueKeys: false });
  } catch (error) {
    throw yamlMistake(error);
  }
  const top = record(raw);
  const texts = (value: unknown): Record<string, string> =>
    Object.fromEntries(
      Object.entries(record(value)).flatMap(([name, text]) =>
        // a formula that is only a number or true is one too
        text !== null && typeof text !== 'object' ? [[name, String(text)]] : [],
      ),
    );
  const names: Record<PropertyId, string> = {};
  for (const [id, config] of Object.entries(record(top.properties))) {
    const label = record(config).displayName;
    if (typeof label === 'string' && label.trim()) names[propertyId(id)] = label;
  }
  const views = Array.isArray(top.views) && top.views.length ? top.views : [{ type: 'table', name: 'Table' }];
  return {
    filters: top.filters ?? null,
    formulas: texts(top.formulas),
    names,
    summaries: texts(top.summaries),
    views: views.map(readView),
  };
}
