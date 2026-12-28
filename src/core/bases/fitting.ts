// what a new page needs to show up in a view: the folder, tags and values its filters ask for. what only leaves
// pages out asks for nothing
import { conditionOf } from './conditions';
import type { Condition } from './conditions';
import { readPropertyId } from './definition';
import type { PropertyId } from './definition';
import { BaseError, parseExpression } from './expression';
import type { Expr } from './expression';
import { isRecord } from '../doc';

export interface Fitting {
  // where in the vault it goes, null when that doesn't matter
  folder: string | null;
  tags: string[];
  // its properties by name, the way frontmatter holds them
  values: Record<string, unknown>;
  // the view is about files such as pictures, where a page has no place
  files: boolean;
}

interface Circumstances {
  // the page the base is on, as a link would name it
  self: string | null;
  // whether a property is one with several values
  isList: (property: PropertyId) => boolean;
  now: number;
}

const add = (fit: Fitting, more: Fitting): void => {
  fit.folder ??= more.folder;
  fit.files ||= more.files;
  fit.tags = [...new Set([...fit.tags, ...more.tags])];
  for (const [name, value] of Object.entries(more.values)) {
    const before = fit.values[name];
    // several words asked of one list are all in it
    fit.values[name] =
      Array.isArray(before) && Array.isArray(value) ? [...new Set([...before, ...value])] : (before ?? value);
  }
};

const nothing = (): Fitting => ({ folder: null, tags: [], values: {}, files: false });
const asksNothing = ({ folder, tags, values, files }: Fitting) =>
  folder === null && !tags.length && !Object.keys(values).length && !files;

// this, this.file and this.file.asLink() as a link to the page they mean
function withSelf(node: Expr, self: string | null): Expr {
  if (self === null) return node;
  const inside = (item: Expr) => withSelf(item, self);
  const link: Expr = {
    type: 'call',
    callee: { type: 'name', name: 'link' },
    args: [{ type: 'literal', value: self }],
  };
  const isSelf = (item: Expr): boolean =>
    (item.type === 'name' && item.name === 'this') ||
    (item.type === 'member' &&
      item.name === 'file' &&
      item.object.type === 'name' &&
      item.object.name === 'this') ||
    (item.type === 'call' &&
      item.callee.type === 'member' &&
      item.callee.name === 'asLink' &&
      isSelf(item.callee.object));
  if (isSelf(node)) return link;
  if (node.type === 'call') return { ...node, args: node.args.map(inside) };
  if (node.type === 'unary') return { ...node, value: inside(node.value) };
  if (node.type === 'binary') return { ...node, left: inside(node.left), right: inside(node.right) };
  return node;
}

const pad = (n: number) => String(n).padStart(2, '0');

function valueOf(value: string, form: Condition['form'], now: number): unknown {
  if (form === 'number') return Number(value);
  if (form === 'text' || /^\d{4}/.test(value)) return value;
  // today() and now(), a moment further away is not for a new page to be at
  if (value !== 'today()' && value !== 'now()') return undefined;
  const date = new Date(now);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return value === 'today()' ? day : `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromCondition(
  { property, operator, values, form }: Condition,
  { isList, now }: Circumstances,
): Fitting {
  const fit = nothing();
  const [first = ''] = values;
  if (operator === 'inFolder') fit.folder = first;
  else if (operator === 'hasTag') fit.tags = [first];
  else if (operator === 'hasProperty') fit.values[first] = '';
  if (property === 'file.file') return fit;
  const { source, name } = readPropertyId(property);
  const holds =
    operator === 'checked'
      ? true
      : operator === 'is'
        ? valueOf(first, form, now)
        : operator === 'containsAll'
          ? values
          : operator === 'contains' || operator === 'containsAny'
            ? isList(property)
              ? [first]
              : first
            : undefined;
  if (holds === undefined || holds === '') return fit;
  if (source === 'file') {
    if (name === 'folder' && operator === 'is') fit.folder = first;
    if (name === 'ext' && operator === 'is') fit.files = first.replace(/^\./, '').toLowerCase() !== 'md';
    if (name === 'tags' && Array.isArray(holds)) fit.tags = holds as string[];
  } else if (source === 'note') {
    if (/^tags?$/i.test(name)) fit.tags = [holds].flat().map(String);
    else fit.values[name] = holds;
  }
  return fit;
}

function fromExpression(node: Expr, about: Circumstances): Fitting {
  if (node.type === 'binary' && node.op === '&&') {
    const fit = fromExpression(node.left, about);
    add(fit, fromExpression(node.right, about));
    return fit;
  }
  if (node.type === 'binary' && node.op === '||') {
    const fit = fromExpression(node.left, about);
    return asksNothing(fit) ? fromExpression(node.right, about) : fit;
  }
  const condition = conditionOf(node);
  return condition ? fromCondition(condition, about) : nothing();
}

export function fitting(filter: unknown, about: Circumstances): Fitting {
  if (filter === null || filter === undefined || filter === '') return nothing();
  if (Array.isArray(filter)) return fitting({ and: filter }, about);
  if (isRecord(filter)) {
    const fit = nothing();
    for (const [join, list] of Object.entries(filter)) {
      if (join === 'not') continue;
      const parts = [list].flat().map((item) => fitting(item, about));
      if (join === 'or') add(fit, parts.find((part) => !asksNothing(part)) ?? nothing());
      else parts.forEach((part) => add(fit, part));
    }
    return fit;
  }
  try {
    return fromExpression(withSelf(parseExpression(String(filter)), about.self), about);
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return nothing();
  }
}
