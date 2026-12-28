// what a base works with: texts, numbers and dates, and also lengths of time, links, files, tags and pictures
import type { PageId } from '../model';
import { fileName } from '../database';
import type { BaseError } from './expression';

// where a link leads or which file is meant: a page, or another file of the vault by its path
export interface Place {
  page?: PageId;
  path?: string;
}

export type Value =
  | null
  | string
  | number
  | boolean
  | Value[]
  | { date: number }
  // months have no length of their own, so they are counted apart from the milliseconds
  | { duration: number; months: number }
  // link is what it says, target how it was written, shown a picture or icon to click instead of words
  | ({ link: string; target: string; shown?: Value } & Place)
  | ({ file: string } & Place)
  | { url: string; label: string; shown?: Value }
  | { tag: string }
  | { image: Value }
  | { icon: string }
  | { html: string }
  | { pattern: RegExp }
  | { object: Record<string, Value> }
  // a formula that could not be worked out
  | { problem: BaseError };

type Tagged = Exclude<Value, null | string | number | boolean | Value[]>;

export type Kind =
  | 'null'
  | 'string'
  | 'number'
  | 'boolean'
  | 'list'
  | 'date'
  | 'duration'
  | 'link'
  | 'file'
  | 'url'
  | 'tag'
  | 'image'
  | 'icon'
  | 'html'
  | 'pattern'
  | 'object'
  | 'problem';

export function kindOf(value: Value): Kind {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'list';
  if (typeof value !== 'object') return typeof value as 'string' | 'number' | 'boolean';
  // a link and a file have more than one key, what they are comes first
  return Object.keys(value)[0] as Kind;
}

const is =
  <K extends string>(key: K) =>
  (value: Value): value is Extract<Tagged, Record<K, unknown>> =>
    value !== null && typeof value === 'object' && !Array.isArray(value) && key in value;

export const isDate = is('date');
export const isDuration = is('duration');
export const isLink = is('link');
export const isFile = is('file');
export const isUrl = is('url');
export const isTag = is('tag');
export const isImage = is('image');
export const isPattern = is('pattern');
export const isObject = is('object');
export const isProblem = is('problem');

// ---- dates and lengths of time

export const DAY = 86_400_000;
export const MONTH_DAYS = 146_097 / 4800;
const UNITS: Record<string, { ms?: number; months?: number }> = {
  ms: { ms: 1 },
  millisecond: { ms: 1 },
  s: { ms: 1000 },
  second: { ms: 1000 },
  m: { ms: 60_000 },
  minute: { ms: 60_000 },
  h: { ms: 3_600_000 },
  hour: { ms: 3_600_000 },
  d: { ms: DAY },
  day: { ms: DAY },
  w: { ms: 7 * DAY },
  week: { ms: 7 * DAY },
  M: { months: 1 },
  month: { months: 1 },
  y: { months: 12 },
  year: { months: 12 },
};

// "1 week", "3d", "2 months", "1d 12h"
export function parseDuration(text: string): Extract<Tagged, { duration: number }> | null {
  const result = { duration: 0, months: 0 };
  let rest = text.trim();
  if (!rest) return null;
  while (rest) {
    const part = /^([-+]?\d+(?:\.\d+)?)\s*([a-zA-Z]+)[\s,]*/.exec(rest);
    const word = part?.[2] ?? '';
    // M is a month and m a minute, longer words are read whatever their case and with or without an s
    const unit = UNITS[word] ?? (word.length > 1 ? UNITS[word.toLowerCase().replace(/s$/, '')] : undefined);
    if (!part || !unit) return null;
    result.duration += Number(part[1]) * (unit.ms ?? 0);
    result.months += Number(part[1]) * (unit.months ?? 0);
    rest = rest.slice(part[0].length);
  }
  return result;
}

export const durationMs = (value: { duration: number; months: number }): number =>
  value.duration + value.months * MONTH_DAYS * DAY;

// a date moved by a length of time. a month on from 31 January is the last day of February
export function moveDate(time: number, by: { duration: number; months: number }, way: 1 | -1): number {
  const date = new Date(time);
  const whole = Math.trunc(by.months);
  if (whole) {
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + way * whole);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  }
  let left = by.duration + (by.months - whole) * MONTH_DAYS * DAY;
  // whole days keep the time of day, also over a change of the clocks
  const days = Math.trunc(left / DAY);
  if (days) {
    date.setDate(date.getDate() + way * days);
    left -= days * DAY;
  }
  return date.getTime() + way * left;
}

const WRITTEN_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i;

// a date as it is written in frontmatter, of a range of days the first
export function readDate(text: string): number | null {
  const match = WRITTEN_DATE.exec(text.trim().split('/')[0]!.trim());
  if (!match) return null;
  const [, year, month, day, hour = '0', minute = '0', second = '0', part = '0', zone] = match;
  const numbers = [year, month, day, hour, minute, second].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const at = new Date(numbers[0], numbers[1] - 1, ...(numbers.slice(2) as [number, number, number, number]));
  // the 31st of February is not a day
  if (at.getMonth() !== numbers[1] - 1 || at.getDate() !== numbers[2]) return null;
  at.setMilliseconds(Number(part.padEnd(3, '0')));
  if (!zone) return at.getTime();
  const offset = /^z$/i.test(zone)
    ? 0
    : Number(`${zone[0]}1`) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  return at.getTime() - at.getTimezoneOffset() * 60_000 - offset * 60_000;
}

export function toDate(value: Value): number | null {
  if (isDate(value)) return value.date;
  return typeof value === 'string' ? readDate(value) : null;
}

const pad = (n: number, length = 2) => String(n).padStart(length, '0');

export function dateText(time: number): string {
  const date = new Date(time);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getHours() || date.getMinutes()
    ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : day;
}

const names = new Map<string, Intl.DateTimeFormat>();
function named(date: Date, locale: string, part: 'month' | 'weekday', options: Intl.DateTimeFormatOptions) {
  const key = `${locale} ${JSON.stringify(options)}`;
  const format = names.get(key) ?? new Intl.DateTimeFormat(locale, options);
  names.set(key, format);
  return format.formatToParts(date).find((item) => item.type === part)?.value ?? '';
}

function ordinal(n: number, locale: string): string {
  if (!locale.startsWith('en')) return String(n);
  return `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

// the week a day is in and the year that week belongs to, weeks starting on Monday
function isoWeek(date: Date): { week: number; year: number } {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  return { week: Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7), year };
}

const TOKENS =
  /\[([^\]]*)\]|YYYY|YY|Qo|Q|MMMM|MMM|Mo|MM|M|DDDD|DDD|Do|DD|D|dddd|ddd|dd|do|d|E|GGGG|GG|WW|W|ww|w|HH|H|hh|h|mm|m|ss|s|SSS|SS|S|A|a|ZZ|Z|X|x|LTS|LT|LLLL|LLL|LL|L/g;

// a date written the way a moment.js pattern asks, with the names of the reader's language
export function formatDate(time: number, pattern: string, locale: string): string {
  const date = new Date(time);
  const hour = date.getHours();
  const zone = (between: string) => {
    const minutes = -date.getTimezoneOffset();
    const size = Math.abs(minutes);
    return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}${between}${pad(size % 60)}`;
  };
  const whole = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(date);
  // in some languages a month is spelled another way next to its day
  const beside = /D/.test(pattern.replace(/\[[^\]]*\]/g, '')) ? ({ day: 'numeric' } as const) : {};
  const dayOfYear =
    Math.round(
      (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 1)) /
        DAY,
    ) + 1;
  const tokens: Record<string, () => string> = {
    YYYY: () => pad(date.getFullYear(), 4),
    YY: () => pad(date.getFullYear(), 4).slice(-2),
    Q: () => String(Math.floor(date.getMonth() / 3) + 1),
    Qo: () => ordinal(Math.floor(date.getMonth() / 3) + 1, locale),
    MMMM: () => named(date, locale, 'month', { month: 'long', ...beside }),
    MMM: () => named(date, locale, 'month', { month: 'short', ...beside }).replace(/\.$/, ''),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    Mo: () => ordinal(date.getMonth() + 1, locale),
    DDDD: () => pad(dayOfYear, 3),
    DDD: () => String(dayOfYear),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    Do: () => ordinal(date.getDate(), locale),
    dddd: () => named(date, locale, 'weekday', { weekday: 'long' }),
    ddd: () => named(date, locale, 'weekday', { weekday: 'short' }).replace(/\.$/, ''),
    dd: () => [...named(date, locale, 'weekday', { weekday: 'short' })].slice(0, 2).join(''),
    d: () => String(date.getDay()),
    do: () => ordinal(date.getDay(), locale),
    E: () => String(date.getDay() || 7),
    GGGG: () => pad(isoWeek(date).year, 4),
    GG: () => pad(isoWeek(date).year, 4).slice(-2),
    WW: () => pad(isoWeek(date).week),
    W: () => String(isoWeek(date).week),
    ww: () => pad(isoWeek(date).week),
    w: () => String(isoWeek(date).week),
    HH: () => pad(hour),
    H: () => String(hour),
    hh: () => pad(hour % 12 || 12),
    h: () => String(hour % 12 || 12),
    mm: () => pad(date.getMinutes()),
    m: () => String(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
    s: () => String(date.getSeconds()),
    SSS: () => pad(date.getMilliseconds(), 3),
    SS: () => pad(date.getMilliseconds(), 3).slice(0, 2),
    S: () => pad(date.getMilliseconds(), 3).slice(0, 1),
    A: () => (hour < 12 ? 'AM' : 'PM'),
    a: () => (hour < 12 ? 'am' : 'pm'),
    Z: () => zone(':'),
    ZZ: () => zone(''),
    X: () => String(Math.floor(time / 1000)),
    x: () => String(time),
    LT: () => whole({ timeStyle: 'short' }),
    LTS: () => whole({ timeStyle: 'medium' }),
    L: () => whole({ year: 'numeric', month: '2-digit', day: '2-digit' }),
    LL: () => whole({ dateStyle: 'long' }),
    LLL: () => whole({ dateStyle: 'long', timeStyle: 'short' }),
    LLLL: () => whole({ dateStyle: 'full', timeStyle: 'short' }),
  };
  return pattern.replace(TOKENS, (token: string, literal: string | undefined) =>
    literal !== undefined ? literal : (tokens[token]?.() ?? token),
  );
}

const STEPS: Array<[unit: Intl.RelativeTimeFormatUnit, ms: number]> = [
  ['year', 365.25 * DAY],
  ['month', MONTH_DAYS * DAY],
  ['week', 7 * DAY],
  ['day', DAY],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
];

// 3 days ago, in 2 months
export function relativeDate(time: number, now: number, locale: string): string {
  const away = time - now;
  // weeks are left out, the way moment.js counts
  const steps = STEPS.filter(([unit]) => unit !== 'week');
  const [unit, ms] = steps.find(([, size]) => Math.abs(away) >= size * 0.95) ?? steps[steps.length - 1]!;
  const count = Math.round(away / ms);
  return new Intl.RelativeTimeFormat(locale, { numeric: count ? 'always' : 'auto' }).format(count, unit);
}

// 3 days, 1 hour 20 minutes: the two largest parts, which is as exact as anyone reads it
export function durationText(value: { duration: number; months: number }, locale: string): string {
  const total = durationMs(value);
  let left = Math.abs(total);
  const parts: string[] = [];
  for (const [unit, ms] of STEPS) {
    if (parts.length === 2) break;
    const rest = unit === 'second' ? Math.round(left / ms) : Math.floor(left / ms + 1e-6);
    // a part further down than the one after the first says nothing any more
    if (!rest) {
      if (parts.length) break;
      continue;
    }
    parts.push(new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(rest));
    left -= rest * ms;
  }
  const text = parts.join(' ') || new Intl.NumberFormat(locale, { style: 'unit', unit: 'second' }).format(0);
  return total < 0 ? `-${text}` : text;
}

// ---- how a value reads, compares and counts as true

const number = (value: number) =>
  Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);

export function display(value: Value, locale = 'en'): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value))
    return value
      .map((item) => display(item, locale))
      .filter(Boolean)
      .join(', ');
  if (typeof value === 'number') return Number.isNaN(value) ? '' : number(value);
  if (typeof value !== 'object') return String(value);
  if (isDate(value)) return dateText(value.date);
  if (isDuration(value)) return durationText(value, locale);
  if (isLink(value)) return value.link;
  if (isFile(value)) return fileName(value.file).replace(/\.md$/i, '');
  if (isUrl(value)) return value.label;
  if (isTag(value)) return value.tag;
  if (isObject(value))
    return Object.entries(value.object)
      .map(([key, item]) => `${key}: ${display(item, locale)}`)
      .join(', ');
  if ('html' in value) return value.html.replace(/<[^>]*>/g, '');
  if (isPattern(value)) return String(value.pattern);
  return '';
}

export function truthy(value: Value): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value.object).length > 0;
  if (isDuration(value)) return durationMs(value) !== 0;
  if (isProblem(value)) return false;
  return Boolean(value);
}

export function isBlank(value: Value): boolean {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isObject(value)) return Object.keys(value.object).length === 0;
  return isProblem(value) || (typeof value === 'number' && Number.isNaN(value));
}

export function toNumber(value: Value): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return Number(value);
  if (isDate(value)) return value.date;
  if (isDuration(value)) return durationMs(value);
  if (typeof value === 'string') return value.trim() ? Number(value.trim()) : NaN;
  return NaN;
}

// 2 before 10, and A next to a
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const byWords = (a: string, b: string): number => collator.compare(a, b);

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// two links or files are the same when they lead to the same place, one that leads nowhere is what it says
const samePlace = (a: Place & { target?: string }, b: Place & { target?: string }) => {
  if (a.page || b.page) return a.page === b.page;
  if (a.path || b.path) return a.path === b.path;
  return a.target !== undefined && b.target !== undefined && sameText(a.target, b.target);
};

export function compare(a: Value, b: Value): number {
  const blankA = isBlank(a);
  const blankB = isBlank(b);
  if (blankA || blankB) return Number(blankB) - Number(blankA);
  const [dateA, dateB] = [toDate(a), toDate(b)];
  if (dateA !== null && dateB !== null) return dateA - dateB;
  if (isDuration(a) || isDuration(b)) {
    const [lengthA, lengthB] = [a, b].map((value) =>
      typeof value === 'string'
        ? durationMs(parseDuration(value) ?? { duration: NaN, months: 0 })
        : toNumber(value),
    );
    if (!Number.isNaN(lengthA) && !Number.isNaN(lengthB)) return lengthA! - lengthB!;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (typeof a !== 'boolean' && typeof b !== 'boolean') {
    const [numberA, numberB] = [toNumber(a), toNumber(b)];
    if (!Number.isNaN(numberA) && !Number.isNaN(numberB)) return numberA - numberB;
  }
  return byWords(display(a), display(b));
}

export function equal(a: Value, b: Value): boolean {
  if (isBlank(a) && isBlank(b)) return true;
  if (isBlank(a) || isBlank(b)) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, index) => equal(item, b[index]!));
  // a property that holds one value on some pages and a list on others is asked for in the same words
  if (Array.isArray(a)) return a.some((item) => equal(item, b));
  if (Array.isArray(b)) return b.some((item) => equal(a, item));
  const placeA = isLink(a) || isFile(a) ? a : null;
  const placeB = isLink(b) || isFile(b) ? b : null;
  if (placeA && placeB) return samePlace(placeA, placeB);
  // a link and its words, written with the brackets around it or without
  if (placeA || placeB) {
    const [place, other] = placeA ? [placeA, b] : [placeB!, a];
    const words = display(other).replace(/^!?\[\[|\]\]$/g, '');
    return [display(place), 'target' in place ? place.target : (place as { file: string }).file].some(
      (text) => sameText(text, words),
    );
  }
  if (isTag(a) || isTag(b)) {
    const [one, other] = [a, b].map((value) => display(value).replace(/^#/, ''));
    return sameText(one!, other!);
  }
  if (typeof a === 'string' && typeof b === 'string' && toDate(a) === null) return a === b;
  return compare(a, b) === 0;
}

// the same for values that are equal, which tells many of them apart at once and names the group they are in
export function identity(value: Value): string {
  if (isBlank(value)) return '';
  if (Array.isArray(value)) return JSON.stringify(value.map(identity));
  if (isLink(value)) return value.page ?? value.path ?? `[[${value.target.toLowerCase()}]]`;
  if (isFile(value)) return value.page ?? value.path ?? value.file;
  if (isTag(value)) return value.tag.toLowerCase();
  if (isDuration(value)) return `${durationMs(value)} ms`;
  const time = toDate(value);
  return time === null ? display(value) : new Date(time).toISOString();
}
