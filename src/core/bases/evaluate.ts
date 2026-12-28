// works out an expression for one file of the vault, with the functions obsidian's bases have
import type { PageId } from '../model';
import { findKey } from '../vault/frontmatter';
import { BaseError, parseExpression } from './expression';
import type { Expr } from './expression';
import {
  compare,
  dateText,
  DAY,
  display,
  durationMs,
  equal,
  formatDate,
  identity,
  isBlank,
  isDate,
  isDuration,
  isFile,
  isLink,
  isObject,
  isPattern,
  isProblem,
  isTag,
  isUrl,
  kindOf,
  moveDate,
  MONTH_DAYS,
  parseDuration,
  relativeDate,
  toDate,
  toNumber,
  truthy,
} from './values';
import type { Value } from './values';
import { TOTALS } from './totals';
import type { Entry, Vault } from './vault';

export interface BaseOptions {
  // the page the base is on, which formulas call this
  self?: PageId | null;
  now?: number;
  locale?: string;
  // what random() starts from, so that a view keeps its order until it is opened again
  seed?: number;
}

// what everything worked out for one base shares: the vault, its formulas and what they said so far
export class Program {
  readonly now: number;
  readonly locale: string;
  readonly self: Entry | null;
  private readonly seed: number;
  private readonly dashed: ReadonlySet<string>;
  private readonly read = new Map<string, Expr | BaseError>();
  private readonly results = new Map<Entry, Map<string, Value>>();
  private readonly rolls = new Map<string, number>();

  constructor(
    readonly vault: Vault,
    readonly formulas: Readonly<Record<string, string>>,
    { self, now, locale, seed }: BaseOptions = {},
  ) {
    this.self = self ? vault.at({ page: self }) : null;
    this.now = now ?? Date.now();
    this.locale = locale ?? 'en';
    this.seed = seed ?? 0;
    const dashed = Object.keys(formulas).filter((name) => name.includes('-'));
    this.dashed = dashed.length
      ? new Set([...vault.dashed, ...dashed.map((name) => name.toLowerCase())])
      : vault.dashed;
  }

  expression(source: string): Expr {
    return parseExpression(source, this.dashed);
  }

  formula(name: string): Expr | BaseError | null {
    const known = this.read.get(name);
    if (known) return known;
    // written with other capitals it is still the one meant
    const key = findKey(this.formulas, name);
    if (key === undefined) return null;
    let result: Expr | BaseError;
    try {
      result = this.expression(this.formulas[key]!);
    } catch (error) {
      if (!(error instanceof BaseError)) throw error;
      result = error;
    }
    this.read.set(name, result);
    return result;
  }

  resultsOf(entry: Entry): Map<string, Value> {
    let results = this.results.get(entry);
    if (!results) this.results.set(entry, (results = new Map()));
    return results;
  }

  random(entry: Entry | null): number {
    const key = entry?.key ?? '';
    const nth = this.rolls.get(key) ?? 0;
    this.rolls.set(key, nth + 1);
    let hash = Math.imul(this.seed ^ nth, 0x9e3779b1) >>> 0;
    for (const char of key) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
    // mixed once more, names that differ in their last letter only would give nearly the same number
    hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
  }
}

export interface Scope {
  program: Program;
  // the file it is worked out for. a total is about a whole view and has none
  entry: Entry | null;
  // the names a function of a list or a total gives values to: value, index, acc and values
  names?: Record<string, Value>;
  // the formulas that wait for this one
  waiting?: readonly string[];
}

// runs what a base says and gives its mistake as a value, which its cell can show
export function attempt(work: () => Value): Value {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return { problem: error };
  }
}

export function formula(name: string, scope: Scope): Value {
  const { program, entry, waiting = [] } = scope;
  const results = entry ? program.resultsOf(entry) : null;
  const known = results?.get(name);
  if (known !== undefined) return known;
  if (waiting.includes(name)) return { problem: new BaseError('circle', { name }) };
  const expression = program.formula(name);
  if (!expression) return null;
  const value: Value =
    expression instanceof BaseError
      ? { problem: expression }
      : attempt(() => evaluate(expression, { program, entry, waiting: [...waiting, name] }));
  results?.set(name, value);
  return value;
}

export function evaluate(node: Expr, scope: Scope): Value {
  switch (node.type) {
    case 'literal':
      return node.value;
    case 'pattern':
      return { pattern: node.value };
    case 'list':
      return node.items.map((item) => evaluate(item, scope));
    case 'name':
      return named(node.name, scope);
    case 'member':
      return member(node.object, node.name, scope);
    case 'index': {
      const index = evaluate(node.index, scope);
      if (typeof index !== 'number') return member(node.object, display(index), scope);
      const target = evaluate(node.object, scope);
      return (Array.isArray(target) ? target : typeof target === 'string' ? [...target] : [])[index] ?? null;
    }
    case 'call':
      return called(node.callee, node.args, scope);
    case 'unary': {
      const value = evaluate(node.value, scope);
      return node.op === '!' ? !truthy(value) : arithmetic('*', value, -1);
    }
    case 'binary': {
      const left = evaluate(node.left, scope);
      if (node.op === '&&') return truthy(left) && truthy(evaluate(node.right, scope));
      if (node.op === '||') return truthy(left) || truthy(evaluate(node.right, scope));
      return operate(node.op, left, evaluate(node.right, scope));
    }
  }
}

function operate(op: string, left: Value, right: Value): Value {
  if (op === '==') return equal(left, right);
  if (op === '!=') return !equal(left, right);
  if (!/[<>]/.test(op)) return arithmetic(op, left, right);
  // what is missing is neither more nor less than anything
  if (isBlank(left) || isBlank(right)) return false;
  const difference = compare(left, right);
  return op === '<'
    ? difference < 0
    : op === '>'
      ? difference > 0
      : op === '<='
        ? difference <= 0
        : difference >= 0;
}

function named(name: string, { entry, program, names }: Scope): Value {
  if (names && Object.hasOwn(names, name)) return names[name]!;
  if (name === 'file') return entry?.value ?? null;
  if (name === 'note') return { object: entry?.properties() ?? {} };
  // the page a base is on stands for its file, so it can be looked for in a list of links
  if (name === 'this') return program.self?.value ?? null;
  return entry?.property(name) ?? null;
}

function member(object: Expr, name: string, scope: Scope): Value {
  const { entry, program, names } = scope;
  if (object.type === 'name' && !(names && Object.hasOwn(names, object.name)))
    switch (object.name) {
      case 'note':
        return entry?.property(name) ?? null;
      case 'file':
        return entry?.field(name) ?? null;
      case 'formula':
        return formula(name, scope);
      case 'this':
        if (name === 'file') return program.self?.value ?? null;
        if (name === 'note') return { object: program.self?.properties() ?? {} };
        return program.self?.property(name) ?? null;
    }
  return field(evaluate(object, scope), name, program.vault);
}

const LENGTHS: Record<string, number> = {
  millisecond: 1,
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: DAY,
  week: 7 * DAY,
  month: MONTH_DAYS * DAY,
  year: 12 * MONTH_DAYS * DAY,
};

function field(target: Value, name: string, vault: Vault): Value {
  if (isProblem(target)) return target;
  if (isObject(target)) {
    const key = findKey(target.object, name);
    return key === undefined ? null : target.object[key]!;
  }
  if (name === 'length') return Array.isArray(target) ? target.length : display(target).length;
  if (isFile(target) || isLink(target)) return vault.meant(target)?.field(name) ?? null;
  if (isDuration(target)) {
    const unit = LENGTHS[name.replace(/s$/, '')];
    return unit ? durationMs(target) / unit : null;
  }
  const time = toDate(target);
  if (time === null) return null;
  const date = new Date(time);
  switch (name) {
    case 'year':
      return date.getFullYear();
    case 'month':
      return date.getMonth() + 1;
    case 'day':
      return date.getDate();
    case 'hour':
      return date.getHours();
    case 'minute':
      return date.getMinutes();
    case 'second':
      return date.getSeconds();
    case 'millisecond':
      return date.getMilliseconds();
    default:
      return null;
  }
}

function arithmetic(op: string, left: Value, right: Value): Value {
  if (isProblem(left)) return left;
  if (isProblem(right)) return right;
  if (op === '+' || op === '-') {
    const way = op === '+' ? 1 : -1;
    const [from, to] = [toDate(left), toDate(right)];
    // how long it is from one date to another
    if (op === '-' && from !== null && to !== null && (isDate(left) || isDate(right)))
      return { duration: from - to, months: 0 };
    const by = lengthOf(right);
    if (isDate(left) && by) return { date: moveDate(left.date, by, way) };
    if (isDate(right) && op === '+' && isDuration(left)) return { date: moveDate(right.date, left, 1) };
    if (isDuration(left) && by)
      return { duration: left.duration + way * by.duration, months: left.months + way * by.months };
  }
  if (op === '+') {
    if (Array.isArray(left) && Array.isArray(right)) return [...left, ...right];
    const words = (value: Value) =>
      value !== null && Number.isNaN(typeof value === 'string' ? NaN : toNumber(value));
    if (words(left) || words(right)) return display(left) + display(right);
  }
  if (isBlank(left) || isBlank(right)) return null;
  if (isDuration(left) && typeof right === 'number' && (op === '*' || op === '/')) {
    if (op === '/' && right === 0) return null;
    // dates used to be milliseconds apart, and are still divided by how many a day has to get days
    if (op === '/' && Math.abs(right) >= 1000) return durationMs(left) / right;
    const times = op === '*' ? right : 1 / right;
    return { duration: left.duration * times, months: left.months * times };
  }
  const a = toNumber(left);
  const b = toNumber(right);
  const result = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b;
  return Number.isFinite(result) ? result : null;
}

// what a date can be moved by: a length of time, words such as "2 weeks", or milliseconds
function lengthOf(value: Value): { duration: number; months: number } | null {
  if (isDuration(value)) return value;
  if (typeof value === 'number') return { duration: value, months: 0 };
  return typeof value === 'string' ? parseDuration(value) : null;
}

const midnight = (time: number): Value => ({ date: new Date(time).setHours(0, 0, 0, 0) });

const words = (value: Value | undefined): string => display(value ?? null);

// the numbers, dates or lists of them given to min() and max()
const given = (args: Value[]): Value[] =>
  args.flatMap((value) => (Array.isArray(value) ? value : [value])).filter((value) => !isBlank(value));

const FUNCTIONS: Record<string, (args: Value[], scope: Scope) => Value> = {
  now: (_, { program }) => ({ date: program.now }),
  today: (_, { program }) => midnight(program.now),
  date: ([value = null]) => {
    const time = typeof value === 'number' ? value : toDate(value);
    return time === null ? null : { date: time };
  },
  duration: ([value = null]) => lengthOf(value),
  // 12 kg is 12
  number: ([value = null]) => {
    const number = typeof value === 'string' ? parseFloat(value) : toNumber(value);
    return Number.isFinite(number) ? number : null;
  },
  min: (args) =>
    given(args).reduce<Value>((low, value) => (low === null || compare(value, low) < 0 ? value : low), null),
  max: (args) =>
    given(args).reduce<Value>(
      (high, value) => (high === null || compare(value, high) > 0 ? value : high),
      null,
    ),
  list: (args) => {
    if (args.length > 1) return args;
    const [value = null] = args;
    return Array.isArray(value) ? value : value === null ? [] : [value];
  },
  link: ([target = null, shown = null], { program }) => linkTo(target, shown, program.vault),
  file: ([value = null], { program }) => program.vault.meant(value)?.value ?? null,
  image: ([value = null]) => (isBlank(value) ? null : { image: value }),
  icon: ([value]) => (words(value) ? { icon: words(value) } : null),
  html: ([value]) => ({ html: words(value) }),
  escapeHTML: ([value]) =>
    words(value).replace(
      /[&<>"']/g,
      (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
    ),
  random: (_, { entry, program }) => program.random(entry),
};

function linkTo(target: Value, shown: Value, vault: Vault): Value {
  if (isBlank(target)) return null;
  // a picture or an icon can be what is clicked
  const drawn =
    shown !== null && typeof shown === 'object' && ('icon' in shown || 'image' in shown) ? { shown } : {};
  const label = display(shown);
  if (isUrl(target)) return { ...target, ...(label ? { label } : {}), ...drawn };
  if (isLink(target)) return { ...target, ...(label ? { link: label } : {}), ...drawn };
  if (isFile(target)) {
    const link = vault.at(target)?.link(label);
    return link ? { ...(link as object as Extract<Value, { link: string }>), ...drawn } : null;
  }
  const text = display(target).trim();
  if (/^[a-z][\w+.-]*:\S/i.test(text)) return { url: text, label: label || text, ...drawn };
  const inner = /^!?\[\[([^[\]]+)\]\]$/.exec(text)?.[1] ?? text;
  return { ...(vault.link(inner, label) as Extract<Value, { link: string }>), ...drawn };
}

function called(callee: Expr, args: Expr[], scope: Scope): Value {
  if (callee.type === 'name') {
    // only the side that is asked for is worked out
    if (callee.name === 'if') {
      const [condition, yes, no] = args;
      const chosen = condition && truthy(evaluate(condition, scope)) ? yes : no;
      return chosen ? evaluate(chosen, scope) : null;
    }
    if (!Object.hasOwn(FUNCTIONS, callee.name)) throw new BaseError('function', { name: callee.name });
    return FUNCTIONS[callee.name]!(
      args.map((arg) => evaluate(arg, scope)),
      scope,
    );
  }
  if (callee.type !== 'member') throw new BaseError('call');
  const target = evaluate(callee.object, scope);
  if (isProblem(target)) return target;
  const { name } = callee;
  if (name === 'filter' || name === 'map' || name === 'reduce') {
    const items = Array.isArray(target) ? target : target === null ? [] : [target];
    const [each, first] = args;
    const work = (value: Value, index: number, acc?: Value) =>
      each
        ? evaluate(each, {
            ...scope,
            names: { ...scope.names, value, index, ...(acc !== undefined ? { acc } : {}) },
          })
        : value;
    if (name === 'filter') return items.filter((value, index) => truthy(work(value, index)));
    if (name === 'map') return items.map((value, index) => work(value, index));
    return items.reduce<Value>(
      (acc, value, index) => work(value, index, acc),
      first ? evaluate(first, scope) : null,
    );
  }
  const method = Object.hasOwn(METHODS, name) ? METHODS[name] : undefined;
  if (!method) throw new BaseError('method', { name });
  return method(
    target,
    args.map((arg) => evaluate(arg, scope)),
    scope,
  );
}

type Method = (target: Value, args: Value[], scope: Scope) => Value;

// a list holds a whole entry, a text a part of it, and neither minds the case
function contains(target: Value, wanted: Value): boolean {
  const said = display(wanted).toLowerCase();
  if (Array.isArray(target))
    return target.some(
      (item) => equal(item, wanted) || (typeof item === 'string' && item.toLowerCase() === said),
    );
  if (target === null) return false;
  const text = isLink(target) ? `${target.link}\n${target.target}` : display(target);
  return text.toLowerCase().includes(said);
}

// a page without the property has no text to change and no number to round
const ofText =
  (change: (text: string, args: Value[]) => Value): Method =>
  (target, args) =>
    target === null ? null : change(display(target), args);
const ofNumber =
  (change: (value: number, args: Value[]) => Value): Method =>
  (target, args) => {
    const value = toNumber(target);
    return Number.isNaN(value) ? null : change(value, args);
  };
const ofList =
  (change: (items: Value[], args: Value[]) => Value): Method =>
  (target, args) =>
    target === null ? null : change(Array.isArray(target) ? target : [target], args);
const ofDate =
  (change: (time: number, args: Value[], scope: Scope) => Value): Method =>
  (target, args, scope) => {
    const time = toDate(target);
    return time === null ? null : change(time, args, scope);
  };
const ofFile =
  (ask: (entry: Entry, args: Value[], scope: Scope) => Value, missing: Value): Method =>
  (target, args, scope) => {
    const entry = scope.program.vault.meant(target);
    return entry ? ask(entry, args, scope) : missing;
  };

const flat = (items: Value[]): Value[] =>
  items.flatMap((item) => (Array.isArray(item) ? flat(item) : [item]));

const LONGEST = 10_000;
const count = (value: Value | undefined, otherwise = 0) => {
  const number = toNumber(value ?? null);
  return Number.isNaN(number) ? otherwise : Math.trunc(number);
};
const until = (value: Value | undefined) =>
  value === undefined || value === null ? undefined : count(value);

const leadsTo: Method = ofFile((entry, [other = null], { program }) => {
  const place = program.vault.meant(other);
  if (place) return entry.linksTo(place.place);
  const target = isLink(other) ? other.target : display(other).replace(/^!?\[\[|\]\]$/g, '');
  return entry.linksTo({ target });
}, false);

const METHODS: Record<string, Method> = {
  isTruthy: (target) => truthy(target),
  isEmpty: (target) => isBlank(target),
  isType: (target, [name]) => {
    const wanted = words(name).toLowerCase();
    const kind = kindOf(target);
    if (kind === 'pattern') return wanted === 'regexp';
    return kind === wanted || (wanted === 'string' && (isTag(target) || isUrl(target)));
  },
  toString: (target: Value) => display(target),

  contains: (target, [wanted = null]) => contains(target, wanted),
  containsAny: (target, args) => args.some((wanted) => contains(target, wanted)),
  containsAll: (target, args) => args.every((wanted) => contains(target, wanted)),
  startsWith: (target, [start]) =>
    target !== null && display(target).toLowerCase().startsWith(words(start).toLowerCase()),
  endsWith: (target, [end]) =>
    target !== null && display(target).toLowerCase().endsWith(words(end).toLowerCase()),
  matches: (target, [text]) => isPattern(target) && words(text).search(target.pattern) !== -1,

  lower: ofText((text) => text.toLowerCase()),
  upper: ofText((text) => text.toUpperCase()),
  title: ofText((text) =>
    text.replace(
      /(^|[^\p{L}\p{N}'’])(\p{L})/gu,
      (_, before: string, letter: string) => before + letter.toUpperCase(),
    ),
  ),
  trim: ofText((text) => text.trim()),
  repeat: ofText((text, [times]) =>
    text.repeat(Math.max(0, Math.min(count(times), Math.floor(LONGEST / Math.max(1, text.length))))),
  ),
  replace: ofText((text, [pattern = null, by]) => {
    if (isPattern(pattern)) return text.replace(pattern.pattern, words(by));
    return display(pattern) ? text.split(display(pattern)).join(words(by)) : text;
  }),
  split: ofText((text, [by = null, most]) =>
    text.split(isPattern(by) ? by.pattern : display(by)).slice(0, until(most)),
  ),

  slice: (target, [from, to]) =>
    target === null
      ? null
      : Array.isArray(target)
        ? target.slice(count(from), until(to))
        : display(target).slice(count(from), until(to)),
  reverse: (target) =>
    target === null
      ? null
      : Array.isArray(target)
        ? [...target].reverse()
        : [...display(target)].reverse().join(''),
  join: ofList((items, [by]) => items.map((item) => display(item)).join(by === undefined ? ', ' : words(by))),
  flat: ofList((items) => flat(items)),
  sort: ofList((items) => [...items].sort(compare)),
  unique: ofList((items) => {
    const seen = new Set<string>();
    return items.filter((item) => !seen.has(identity(item)) && seen.add(identity(item)));
  }),
  mean: ofList(TOTALS.Average),
  average: ofList(TOTALS.Average),
  sum: ofList(TOTALS.Sum),
  min: ofList(TOTALS.Min),
  max: ofList(TOTALS.Max),
  range: ofList(TOTALS.Range),
  median: ofList(TOTALS.Median),
  stddev: ofList(TOTALS.Stddev),
  earliest: ofList(TOTALS.Earliest),
  latest: ofList(TOTALS.Latest),

  abs: ofNumber((value) => Math.abs(value)),
  ceil: ofNumber((value) => Math.ceil(value)),
  floor: ofNumber((value) => Math.floor(value)),
  round: ofNumber((value, [places]) => {
    const factor = 10 ** Math.max(-15, Math.min(15, count(places)));
    return Math.round(value * factor) / factor;
  }),
  toFixed: ofNumber((value, [places]) => value.toFixed(Math.max(0, Math.min(20, count(places))))),

  date: ofDate((time) => midnight(time)),
  time: ofDate((time, _, { program }) => formatDate(time, 'HH:mm:ss', program.locale)),
  format: (target, [pattern], { program }) => {
    const time = toDate(target);
    if (time === null) return target === null ? null : display(target);
    return words(pattern) ? formatDate(time, words(pattern), program.locale) : dateText(time);
  },
  relative: ofDate((time, _, { program }) => relativeDate(time, program.now, program.locale)),

  keys: (target) => (isObject(target) ? Object.keys(target.object) : null),
  values: (target) => (isObject(target) ? Object.values(target.object) : null),

  asFile: ofFile((entry) => entry.value, null),
  asLink: ofFile((entry, [shown = null], { program }) => linkTo(entry.value, shown, program.vault), null),
  linksTo: leadsTo,
  hasLink: leadsTo,
  hasProperty: ofFile((entry, [name]) => entry.hasProperty(words(name)), false),
  hasTag: ofFile((entry, tags) => given(tags).some((tag) => entry.hasTag(display(tag))), false),
  inFolder: ofFile((entry, [folder]) => entry.inFolder(words(folder)), false),
};
