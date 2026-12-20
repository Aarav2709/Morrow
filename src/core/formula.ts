// formula properties: a small expression language that reads notion's formulas as notion runs them, without eval
//   prop("Price") * prop("Count")
//   if(prop("Done"), "✅", "⏳")
//   dateBetween(prop("Due"), today(), "days")
//   prop("Tags").filter(current != "Old").length()
//   lets(total, prop("Price") * prop("Count"), total > 100 ? "Big" : "Small")
import { COLORS } from './model';
import type { ColorName } from './model';

export type FormulaValue = number | string | boolean | null;
// what a formula works with on the way, lists too. a list it ends with is written out as text
export type FormulaInput = FormulaValue | FormulaText | FormulaInput[];

// some words of a formula, with the styles style() gives them and what link() makes them open: an address, or
// a page by its id
export interface FormulaRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: ColorName;
  background?: ColorName;
  href?: string;
}

// the page some words name, such as one of a relation's, looked up only when a formula asks about it
export interface FormulaPage {
  id: () => string | null;
  prop: (name: string) => FormulaInput;
}

// words that carry more than their letters: styles and links, or the page they name. a function with no use
// for that reads them as plain words
export class FormulaText {
  constructor(
    readonly runs: readonly FormulaRun[],
    readonly page?: FormulaPage,
  ) {}
  get text(): string {
    return this.runs.map((run) => run.text).join('');
  }
}

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'op'; value: string };

type Expr =
  | { kind: 'literal'; value: FormulaValue }
  | { kind: 'list'; items: Expr[] }
  | { kind: 'name'; name: string }
  | { kind: 'call'; name: string; args: Expr[] }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'ternary'; test: Expr; yes: Expr; no: Expr };

const MAX_LENGTH = 4000;
const MAX_DEPTH = 64;
const OPERATORS = [
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '≠',
  '≤',
  '≥',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '<',
  '>',
  '!',
  '(',
  ')',
  '[',
  ']',
  ',',
  '?',
  ':',
  '.',
];
const SAME_AS: Record<string, string> = { '≠': '!=', '≤': '<=', '≥': '>=' };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    // notion lets a formula carry notes between /* and */
    if (source.startsWith('/*', i)) {
      const close = source.indexOf('*/', i + 2);
      if (close < 0) throw new Error('A note is missing its closing */');
      i = close + 2;
      continue;
    }
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const match = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(source.slice(i));
      if (!match) throw new Error(`Unexpected “${char}”`);
      tokens.push({ kind: 'number', value: Number(match[0]) });
      i += match[0].length;
      continue;
    }
    if (char === '"' || char === "'" || char === '“') {
      const close = char === '“' ? '”' : char;
      let value = '';
      let j = i + 1;
      for (; j < source.length && source[j] !== close; j++) {
        if (source[j] === '\\' && j + 1 < source.length) {
          j++;
          value += source[j] === 'n' ? '\n' : source[j] === 't' ? '\t' : source[j];
          continue;
        }
        value += source[j];
      }
      if (j >= source.length) throw new Error('A piece of text is missing its closing quote');
      tokens.push({ kind: 'string', value });
      i = j + 1;
      continue;
    }
    if (/[\p{L}_]/u.test(char)) {
      const match = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(source.slice(i))!;
      tokens.push({ kind: 'name', value: match[0] });
      i += match[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
    if (!op) throw new Error(`Unexpected “${char}”`);
    tokens.push({ kind: 'op', value: SAME_AS[op] ?? op });
    i += op.length;
  }
  return tokens;
}

// precedence climbing, lowest first
const LEVELS = [
  ['||', 'or'],
  ['&&', 'and'],
  ['==', '!='],
  ['<', '<=', '>', '>='],
  ['+', '-'],
  ['*', '/', '%'],
  ['^'],
];

export function parseFormula(source: string): Expr {
  if (source.length > MAX_LENGTH) throw new Error('This formula is too long');
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => {
    const token = peek();
    return (
      !!token &&
      ((token.kind === 'op' && token.value === value) || (token.kind === 'name' && token.value === value))
    );
  };
  const expect = (value: string) => {
    if (!isOp(value)) throw new Error(`Expected “${value}”`);
    pos++;
  };
  const list = (close: string, depth: number): Expr[] => {
    const items: Expr[] = [];
    if (!isOp(close)) {
      do {
        items.push(ternary(depth + 1));
      } while (isOp(',') && ++pos);
    }
    expect(close);
    return items;
  };
  // test ? yes : no, the loosest of all
  const ternary = (depth: number): Expr => {
    if (depth > MAX_DEPTH) throw new Error('This formula is nested too deeply');
    const test = level(0, depth + 1);
    if (!isOp('?')) return test;
    pos++;
    const yes = ternary(depth + 1);
    expect(':');
    const no = ternary(depth + 1);
    return { kind: 'ternary', test, yes, no };
  };
  const level = (index: number, depth: number): Expr => {
    if (depth > MAX_DEPTH) throw new Error('This formula is nested too deeply');
    if (index === LEVELS.length) return unary(depth);
    let left = level(index + 1, depth + 1);
    for (;;) {
      const op = LEVELS[index]!.find(isOp);
      if (!op) return left;
      pos++;
      const right = index === LEVELS.length - 1 ? level(index, depth + 1) : level(index + 1, depth + 1);
      left = { kind: 'binary', op: op === 'or' ? '||' : op === 'and' ? '&&' : op, left, right };
    }
  };
  const unary = (depth: number): Expr => {
    if (depth > MAX_DEPTH) throw new Error('This formula is nested too deeply');
    if (isOp('-') || isOp('+') || isOp('!') || isOp('not')) {
      const op = peek()!.value === 'not' ? '!' : String(peek()!.value);
      pos++;
      const arg = unary(depth + 1);
      return op === '+' ? { kind: 'call', name: 'tonumber', args: [arg] } : { kind: 'unary', op, arg };
    }
    return postfix(depth);
  };
  // value.method(more) is method(value, more), the way notion writes prop("Name").length()
  const postfix = (depth: number): Expr => {
    let expr = primary(depth);
    while (isOp('.')) {
      pos++;
      const token = peek();
      if (!token || token.kind !== 'name') throw new Error('A name is needed after “.”');
      pos++;
      let more: Expr[] = [];
      if (isOp('(')) {
        pos++;
        more = list(')', depth);
      }
      expr = { kind: 'call', name: token.value.toLowerCase(), args: [expr, ...more] };
    }
    return expr;
  };
  const primary = (depth: number): Expr => {
    const token = peek();
    if (!token) throw new Error('The formula ends too early');
    pos++;
    if (token.kind === 'number' || token.kind === 'string') return { kind: 'literal', value: token.value };
    if (token.kind === 'op' && token.value === '(') {
      const inner = ternary(depth + 1);
      expect(')');
      return inner;
    }
    if (token.kind === 'op' && token.value === '[') return { kind: 'list', items: list(']', depth) };
    if (token.kind === 'name') {
      if (token.value === 'true' || token.value === 'false')
        return { kind: 'literal', value: token.value === 'true' };
      // a name without brackets is a variable from let, lets, map or filter, or a constant such as pi
      if (!isOp('(')) return { kind: 'name', name: token.value };
      pos++;
      return { kind: 'call', name: token.value.toLowerCase(), args: list(')', depth) };
    }
    throw new Error(`Unexpected “${token.value}”`);
  };
  const expr = ternary(0);
  if (pos < tokens.length) throw new Error(`Unexpected “${String(tokens[pos]!.value)}”`);
  return expr;
}

const DAY = 86_400_000;
const plain = (value: FormulaInput) => (value instanceof FormulaText ? value.text : value);
function toDate(given: FormulaInput): Date | null {
  const value = plain(given);
  if (typeof value === 'number') return new Date(value);
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value);
  if (!match) return null;
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? 0),
    Number(match[5] ?? 0),
  );
}

const toNumber = (given: FormulaInput): number => {
  const value = plain(given);
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
    return Number(value);
  return NaN;
};
const toText = (value: FormulaInput): string =>
  value === null
    ? ''
    : Array.isArray(value)
      ? value.map(toText).join(', ')
      : typeof value === 'number'
        ? String(Math.round(value * 1e10) / 1e10)
        : String(plain(value));
const truthy = (given: FormulaInput): boolean => {
  const value = plain(given);
  return Array.isArray(value)
    ? value.length > 0
    : value !== null && value !== false && value !== 0 && value !== '';
};
const toList = (value: FormulaInput): FormulaInput[] =>
  Array.isArray(value) ? value : value === null || plain(value) === '' ? [] : [value];
const same = (a: FormulaInput, b: FormulaInput): boolean =>
  typeof a === 'number' && typeof b === 'number' ? a === b : toText(a) === toText(b);
const order = (a: FormulaInput, b: FormulaInput): number =>
  typeof a === 'number' || typeof b === 'number'
    ? toNumber(a) - toNumber(b)
    : toText(a).localeCompare(toText(b), undefined, { numeric: true });

// words put together, which keep their styles and links when any of them has some
const isText = (value: FormulaInput) => typeof value === 'string' || value instanceof FormulaText;
const runsOf = (value: FormulaInput): readonly FormulaRun[] =>
  value instanceof FormulaText
    ? value.runs
    : Array.isArray(value)
      ? value.flatMap((item, index) => [...(index ? [{ text: ', ' }] : []), ...runsOf(item)])
      : [{ text: toText(value) }];
const isStyled = (value: FormulaInput): boolean =>
  value instanceof FormulaText || (Array.isArray(value) && value.some(isStyled));
function together(parts: FormulaInput[], between: FormulaInput = ''): FormulaInput {
  if (![...parts, between].some(isStyled)) return parts.map(toText).join(toText(between));
  return new FormulaText(
    parts.flatMap((part, index) => [...(index ? runsOf(between) : []), ...runsOf(part)]),
  );
}
const eachRun = (value: FormulaInput, change: (text: string) => string): FormulaInput =>
  value instanceof FormulaText
    ? new FormulaText(value.runs.map((run) => ({ ...run, text: change(run.text) })))
    : change(toText(value));
// the words from one letter up to another
function cut(value: FormulaInput, from: number, to: number): FormulaInput {
  if (!(value instanceof FormulaText)) return toText(value).slice(from, to);
  let at = 0;
  return new FormulaText(
    value.runs.map((run) => {
      const start = at;
      at += run.text.length;
      return { ...run, text: run.text.slice(Math.max(0, from - start), Math.max(0, to - start)) };
    }),
  );
}
// where a cut starts and ends the way slice takes them, counted from the end when below zero
const place = (value: FormulaInput, length: number, otherwise: number) => {
  const at = value === null ? otherwise : Math.trunc(toNumber(value)) || 0;
  return Math.min(length, Math.max(0, at < 0 ? length + at : at));
};

type Style = 'bold' | 'italic' | 'underline' | 'strike' | 'code';
const STYLES: Record<string, Style> = {
  b: 'bold',
  bold: 'bold',
  i: 'italic',
  italic: 'italic',
  u: 'underline',
  underline: 'underline',
  s: 'strike',
  strikethrough: 'strike',
  c: 'code',
  code: 'code',
};
// notion's names for styles and colours: b, i, u, s and c, a colour, or one with _background after it
function restyle(run: FormulaRun, styles: FormulaInput[], on: boolean): FormulaRun {
  const next = { ...run };
  for (const given of styles) {
    const name = toText(given).trim().toLowerCase();
    // a style picked by a condition may be nothing at all
    if (!name) continue;
    const style = Object.hasOwn(STYLES, name) ? STYLES[name] : undefined;
    const behind = name.endsWith('_background');
    const color = name.replace(/_background$/, '');
    if (style) {
      if (on) next[style] = true;
      else delete next[style];
    } else if (color === 'default') {
      delete next[behind ? 'background' : 'color'];
    } else if ((COLORS as readonly string[]).includes(color)) {
      const key = behind ? 'background' : 'color';
      if (on) next[key] = color as ColorName;
      else if (next[key] === color) delete next[key];
    } else throw new Error(`There is no style called “${name}”`);
  }
  return next;
}

// notion's formats for a number written as text, always in english, the way it stores them
const CURRENCY_NAMES: Record<string, string> = {
  dollar: 'usd',
  euro: 'eur',
  pound: 'gbp',
  yen: 'jpy',
  real: 'brl',
};
function asFormat(value: number, format: string, precision: number | null): string {
  const digits =
    precision === null ? undefined : { minimumFractionDigits: precision, maximumFractionDigits: precision };
  const write = (options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat('en-US', options).format(value).replace(/\u00a0/g, ' ');
  const bytes = (step: number, units: string[]) => {
    let size = value;
    let unit = 0;
    while (Math.abs(size) >= step && unit < units.length - 1) {
      size /= step;
      unit++;
    }
    return `${Number(size.toFixed(precision ?? 2))} ${units[unit]}`;
  };
  switch (format) {
    case 'commas':
    case 'number_with_commas':
      return write(digits ?? { maximumFractionDigits: 10 });
    case 'number':
      return write({ useGrouping: false, ...(digits ?? { maximumFractionDigits: 10 }) });
    case 'percent':
      return write({ style: 'percent', ...(digits ?? { maximumFractionDigits: 10 }) });
    case 'humanize':
    case 'compact':
      return write({ notation: 'compact', maximumFractionDigits: 1 });
    case 'bytes_decimal':
      return bytes(1000, ['B', 'kB', 'MB', 'GB', 'TB', 'PB']);
    case 'bytes':
    case 'bytes_binary':
      return bytes(1024, ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']);
  }
  const currency = (Object.hasOwn(CURRENCY_NAMES, format) ? CURRENCY_NAMES[format]! : format).toUpperCase();
  if (/^[A-Z]{3}$/.test(currency) && currencies().has(currency))
    return write({ style: 'currency', currency, ...digits });
  throw new Error(
    `formatNumber() has no format called “${format}”, try commas, percent, compact, bytes or usd`,
  );
}
let known: ReadonlySet<string> | null = null;
const currencies = () => (known ??= new Set(Intl.supportedValuesOf('currency')));

// an email address among some words, such as ana@example.org in Ana <ana@example.org>
const ADDRESS = /[^\s<>()[\],;:"]+@[^\s<>()[\],;:"@]+\.[^\s<>()[\],;:"@.]+/;

const pad = (value: number) => String(value).padStart(2, '0');
const dateText = (date: Date) => {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getHours() || date.getMinutes()
    ? `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`
    : day;
};

const UNITS: Record<string, number> = {
  days: DAY,
  day: DAY,
  weeks: 7 * DAY,
  week: 7 * DAY,
  hours: 3_600_000,
  hour: 3_600_000,
  minutes: 60_000,
  minute: 60_000,
  seconds: 1000,
  second: 1000,
  milliseconds: 1,
  millisecond: 1,
};
const MONTHS_IN: Record<string, number> = {
  month: 1,
  months: 1,
  quarter: 3,
  quarters: 3,
  year: 12,
  years: 12,
};

function shift(value: FormulaInput, amount: number, unit: FormulaInput): FormulaValue {
  const start = toDate(value);
  if (!start) return null;
  const step = toText(unit).toLowerCase();
  const result = new Date(start);
  if (MONTHS_IN[step]) result.setMonth(result.getMonth() + amount * MONTHS_IN[step]!);
  else result.setTime(result.getTime() + amount * (UNITS[step] ?? DAY));
  return dateText(result);
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
function isoWeek(date: Date): number {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const first = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  return Math.ceil(((day.getTime() - first.getTime()) / DAY + 1) / 7);
}

// a date written the way formatDate's pattern asks, with the tokens notion takes from moment.js
function formatDate(date: Date, how: string): string {
  const hours12 = date.getHours() % 12 || 12;
  const tokens: Record<string, () => string> = {
    YYYY: () => String(date.getFullYear()),
    YY: () => String(date.getFullYear()).slice(-2),
    Q: () => String(Math.floor(date.getMonth() / 3) + 1),
    MMMM: () => MONTH_NAMES[date.getMonth()]!,
    MMM: () => MONTH_NAMES[date.getMonth()]!.slice(0, 3),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    Do: () => ordinal(date.getDate()),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    dddd: () => DAY_NAMES[date.getDay()]!,
    ddd: () => DAY_NAMES[date.getDay()]!.slice(0, 3),
    d: () => String(date.getDay()),
    ww: () => pad(isoWeek(date)),
    w: () => String(isoWeek(date)),
    HH: () => pad(date.getHours()),
    H: () => String(date.getHours()),
    hh: () => pad(hours12),
    h: () => String(hours12),
    mm: () => pad(date.getMinutes()),
    m: () => String(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
    A: () => (date.getHours() < 12 ? 'AM' : 'PM'),
    a: () => (date.getHours() < 12 ? 'am' : 'pm'),
  };
  return how.replace(
    /\[([^\]]*)\]|YYYY|YY|Q|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|d|ww|w|HH|H|hh|h|mm|m|ss|A|a/g,
    (token: string, literal: string | undefined) =>
      literal !== undefined ? literal : (tokens[token]?.() ?? token),
  );
}

// a pattern from a formula, which notion writes as a regular expression. one that isn't valid is its words
function pattern(source: FormulaInput, flags = ''): RegExp {
  const text = toText(source);
  try {
    return new RegExp(text, flags);
  } catch {
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  }
}

const flatten = (value: FormulaInput): Exclude<FormulaInput, FormulaInput[]>[] =>
  Array.isArray(value) ? value.flatMap(flatten) : [value];
const numbers = (args: FormulaInput[]) =>
  args
    .flatMap(flatten)
    .map(toNumber)
    .filter((value) => !Number.isNaN(value));
const sizeOf = (value: FormulaInput) => Math.max(0, Math.min(1000, toNumber(value) || 0));

const FUNCTIONS: Record<string, (args: FormulaInput[], now: Date) => FormulaInput> = {
  empty: ([value = null]) => !truthy(value),
  equal: ([a = null, b = null]) => same(a, b),
  unequal: ([a = null, b = null]) => !same(a, b),
  and: (args) => args.every(truthy),
  or: (args) => args.some(truthy),
  not: ([value = null]) => !truthy(value),
  // numbers
  add: ([a = null, b = null]) => (isText(a) || isText(b) ? together([a, b]) : toNumber(a) + toNumber(b)),
  subtract: ([a = null, b = null]) => toNumber(a) - toNumber(b),
  multiply: ([a = null, b = null]) => toNumber(a) * toNumber(b),
  divide: ([a = null, b = null]) => (toNumber(b) === 0 ? null : toNumber(a) / toNumber(b)),
  mod: ([a = null, b = null]) => toNumber(a) % toNumber(b),
  pow: ([a = null, b = null]) => toNumber(a) ** toNumber(b),
  unaryminus: ([value = null]) => -toNumber(value),
  unaryplus: ([value = null]) => toNumber(value),
  round: ([value = null, places = 0]) => {
    const factor = 10 ** Math.max(0, Math.min(10, toNumber(places)));
    return Math.round(toNumber(value) * factor) / factor;
  },
  floor: ([value = null]) => Math.floor(toNumber(value)),
  ceil: ([value = null]) => Math.ceil(toNumber(value)),
  abs: ([value = null]) => Math.abs(toNumber(value)),
  sqrt: ([value = null]) => Math.sqrt(toNumber(value)),
  cbrt: ([value = null]) => Math.cbrt(toNumber(value)),
  exp: ([value = null]) => Math.exp(toNumber(value)),
  ln: ([value = null]) => Math.log(toNumber(value)),
  log10: ([value = null]) => Math.log10(toNumber(value)),
  log2: ([value = null]) => Math.log2(toNumber(value)),
  sign: ([value = null]) => Math.sign(toNumber(value)),
  pi: () => Math.PI,
  e: () => Math.E,
  min: (args) => (numbers(args).length ? Math.min(...numbers(args)) : null),
  max: (args) => (numbers(args).length ? Math.max(...numbers(args)) : null),
  sum: (args) => numbers(args).reduce((total, value) => total + value, 0),
  mean: (args) => {
    const list = numbers(args);
    return list.length ? list.reduce((total, value) => total + value, 0) / list.length : null;
  },
  median: (args) => {
    const list = numbers(args).sort((a, b) => a - b);
    if (!list.length) return null;
    const middle = Math.floor(list.length / 2);
    return list.length % 2 ? list[middle]! : (list[middle - 1]! + list[middle]!) / 2;
  },
  number: ([value = null]) => toNumber(value),
  // a date as a number is its time, as in notion
  tonumber: ([value = null]) =>
    isText(value) && Number.isNaN(toNumber(value)) && toDate(value)
      ? toDate(value)!.getTime()
      : toNumber(value),
  formatnumber: ([value = null, format = null, precision = null]) => {
    const number = toNumber(value);
    if (Number.isNaN(number)) return null;
    const places =
      precision === null ? null : Math.max(0, Math.min(12, Math.trunc(toNumber(precision)) || 0));
    return asFormat(number, toText(format).trim().toLowerCase() || 'commas', places);
  },
  // text
  length: ([value = null]) => (Array.isArray(value) ? value.length : toText(value).length),
  // lists joined into one, or text put together
  concat: (args) =>
    args.length && args.every(Array.isArray) ? args.flatMap((arg) => arg as FormulaInput[]) : together(args),
  // notion's join(list, separator), and the older join(separator, text, text)
  join: ([first = null, ...rest]) =>
    Array.isArray(first)
      ? together(first, rest[0] ?? '')
      : together(
          rest.filter((item) => toText(item) !== ''),
          first,
        ),
  upper: ([value = null]) => eachRun(value, (text) => text.toUpperCase()),
  lower: ([value = null]) => eachRun(value, (text) => text.toLowerCase()),
  trim: ([value = null]) => {
    const text = toText(value);
    return cut(value, text.length - text.trimStart().length, text.trimEnd().length);
  },
  contains: ([text = null, part = null]) => toText(text).toLowerCase().includes(toText(part).toLowerCase()),
  startswith: ([text = null, part = null]) => toText(text).startsWith(toText(part)),
  endswith: ([text = null, part = null]) => toText(text).endsWith(toText(part)),
  test: ([text = null, find = null]) => pattern(find).test(toText(text)),
  match: ([text = null, find = null]) => toText(text).match(pattern(find, 'g')) ?? [],
  replace: ([text = null, find = null, to = null]) => toText(text).replace(pattern(find), toText(to)),
  replaceall: ([text = null, find = null, to = null]) => toText(text).replace(pattern(find, 'g'), toText(to)),
  // the two ends in either order, as javascript's own substring takes them
  substring: ([text = null, start = 0, end = null]) => {
    const { length } = toText(text);
    const within = (at: number) => Math.min(length, Math.max(0, Math.trunc(at) || 0));
    const from = within(toNumber(start));
    const to = end === null ? length : within(toNumber(end));
    return cut(text, Math.min(from, to), Math.max(from, to));
  },
  slice: ([value = null, start = 0, end = null]) => {
    if (Array.isArray(value)) return value.slice(toNumber(start), end === null ? undefined : toNumber(end));
    const { length } = toText(value);
    return cut(value, place(start, length, 0), place(end, length, length));
  },
  repeat: ([text = null, times = 1]) =>
    text instanceof FormulaText
      ? new FormulaText(Array.from({ length: Math.trunc(sizeOf(times)) }, () => text.runs).flat())
      : toText(text).repeat(sizeOf(times)),
  // what is added at either end is plain, the words keep their styles
  padstart: ([text = null, size = 0, fill = ' ']) => {
    const { length } = toText(text);
    return together([''.padStart(sizeOf(size) - length, toText(fill) || ' '), text]);
  },
  padend: ([text = null, size = 0, fill = ' ']) => {
    const { length } = toText(text);
    return together([text, ''.padEnd(sizeOf(size) - length, toText(fill) || ' ')]);
  },
  split: ([text = null, separator = '']) => toText(text).split(toText(separator)),
  text: ([value = null]) => (value instanceof FormulaText ? value : toText(value)),
  format: ([value = null]) => (value instanceof FormulaText ? value : toText(value)),
  style: ([value = null, ...styles]) =>
    new FormulaText(runsOf(value).map((run) => restyle(run, styles, true))),
  // without any style named it takes off all of them. a link is no style and stays
  unstyle: ([value = null, ...styles]) =>
    new FormulaText(
      runsOf(value).map((run) =>
        styles.length
          ? restyle(run, styles, false)
          : { text: run.text, ...(run.href ? { href: run.href } : {}) },
      ),
    ),
  link: ([label = null, url = null]) => {
    const href = toText(url).trim();
    const words = toText(label) ? label : href;
    return href ? new FormulaText(runsOf(words).map((run) => ({ ...run, href }))) : words;
  },
  // morrow has no people, so these read the words that name one: a name, an address or Ana <ana@example.org>
  name: ([value = null]) => {
    const one = (item: FormulaInput): FormulaInput => {
      const words = toText(item);
      const address = ADDRESS.exec(words)?.[0];
      const rest = address
        ? words
            .replace(address, ' ')
            .replace(/[<>()[\]]/g, ' ')
            .trim()
        : '';
      return rest || (words ? item : null);
    };
    return Array.isArray(value) ? value.map(one) : one(value);
  },
  email: ([value = null]) => {
    const one = (item: FormulaInput) => ADDRESS.exec(toText(item))?.[0] ?? null;
    return Array.isArray(value) ? value.map(one) : one(value);
  },
  // dates
  now: (_args, now) => now.getTime(),
  today: (_args, now) => dateText(new Date(now.getFullYear(), now.getMonth(), now.getDate())),
  timestamp: ([date = null]) => toDate(date)?.getTime() ?? null,
  fromtimestamp: ([ms = null]) => (Number.isFinite(toNumber(ms)) ? dateText(new Date(toNumber(ms))) : null),
  dateadd: ([date = null, amount = 0, unit = 'days']) => shift(date, toNumber(amount), unit),
  datesubtract: ([date = null, amount = 0, unit = 'days']) => shift(date, -toNumber(amount), unit),
  datebetween: ([a = null, b = null, unit = 'days']) => {
    const first = toDate(a);
    const second = toDate(b);
    if (!first || !second) return null;
    const step = toText(unit).toLowerCase();
    if (MONTHS_IN[step]) {
      let months = (first.getFullYear() - second.getFullYear()) * 12 + first.getMonth() - second.getMonth();
      // a month not yet full isn't counted, the way days and weeks aren't
      if (months > 0 && first.getDate() < second.getDate()) months--;
      if (months < 0 && first.getDate() > second.getDate()) months++;
      return Math.trunc(months / MONTHS_IN[step]!);
    }
    return Math.trunc((first.getTime() - second.getTime()) / (UNITS[step] ?? DAY));
  },
  // a date with an end is two with a slash between, 2026-01-05/2026-01-08, and one without ends where it starts
  datestart: ([date = null]) => (toDate(date) ? dateText(toDate(date)!) : null),
  dateend: ([given = null]) => {
    const date = plain(given);
    const end = typeof date === 'string' && date.includes('/') ? date.slice(date.indexOf('/') + 1) : date;
    return toDate(end) ? dateText(toDate(end)!) : null;
  },
  // a date from one day to another, the earlier one first. without an end it is the start alone
  daterange: ([from = null, to = null]) => {
    const start = toDate(from);
    const end = toDate(to);
    if (!start || !end) return start ? dateText(start) : null;
    const [first, last] = start <= end ? [start, end] : [end, start];
    return dateText(first) === dateText(last) ? dateText(first) : `${dateText(first)}/${dateText(last)}`;
  },
  formatdate: ([date = null, how = 'MMMM D, YYYY']) => {
    const value = toDate(date);
    return value ? formatDate(value, toText(how)) : null;
  },
  parsedate: ([text = null]) => {
    const value = toDate(toText(text)) ?? new Date(toText(text));
    return Number.isNaN(value.getTime()) ? null : dateText(value);
  },
  year: ([date = null]) => toDate(date)?.getFullYear() ?? null,
  month: ([date = null]) => (toDate(date) ? toDate(date)!.getMonth() + 1 : null),
  // notion's day() is the day of the week, monday 1 to sunday 7, and date() is the day of the month
  day: ([date = null]) => (toDate(date) ? toDate(date)!.getDay() || 7 : null),
  date: ([date = null]) => toDate(date)?.getDate() ?? null,
  week: ([date = null]) => (toDate(date) ? isoWeek(toDate(date)!) : null),
  hour: ([date = null]) => toDate(date)?.getHours() ?? null,
  minute: ([date = null]) => toDate(date)?.getMinutes() ?? null,
  // lists
  at: ([list = null, index = 0]) => toList(list).at(toNumber(index)) ?? null,
  first: ([list = null]) => toList(list)[0] ?? null,
  last: ([list = null]) => toList(list).at(-1) ?? null,
  reverse: ([list = null]) => [...toList(list)].reverse(),
  unique: ([list = null]) =>
    toList(list).filter((item, index, all) => all.findIndex((other) => same(other, item)) === index),
  includes: ([list = null, value = null]) =>
    Array.isArray(list) ? list.some((item) => same(item, value)) : toText(list).includes(toText(value)),
  flat: ([list = null]) => flatten(toList(list)),
  // some items taken out at a place in the list and others put there
  splice: ([list = null, start = 0, count, ...items]) => {
    const next = [...toList(list)];
    const at = Math.trunc(toNumber(start)) || 0;
    next.splice(at, count === undefined ? next.length : Math.max(0, toNumber(count) || 0), ...items);
    return next;
  },
};

// the functions, by the names formulas use, for the help under a formula
export const FORMULA_NAMES = [
  'prop',
  'if',
  'ifs',
  'let',
  'lets',
  'empty',
  'round',
  'floor',
  'ceil',
  'abs',
  'min',
  'max',
  'sum',
  'mean',
  'median',
  'mod',
  'pow',
  'sqrt',
  'cbrt',
  'exp',
  'ln',
  'log10',
  'log2',
  'sign',
  'pi',
  'e',
  'add',
  'subtract',
  'multiply',
  'divide',
  'equal',
  'unequal',
  'toNumber',
  'formatNumber',
  'length',
  'concat',
  'join',
  'split',
  'upper',
  'lower',
  'trim',
  'contains',
  'startsWith',
  'endsWith',
  'test',
  'match',
  'replace',
  'replaceAll',
  'substring',
  'slice',
  'repeat',
  'padStart',
  'padEnd',
  'format',
  'style',
  'unstyle',
  'link',
  'name',
  'email',
  'id',
  'today',
  'now',
  'dateAdd',
  'dateSubtract',
  'dateBetween',
  'dateRange',
  'dateStart',
  'dateEnd',
  'parseDate',
  'formatDate',
  'timestamp',
  'fromTimestamp',
  'year',
  'month',
  'week',
  'date',
  'day',
  'hour',
  'minute',
  'at',
  'first',
  'last',
  'sort',
  'reverse',
  'unique',
  'includes',
  'splice',
  'map',
  'filter',
  'find',
  'findIndex',
  'some',
  'every',
  'count',
  'flat',
  'rollup',
];

// what rollup("Relation", "Property", "sum") works out from the rows a relation points at
export type Rollup = (relation: string, prop: string, how: string) => FormulaInput;

type Scope = ReadonlyMap<string, FormulaInput>;

// a formula's value, and its words with their styles and links when it gives any
export interface FormulaAnswer {
  value: FormulaValue;
  runs?: readonly FormulaRun[];
}

function evaluateFormula(
  expr: Expr,
  prop: (name: string) => FormulaInput,
  now: Date,
  rollup?: Rollup,
  self?: string,
): FormulaAnswer {
  let steps = 0;
  const run = (node: Expr, scope: Scope): FormulaInput => {
    if (++steps > 50_000) throw new Error('This formula takes too long');
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'list':
        return node.items.map((item) => run(item, scope));
      case 'name': {
        if (scope.has(node.name)) return scope.get(node.name)!;
        const lower = node.name.toLowerCase();
        if (lower === 'pi') return Math.PI;
        if (lower === 'e') return Math.E;
        throw new Error(`“${node.name}” needs brackets, like ${node.name}(), or a let() that names it`);
      }
      case 'ternary':
        return truthy(run(node.test, scope)) ? run(node.yes, scope) : run(node.no, scope);
      case 'unary': {
        const value = run(node.arg, scope);
        return node.op === '!' ? !truthy(value) : -toNumber(value);
      }
      case 'binary': {
        if (node.op === '&&') return truthy(run(node.left, scope)) && truthy(run(node.right, scope));
        if (node.op === '||') return truthy(run(node.left, scope)) || truthy(run(node.right, scope));
        const left = run(node.left, scope);
        const right = run(node.right, scope);
        switch (node.op) {
          case '+':
            return FUNCTIONS.add!([left, right], now);
          case '-':
            return toNumber(left) - toNumber(right);
          case '*':
            return toNumber(left) * toNumber(right);
          case '/':
            return toNumber(right) === 0 ? null : toNumber(left) / toNumber(right);
          case '%':
            return toNumber(left) % toNumber(right);
          case '^':
            return toNumber(left) ** toNumber(right);
          case '==':
            return same(left, right);
          case '!=':
            return !same(left, right);
          default: {
            const sign = order(left, right);
            if (node.op === '<') return sign < 0;
            if (node.op === '<=') return sign <= 0;
            if (node.op === '>') return sign > 0;
            return sign >= 0;
          }
        }
      }
      case 'call': {
        const special = SPECIAL[node.name];
        if (special) return special(node.args, scope);
        const fn = FUNCTIONS[node.name];
        if (!fn) throw new Error(`There is no function called ${node.name}()`);
        return fn(
          node.args.map((arg) => run(arg, scope)),
          now,
        );
      }
    }
  };
  // runs a part once for each item of a list, with the item as current and where it is as index
  const eachItem = (args: Expr[], scope: Scope) => {
    const list = toList(args[0] ? run(args[0], scope) : null);
    const body = args[1];
    if (!body) throw new Error('This needs a list and what to work out for each item');
    const scoped = new Map(scope);
    return {
      list,
      check: (item: FormulaInput, index: number) => {
        scoped.set('current', item);
        scoped.set('index', index);
        return run(body, scoped);
      },
    };
  };
  const binding = (name: string) => (args: Expr[], scope: Scope) => {
    const scoped = new Map(scope);
    let i = 0;
    for (; i < args.length - 1; i += 2) {
      const variable = args[i]!;
      if (variable.kind !== 'name') throw new Error(`${name}() needs a name for each value`);
      if (i + 1 >= args.length - 1) throw new Error(`${name}() needs what to work out last`);
      scoped.set(variable.name, run(args[i + 1]!, scoped));
    }
    const result = args[i];
    if (!result) throw new Error(`${name}() needs what to work out last`);
    return run(result, scoped);
  };
  // functions that only run the parts they need, or run a part once for each item of a list
  const SPECIAL: Record<string, (args: Expr[], scope: Scope) => FormulaInput> = {
    // current.prop("Price") is a property of one of the pages a relation names, prop("Price") of the row
    prop: (args, scope) => {
      if (args.length < 2) return prop(args[0] ? toText(run(args[0], scope)) : '');
      const of = run(args[0]!, scope);
      const name = toText(run(args[1]!, scope));
      const one = (item: FormulaInput) => (item instanceof FormulaText && item.page?.prop(name)) || null;
      return Array.isArray(of) ? of.map(one) : one(of);
    },
    // the id of the row's own page, or of a page a relation names
    id: (args, scope) => {
      if (!args[0]) return self ?? null;
      const of = run(args[0], scope);
      const one = (item: FormulaInput) => (item instanceof FormulaText && item.page?.id()) || null;
      return Array.isArray(of) ? of.map(one) : one(of);
    },
    rollup: (args, scope) => {
      const [relation, target, how] = args.map((arg) => toText(run(arg, scope)));
      return rollup ? rollup(relation ?? '', target ?? '', how || 'count') : null;
    },
    if: (args, scope) => {
      const branch = truthy(args[0] ? run(args[0], scope) : null) ? args[1] : args[2];
      return branch ? run(branch, scope) : null;
    },
    // ifs(test, value, test, value, ..., otherwise)
    ifs: (args, scope) => {
      for (let i = 0; i + 1 < args.length; i += 2)
        if (truthy(run(args[i]!, scope))) return run(args[i + 1]!, scope);
      return args.length % 2 ? run(args.at(-1)!, scope) : null;
    },
    // let(name, value, result) and lets(name, value, name, value, ..., result)
    let: binding('let'),
    lets: binding('lets'),
    map: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.map(check);
    },
    filter: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.filter((item, index) => truthy(check(item, index)));
    },
    find: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.find((item, index) => truthy(check(item, index))) ?? null;
    },
    findindex: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.findIndex((item, index) => truthy(check(item, index)));
    },
    // in their own order, or by what is worked out for each
    sort: (args, scope) => {
      if (args.length < 2) return [...toList(args[0] ? run(args[0], scope) : null)].sort(order);
      const { list, check } = eachItem(args, scope);
      return list
        .map((item, index) => ({ item, by: check(item, index) }))
        .sort((a, b) => order(a.by, b.by))
        .map(({ item }) => item);
    },
    some: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.some((item, index) => truthy(check(item, index)));
    },
    every: (args, scope) => {
      const { list, check } = eachItem(args, scope);
      return list.every((item, index) => truthy(check(item, index)));
    },
    count: (args, scope) => {
      if (args.length < 2) return toList(args[0] ? run(args[0], scope) : null).length;
      const { list, check } = eachItem(args, scope);
      return list.filter((item, index) => truthy(check(item, index))).length;
    },
  };
  const result = run(expr, new Map());
  if (typeof result === 'number' && !Number.isFinite(result)) return { value: null };
  if (!Array.isArray(result) && !(result instanceof FormulaText)) return { value: result };
  const runs = runsOf(result).filter((part) => part.text);
  // only text on its own keeps nothing worth showing apart from its words
  return { value: toText(result), ...(runs.some((part) => Object.keys(part).length > 1) ? { runs } : {}) };
}

const cache = new Map<string, Expr | Error>();

// runs a formula's source, a mistake in it becomes a message instead of a value
export function computeFormula(
  source: string,
  prop: (name: string) => FormulaInput,
  now = new Date(),
  rollup?: Rollup,
  // the id of the row's page
  self?: string,
): FormulaAnswer & { error: string | null } {
  if (!source.trim()) return { value: null, error: null };
  let parsed = cache.get(source);
  if (!parsed) {
    try {
      parsed = parseFormula(source);
    } catch (error) {
      parsed = error instanceof Error ? error : new Error(String(error));
    }
    if (cache.size > 500) cache.clear();
    cache.set(source, parsed);
  }
  if (parsed instanceof Error) return { value: null, error: parsed.message };
  try {
    return { ...evaluateFormula(parsed, prop, now, rollup, self), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}
