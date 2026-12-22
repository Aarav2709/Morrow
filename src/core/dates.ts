// the values of a date property. a day is yyyy-mm-dd, a day and a time yyyy-mm-ddThh:mm, the way obsidian writes
// a date and a date and time, and a range is two of them with a slash between, the way iso 8601 writes an
// interval, such as 2026-01-05T09:00/2026-01-05T10:30. the value stays one line of text in the row's file
import { dateKey, parseDateKey } from './daily';
import type { PropDef, PropValue } from './model';

export interface DateValue {
  // yyyy-mm-dd
  start: string;
  // hh:mm, null for the whole day
  startTime: string | null;
  // the day the range runs to, null for a single date
  end: string | null;
  endTime: string | null;
}

// how a date property's dates read: the ones the app's own setting offers, and a pattern of its own
export const DATE_STYLES = ['short', 'full', 'relative', 'mdy', 'dmy', 'ymd', 'custom'] as const;
export type DateStyle = (typeof DATE_STYLES)[number];
export const TIME_STYLES = ['12h', '24h'] as const;
export type TimeStyle = (typeof TIME_STYLES)[number];
// the furthest ahead a reminder can be, a year in minutes, and how many one property keeps
export const MAX_REMIND_MINUTES = 525_600;
export const MAX_REMINDS = 10;

// seconds are read but never written, as obsidian and most apps leave them out. a time with a zone, such as
// 2026-01-05T09:00Z, isn't one, as the time it shows would not be the one written
const PART = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?)?$/;

function parsePart(text: string): { day: string; time: string | null } | null {
  const match = PART.exec(text.trim());
  if (!match || !parseDateKey(match[1]!)) return null;
  // a day that doesn't exist, such as 2026-02-31, is not a date
  if (dateKey(parseDateKey(match[1]!)!) !== match[1]) return null;
  return { day: match[1]!, time: match[2] ? `${match[2]}:${match[3]}` : null };
}

export function parseDateValue(value: unknown): DateValue | null {
  if (typeof value !== 'string') return null;
  const parts = value.trim().split('/');
  if (parts.length > 2) return null;
  const start = parsePart(parts[0]!);
  if (!start) return null;
  if (parts.length === 1) return { start: start.day, startTime: start.time, end: null, endTime: null };
  const end = parsePart(parts[1]!);
  if (!end) return null;
  return { start: start.day, startTime: start.time, end: end.day, endTime: end.time };
}

export function isDateValue(value: unknown): boolean {
  return parseDateValue(value) !== null;
}

// the value as it is written, the end left out when it is the start again
export function formatDateValue(value: DateValue): string {
  const part = (day: string, time: string | null) => (time ? `${day}T${time}` : day);
  const start = part(value.start, value.startTime);
  if (!value.end || (value.end === value.start && value.endTime === value.startTime)) return start;
  return `${start}/${part(value.end, value.endTime)}`;
}

// the day a value starts on, and the day it ends on, its start for a single date
export function dateStart(value: unknown): string | null {
  return parseDateValue(value)?.start ?? null;
}
export function dateEnd(value: unknown): string | null {
  const parsed = parseDateValue(value);
  if (!parsed) return null;
  return parsed.end && parsed.end > parsed.start ? parsed.end : parsed.start;
}

// every day a value covers, for a calendar to show it on each, from the day given when it starts earlier, so a
// range begun months before the month shown still shows on its days. a range very long is cut short
export function dateDays(value: unknown, limit = 366, from?: string | null): string[] {
  const start = dateStart(value);
  const end = dateEnd(value);
  if (!start || !end) return [];
  const first = from && parseDateKey(from) && from > start ? from : start;
  if (first > end) return [];
  const days: string[] = [];
  const day = parseDateKey(first)!;
  for (let step = 0; step < limit; step++) {
    const key = dateKey(new Date(day.getFullYear(), day.getMonth(), day.getDate() + step));
    days.push(key);
    if (key >= end) break;
  }
  return days;
}

// what a value sorts by, so a date and a time on the same day sort after the day alone and a range by its start
export function dateSortKey(value: unknown): string {
  const parsed = parseDateValue(value);
  if (!parsed) return typeof value === 'string' ? value : '';
  return formatDateValue({ ...parsed, startTime: parsed.startTime ?? '', end: null, endTime: null });
}

function addDays(key: string, days: number): string {
  const day = parseDateKey(key)!;
  return dateKey(new Date(day.getFullYear(), day.getMonth(), day.getDate() + days));
}

function daysBetween(from: string, to: string): number {
  const [a, b] = [parseDateKey(from)!, parseDateKey(to)!];
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86_400_000,
  );
}

// the value moved to another day, keeping its times and how many days it runs for, as when a row is dragged to
// another day of a calendar. from is the day of it that was picked up, its start when not given
export function moveDateValue(value: unknown, day: string, from?: string | null): string {
  const parsed = parseDateValue(value);
  if (!parsed || !parseDateKey(day)) return day;
  const shift = daysBetween(from && parseDateKey(from) ? from : parsed.start, day);
  return formatDateValue({
    ...parsed,
    start: addDays(parsed.start, shift),
    end: parsed.end ? addDays(parsed.end, shift) : null,
  });
}

// the value with new days for its start and its end, keeping its times, as when a timeline's bar is stretched.
// a single date stays one when its end is its start
export function withDateDays(value: unknown, start: string, end: string): string {
  const parsed = parseDateValue(value) ?? { start, startTime: null, end: null, endTime: null };
  const last = end < start ? start : end;
  if (!parsed.end && last === start) return formatDateValue({ ...parsed, start });
  return formatDateValue({
    start,
    startTime: parsed.startTime,
    end: last,
    endTime: parsed.endTime ?? (parsed.startTime && last !== start ? parsed.startTime : null),
  });
}

// a time with a zone, such as 2026-01-05T09:00Z, the way hugo and most scripts write one, as this computer's
// clock shows that moment. midnight is how they write a whole day, so it stays the day that is written
const ZONED = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s?(Z|[+-]\d{2}:?\d{2})$/i;

function zonedHere(text: string): string | null {
  const match = ZONED.exec(text);
  if (!match || !isDateValue(`${match[1]}T${match[2]}`)) return null;
  if (/^[0:.]+$/.test(match[2]!)) return match[1]!;
  const zone = match[3]!.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const at = new Date(`${match[1]}T${match[2]}${zone}`);
  if (Number.isNaN(at.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dateKey(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

// a date as written in a row's file, kept as it is when it is one, so a time or a range written in another app
// is never cut off. null when it isn't one, and the text then stays where it is in the file
export function readDateText(raw: unknown): string | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return isDateValue(text) ? text : zonedHere(text);
}

// a date written some other way, as in a csv from a spreadsheet or from notion: January 5, 2026 2:30 PM, or
// two of them with an arrow between for a range
export function parseLooseDate(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const exact = readDateText(text);
  if (exact) return exact;
  const sides = text.split(/\s*(?:→|->)\s*/);
  if (sides.length > 2) return null;
  const parsed = sides.map((side): { day: string; time: string | null } | null => {
    const at = Date.parse(side);
    if (Number.isNaN(at)) return null;
    const date = new Date(at);
    const pad = (n: number) => String(n).padStart(2, '0');
    // a date alone is read as midnight, a time of day is kept when one was written
    const timed = /\d:\d{2}/.test(side);
    return { day: dateKey(date), time: timed ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : null };
  });
  if (parsed.some((part) => part === null)) return null;
  const [start, end] = parsed as Array<{ day: string; time: string | null }>;
  return formatDateValue({
    start: start!.day,
    startTime: start!.time,
    end: end?.day ?? null,
    endTime: end?.time ?? null,
  });
}

// what a property keeps of a date's reminders: whole minutes before, each once, in order
export function cleanReminds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const minutes = raw
    .filter((item): item is number => typeof item === 'number' && Number.isInteger(item))
    .filter((item) => item >= 0 && item <= MAX_REMIND_MINUTES);
  return [...new Set(minutes)].sort((a, b) => a - b).slice(0, MAX_REMINDS);
}

// a time zone name such as Europe/Lisbon or UTC, checked by its shape since core can't ask for the list
export function validZoneName(raw: unknown): raw is string {
  return (
    typeof raw === 'string' && raw.length <= 64 && /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(raw)
  );
}

// the moments a row's date property reminds at, worked out in the property's time zone or the one given. a date
// without a time reminds from 9:00 on its day, the way a task does
export function remindMoments(
  prop: PropDef,
  value: PropValue | undefined,
  moment: (
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    zone: string | null,
  ) => number,
  zone: string | null,
): number[] {
  if (prop.type !== 'date' || !prop.remind?.length) return [];
  const parsed = parseDateValue(value);
  if (!parsed) return [];
  const day = parseDateKey(parsed.start)!;
  const [hour, minute] = (parsed.startTime ?? '09:00').split(':').map(Number);
  const start = moment(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    hour!,
    minute!,
    prop.timeZone ?? zone,
  );
  return prop.remind.map((minutes) => start - minutes * 60_000);
}

// when a value is over: the end of its last day, or its end time
export function dateOver(
  prop: PropDef,
  value: PropValue | undefined,
  moment: (
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    zone: string | null,
  ) => number,
  zone: string | null,
): number | null {
  const parsed = parseDateValue(value);
  if (!parsed) return null;
  const last = dateEnd(value)!;
  const day = parseDateKey(last)!;
  const time = parsed.end ? parsed.endTime : parsed.startTime;
  const [hour, minute] = (time ?? '23:59').split(':').map(Number);
  return moment(day.getFullYear(), day.getMonth(), day.getDate(), hour!, minute!, prop.timeZone ?? zone);
}

// a stretch of days counted from today, written past 2 week, this month or next 10 day, which is how a filter
// keeps it
export const RELATIVE_WAYS = ['past', 'this', 'next'] as const;
export const RELATIVE_UNITS = ['day', 'week', 'month', 'year'] as const;
export interface RelativeDays {
  way: (typeof RELATIVE_WAYS)[number];
  count: number;
  unit: (typeof RELATIVE_UNITS)[number];
}
export function parseRelativeDays(value: unknown): RelativeDays | null {
  const match = /^(past|this|next)(?: (\d{1,4}))? (day|week|month|year)$/.exec(String(value ?? ''));
  if (!match) return null;
  return {
    way: match[1] as RelativeDays['way'],
    count: Math.max(1, Number(match[2] ?? 1)),
    unit: match[3] as RelativeDays['unit'],
  };
}
export function formatRelativeDays({ way, count, unit }: RelativeDays): string {
  return way === 'this' ? `this ${unit}` : `${way} ${count} ${unit}`;
}

// the day a week starts on in settings. the app sets it, core has no settings of its own
let weekStart = (): number => 1;
export function setWeekStart(read: () => number): void {
  weekStart = read;
}

// the first and last day of it, today among them
export function relativeRange({ way, count, unit }: RelativeDays, today = new Date()): [string, string] {
  const [year, month, day] = [today.getFullYear(), today.getMonth(), today.getDate()];
  const key = (y: number, m: number, d: number) => dateKey(new Date(y, m, d));
  if (way === 'this') {
    if (unit === 'year') return [key(year, 0, 1), key(year, 11, 31)];
    if (unit === 'month') return [key(year, month, 1), key(year, month + 1, 0)];
    if (unit === 'day') return [key(year, month, day), key(year, month, day)];
    const first = day - ((today.getDay() - weekStart() + 7) % 7);
    return [key(year, month, first), key(year, month, first + 6)];
  }
  const by = way === 'past' ? -count : count;
  const months = unit === 'month' ? by : unit === 'year' ? by * 12 : 0;
  const days = unit === 'day' ? by : unit === 'week' ? by * 7 : 0;
  // a month from the 31st of january is the last day of february rather than a day in march
  const last = new Date(year, month + months + 1, 0).getDate();
  const other = key(year, month + months, months ? Math.min(day, last) : day + days);
  const now = key(year, month, day);
  return way === 'past' ? [other, now] : [now, other];
}
