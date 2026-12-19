// templates that make a new page every day, week or month. a template says how often in its frontmatter,
// next to where the new pages go and the period it last made one for, so the setting travels with the file
import { dateKey } from './daily';
import type { PageId, PageMeta, WorkspaceState } from './model';
import {
  AT_KEY,
  INTO_KEY,
  LAST_KEY,
  listTemplates,
  ON_KEY,
  pageAtPath,
  pagePath,
  RECURRENCE_KEYS,
  REPEAT_KEY,
  templateDatabase,
} from './templates';
import { findKey } from './vault/frontmatter';

export { AT_KEY, INTO_KEY, LAST_KEY, ON_KEY, pageAtPath, pagePath, RECURRENCE_KEYS, REPEAT_KEY };

export const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type Repeat = (typeof REPEATS)[number];

// written in english in the file, like the rest of the frontmatter, so it reads the same in any language
export const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export interface Recurrence {
  repeat: Repeat;
  // the page new pages are made inside, null for the top level
  into: PageId | null;
  // the period the last page was made for, see currentPeriod
  last: string | null;
  // the days of the week a weekly template makes its page on, 0 for sunday. none makes it on the first
  // day of the week morrow is open
  on: number[];
  // the time of day from which the page is made, in minutes after midnight, null from the start of the day
  at: number | null;
}

const valueOf = (page: PageMeta, key: string): unknown => {
  const found = findKey(page.extra, key);
  return found === undefined ? undefined : page.extra[found];
};

// days written as names, short names or numbers, in a list or one line: [monday, thu] or "1, 4"
export function parseWeekdays(raw: unknown): number[] {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : [raw];
  const days = items.flatMap((item) => {
    if (typeof item === 'number') return Number.isInteger(item) && item >= 0 && item <= 7 ? [item % 7] : [];
    if (typeof item !== 'string') return [];
    const word = item.trim().toLowerCase();
    if (/^[0-7]$/.test(word)) return [Number(word) % 7];
    const index =
      word.length >= 2 ? WEEKDAY_NAMES.findIndex((name) => name.startsWith(word.slice(0, 3))) : -1;
    return index >= 0 && WEEKDAY_NAMES[index]!.startsWith(word) ? [index] : [];
  });
  return [...new Set(days)].sort((a, b) => a - b);
}

// a time of day like 09:00, 9:30 or 9am, in minutes after midnight. yaml 1.1 reads 9:00 as the number 540,
// which is the same count of minutes
export function parseTimeOfDay(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isInteger(raw) && raw >= 0 && raw < 24 * 60 ? raw : null;
  if (typeof raw !== 'string') return null;
  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap]\.?m\.?)?$/i.exec(raw.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.[0]?.toLowerCase();
  if (half && (hours < 1 || hours > 12)) return null;
  if (half === 'p' && hours < 12) hours += 12;
  if (half === 'a' && hours === 12) hours = 0;
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

// minutes after midnight written the way the file keeps them, 09:00
export function timeOfDayText(minutes: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function recurrenceOf(state: WorkspaceState, page: PageMeta): Recurrence | null {
  const repeat = String(valueOf(page, REPEAT_KEY) ?? '')
    .trim()
    .toLowerCase();
  if (!(REPEATS as readonly string[]).includes(repeat)) return null;
  const into = valueOf(page, INTO_KEY);
  const last = valueOf(page, LAST_KEY);
  return {
    repeat: repeat as Repeat,
    into: typeof into === 'string' ? pageAtPath(state, into) : null,
    last: last instanceof Date ? last.toISOString().slice(0, 10) : typeof last === 'string' ? last : null,
    on: repeat === 'weekly' ? parseWeekdays(valueOf(page, ON_KEY)) : [],
    at: parseTimeOfDay(valueOf(page, AT_KEY)),
  };
}

// a template for a database makes rows of it, unless it is told to put its pages somewhere else
export function repeatDatabase(
  state: WorkspaceState,
  template: PageMeta,
  recurrence: Recurrence,
): PageId | null {
  const database = templateDatabase(state, template);
  return database && (recurrence.into === null || recurrence.into === database) ? database : null;
}

// names the period a date falls in, null on a day a template does not repeat on
export function periodKey(repeat: Repeat, date: Date): string | null {
  switch (repeat) {
    case 'daily':
      return dateKey(date);
    case 'weekdays':
      return date.getDay() === 0 || date.getDay() === 6 ? null : dateKey(date);
    case 'weekly':
      return dateKey(periodStart('weekly', date));
    case 'monthly':
      return dateKey(date).slice(0, 7);
  }
}

// the first day of the period, weeks start on monday
export function periodStart(repeat: Repeat, date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (repeat === 'weekly') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (repeat === 'monthly') start.setDate(1);
  return start;
}

export interface Period {
  key: string;
  // the day the period starts, the date the new page is named for
  day: Date;
}

// the period now is in, once its page is due: from the time of day on the period's first day, and for a
// weekly template made on some days, the latest of them this week that has come
export function currentPeriod(
  recurrence: Pick<Recurrence, 'repeat' | 'on' | 'at'>,
  now: Date,
): Period | null {
  const started = (day: Date) =>
    now.getTime() >=
    new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, recurrence.at ?? 0).getTime();
  if (recurrence.repeat === 'weekly' && recurrence.on.length) {
    const monday = periodStart('weekly', now);
    for (let offset = (now.getDay() + 6) % 7; offset >= 0; offset--) {
      const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset);
      if (recurrence.on.includes(day.getDay()) && started(day)) return { key: dateKey(day), day };
    }
    return null;
  }
  const key = periodKey(recurrence.repeat, now);
  if (!key) return null;
  const day = periodStart(recurrence.repeat, now);
  return started(day) ? { key, day } : null;
}

export interface Due {
  template: PageMeta;
  recurrence: Recurrence;
  key: string;
  day: Date;
}

// templates that have not made a page for the period now is in. days missed while morrow was closed are
// not made up for, only the current one
export function dueRecurrences(state: WorkspaceState, now: Date): Due[] {
  return listTemplates(state).flatMap((template) => {
    const recurrence = recurrenceOf(state, template);
    const period = recurrence ? currentPeriod(recurrence, now) : null;
    return recurrence && period && recurrence.last !== period.key
      ? [{ template, recurrence, key: period.key, day: period.day }]
      : [];
  });
}

// the template's frontmatter with its repeat settings changed, keeping how each key is already spelled
export function withRecurrence(
  extra: Record<string, unknown>,
  changes: Partial<Record<(typeof RECURRENCE_KEYS)[number], string | string[] | null>>,
): Record<string, unknown> {
  const next = { ...extra };
  for (const [key, value] of Object.entries(changes)) {
    const existing = findKey(next, key) ?? key;
    if (value === null || value === undefined) delete next[existing];
    else next[existing] = value;
  }
  return next;
}
