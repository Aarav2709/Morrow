// the filters of a base as the parts a person picks: a property, how it is compared and what with. a statement that
// says more than that stays the text it is
import { isRecord } from '../doc';
import { readPropertyId } from './definition';
import type { PropertyId } from './definition';
import { BaseError, isPlainName, parseExpression } from './expression';
import type { Expr } from './expression';

export type Join = 'and' | 'or' | 'not';
export interface FilterGroup {
  join: Join;
  items: FilterItem[];
}
export type FilterItem = string | FilterGroup;

const JOINS: readonly string[] = ['and', 'or', 'not'] satisfies Join[];

// null for something that is no filter, which would be lost if it was written again
export function readFilters(raw: unknown): FilterGroup | null {
  if (raw === null || raw === undefined || raw === '') return { join: 'and', items: [] };
  if (Array.isArray(raw)) {
    const items = raw.map((item) =>
      isRecord(item) || Array.isArray(item) ? readFilters(item) : String(item),
    );
    return items.includes(null) ? null : { join: 'and', items: items as FilterItem[] };
  }
  if (!isRecord(raw)) return { join: 'and', items: [String(raw)] };
  const groups = Object.entries(raw).map(([join, list]) => {
    const inner = JOINS.includes(join) ? readFilters(Array.isArray(list) ? list : [list ?? []].flat()) : null;
    return inner && { join: join as Join, items: inner.items };
  });
  if (groups.includes(null)) return null;
  // and, or and not beside each other all have to be right
  return groups.length === 1 ? groups[0]! : { join: 'and', items: groups as FilterGroup[] };
}

export type Written = { [join: string]: Array<string | Written> };

// a group that holds nothing says nothing
export function writtenFilters({ join, items }: FilterGroup): Written | undefined {
  const list = items.flatMap((item): Array<string | Written> => {
    const written = typeof item === 'string' ? item.trim() && item : writtenFilters(item);
    return written ? [written] : [];
  });
  return list.length ? { [join]: list } : undefined;
}

export const conditionCount = ({ items }: FilterGroup): number =>
  items.reduce((sum, item) => sum + (typeof item === 'string' ? 1 : conditionCount(item)), 0);

export type Operator =
  | 'contains'
  | 'notContains'
  | 'is'
  | 'isNot'
  | 'startsWith'
  | 'endsWith'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'containsAny'
  | 'containsAll'
  | 'checked'
  | 'unchecked'
  | 'empty'
  | 'notEmpty'
  | FileOperator;
type FileOperator =
  | 'inFolder'
  | 'notInFolder'
  | 'hasTag'
  | 'notHasTag'
  | 'linksTo'
  | 'notLinksTo'
  | 'hasProperty'
  | 'notHasProperty';

// what a property mostly holds, which says how it can be compared
export type PropertyKind = 'text' | 'number' | 'date' | 'checkbox' | 'list' | 'file';

export const OPERATORS: Record<PropertyKind, readonly Operator[]> = {
  text: ['contains', 'notContains', 'is', 'isNot', 'startsWith', 'endsWith', 'empty', 'notEmpty'],
  number: ['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty'],
  date: ['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty'],
  checkbox: ['checked', 'unchecked'],
  list: ['contains', 'notContains', 'containsAny', 'containsAll', 'empty', 'notEmpty'],
  file: [
    'hasTag',
    'notHasTag',
    'inFolder',
    'notInFolder',
    'linksTo',
    'notLinksTo',
    'hasProperty',
    'notHasProperty',
  ],
};

export const needsValue = (operator: Operator): boolean =>
  !['checked', 'unchecked', 'empty', 'notEmpty'].includes(operator);
// a tag, or what a list holds, can be any of several
export const takesSeveral = (operator: Operator): boolean =>
  ['containsAny', 'containsAll', 'hasTag', 'notHasTag'].includes(operator);

// the file itself, for what is asked of it rather than of one of its properties
export const FILE: PropertyId = 'file.file';

export interface Condition {
  property: PropertyId;
  operator: Operator;
  values: string[];
  // how the values are written. a date is a day, or a moment such as today() - "1 week"
  form: 'text' | 'number' | 'date';
}

// ---- read

const COMPARED: Record<string, Operator> = {
  '==': 'is',
  '!=': 'isNot',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};
const METHODS: Record<string, Operator> = {
  contains: 'contains',
  containsAny: 'containsAny',
  containsAll: 'containsAll',
  startsWith: 'startsWith',
  endsWith: 'endsWith',
  isEmpty: 'empty',
};
const QUESTIONS: Record<string, Operator> = {
  inFolder: 'inFolder',
  hasTag: 'hasTag',
  hasLink: 'linksTo',
  hasProperty: 'hasProperty',
};
const OPPOSITE: Partial<Record<Operator, Operator>> = {
  is: 'isNot',
  contains: 'notContains',
  empty: 'notEmpty',
  checked: 'unchecked',
  inFolder: 'notInFolder',
  hasTag: 'notHasTag',
  linksTo: 'notLinksTo',
  hasProperty: 'notHasProperty',
};
for (const [one, other] of Object.entries(OPPOSITE)) OPPOSITE[other] = one as Operator;

const isName = (node: Expr, name: string) => node.type === 'name' && node.name === name;
const textOf = (node: Expr): string | null =>
  node.type === 'literal' && typeof node.value === 'string' ? node.value : null;

function propertyOf(node: Expr): PropertyId | null {
  if (node.type === 'name')
    return ['file', 'note', 'formula', 'this'].includes(node.name) ? null : `note.${node.name}`;
  const name = node.type === 'member' ? node.name : node.type === 'index' ? textOf(node.index) : null;
  if (name === null || (node.type !== 'member' && node.type !== 'index') || node.object.type !== 'name')
    return null;
  const from = node.object.name;
  return from === 'file' || from === 'note' || from === 'formula' ? `${from}.${name}` : null;
}

function operandOf(node: Expr): (Pick<Condition, 'form'> & { value: string }) | null {
  if (node.type === 'literal' && typeof node.value === 'string') return { form: 'text', value: node.value };
  if (node.type === 'literal' && typeof node.value === 'number')
    return { form: 'number', value: String(node.value) };
  if (
    node.type === 'unary' &&
    node.op === '-' &&
    node.value.type === 'literal' &&
    typeof node.value.value === 'number'
  )
    return { form: 'number', value: String(-node.value.value) };
  if (node.type === 'call' && node.callee.type === 'name') {
    const { name } = node.callee;
    if ((name === 'today' || name === 'now') && !node.args.length)
      return { form: 'date', value: `${name}()` };
    const text = node.args.length === 1 ? textOf(node.args[0]!) : null;
    if (text !== null && name === 'date') return { form: 'date', value: text };
    if (text !== null && name === 'link') return { form: 'text', value: `[[${text}]]` };
  }
  // so long before or after now
  if (node.type === 'binary' && (node.op === '-' || node.op === '+')) {
    const from = operandOf(node.left);
    const by = textOf(node.right);
    if (from && by !== null && /^(?:today|now)\(\)$/.test(from.value))
      return { form: 'date', value: `${from.value} ${node.op} ${quoted(by)}` };
  }
  return null;
}

export function conditionOf(expression: Expr): Condition | null {
  let node = expression;
  let not = false;
  while (node.type === 'unary' && node.op === '!') {
    not = !not;
    node = node.value;
  }
  const make = (
    property: PropertyId,
    operator: Operator,
    values: string[] = [],
    form: Condition['form'] = 'text',
  ) => {
    const asked = not ? OPPOSITE[operator] : operator;
    return asked ? { property, operator: asked, values, form } : null;
  };
  if (node.type === 'call' && node.callee.type === 'member') {
    const { object, name } = node.callee;
    const values = node.args.map(operandOf);
    if (values.some((value) => value?.form !== 'text')) return null;
    const given = values.map((value) => value!.value);
    if (isName(object, 'file')) {
      const question = Object.hasOwn(QUESTIONS, name) ? QUESTIONS[name]! : null;
      return question && given.length ? make(FILE, question, given) : null;
    }
    const property = propertyOf(object);
    const operator = Object.hasOwn(METHODS, name) ? METHODS[name]! : null;
    return property && operator && (needsValue(operator) ? given.length > 0 : !given.length)
      ? make(property, operator, given)
      : null;
  }
  if (node.type === 'binary' && Object.hasOwn(COMPARED, node.op)) {
    const operator = COMPARED[node.op]!;
    // only the day of a time is compared, as file.mtime.date()
    const { left, right } = node;
    const day =
      left.type === 'call' &&
      left.callee.type === 'member' &&
      left.callee.name === 'date' &&
      !left.args.length;
    const property = propertyOf(day ? (left.callee as Extract<Expr, { type: 'member' }>).object : left);
    if (!property) return null;
    if (
      right.type === 'literal' &&
      (typeof right.value === 'boolean' || right.value === null || right.value === '')
    ) {
      if (operator !== 'is' && operator !== 'isNot') return null;
      if (typeof right.value === 'boolean')
        return make(property, (operator === 'is') === right.value ? 'checked' : 'unchecked');
      return make(property, operator === 'is' ? 'empty' : 'notEmpty');
    }
    const operand = operandOf(right);
    return operand && (!day || operand.form === 'date')
      ? make(property, operator, [operand.value], operand.form)
      : null;
  }
  const property = propertyOf(node);
  return property ? make(property, 'checked') : null;
}

export function readCondition(source: string, dashed?: ReadonlySet<string>): Condition | null {
  try {
    return conditionOf(parseExpression(source, dashed));
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return null;
  }
}

// ---- write

const quoted = (text: string) => `"${text.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n')}"`;

const TAKEN = new Set(['file', 'note', 'formula', 'this', 'true', 'false', 'null', 'undefined']);

// a property the way an expression names it
export function propertyText(id: PropertyId): string {
  const { source, name } = readPropertyId(id);
  if (!isPlainName(name) || (source === 'note' && TAKEN.has(name))) return `${source}[${quoted(name)}]`;
  return source === 'note' ? name : `${source}.${name}`;
}

const SIGNS: Partial<Record<Operator, string>> = Object.fromEntries(
  Object.entries(COMPARED).map(([sign, operator]) => [operator, sign]),
);
const CALLS: Partial<Record<Operator, string>> = Object.fromEntries(
  [...Object.entries(METHODS), ...Object.entries(QUESTIONS)].map(([name, operator]) => [operator, name]),
);

function operandText(value: string, form: Condition['form']): string | null {
  const text = value.trim();
  if (form === 'number') return text && Number.isFinite(Number(text)) ? String(Number(text)) : null;
  if (form === 'date') {
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return `date(${quoted(text)})`;
    try {
      return text && operandOf(parseExpression(text))?.form === 'date' ? text : null;
    } catch {
      return null;
    }
  }
  const link = /^\[\[([^[\]|]+)(?:\|[^[\]]*)?\]\]$/.exec(text);
  return link ? `link(${quoted(link[1]!)})` : quoted(value);
}

// null while there is nothing to compare with yet
export function writeCondition({ property, operator, values, form }: Condition): string | null {
  const name = propertyText(property);
  if (operator === 'checked') return `${name} == true`;
  // a page that has no such property isn't checked either
  if (operator === 'unchecked') return `${name} != true`;
  const positive = CALLS[operator] ? operator : OPPOSITE[operator];
  const call = SIGNS[operator] ? undefined : positive && CALLS[positive];
  const not = positive === operator ? '' : '!';
  if (!needsValue(operator)) return `${not}${name}.isEmpty()`;
  const given = values.filter((value) => value.trim());
  if (!given.length) return null;
  if (!call) {
    const operand = operandText(given[0]!, form);
    // of the times of a file only the day is compared with a day
    const day = form === 'date' && /^file\.[cm]time$/.test(property) && !operand?.startsWith('now()');
    return operand && `${name}${day ? '.date()' : ''} ${SIGNS[operator]} ${operand}`;
  }
  if (property === FILE) {
    const bare = (value: string) =>
      call === 'hasTag'
        ? value.trim().replace(/^#/, '')
        : call === 'inFolder'
          ? value.trim().replace(/^\/+|\/+$/g, '') || '/'
          : value.trim().replace(/^\[\[|\]\]$/g, '');
    return `${not}file.${call}(${given.map((value) => quoted(bare(value))).join(', ')})`;
  }
  return `${not}${name}.${call}(${given.map((value) => operandText(value, 'text')).join(', ')})`;
}
