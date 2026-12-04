// how a date repeats, written after it the way obsidian's tasks plugin writes it, so the file reads the same
// there: [[2026-11-20]] 🔁 every week, every 2 days, every weekday, every month when done, until a date or
// for a number of times
import { dateKey, parseDateKey } from './daily';

export type RepeatUnit = 'day' | 'week' | 'month' | 'year' | 'weekday';

// the nth of a kind of day in a month: the second tuesday, the last day, the first weekday, the last
// weekend day. which is 1 to 5, or -1 for the last
export type NthKind = number | 'day' | 'weekday' | 'weekend';
export interface NthDay {
  which: number;
  kind: NthKind;
}

export interface RepeatRule {
  every: number;
  unit: RepeatUnit;
  // the next one counts from the day it was done rather than the day it was due
  whenDone?: boolean;
  // the last day it may fall on
  until?: string;
  // how many times are left, this one included
  count?: number;
  // the days of the week it falls on, 0 for sunday, for a rule by the week
  weekdays?: number[];
  // the days of the month it falls on, -1 for the last, for a rule by the month
  monthDays?: number[];
  // a day such as the second tuesday, for a rule by the month or the year
  nth?: NthDay;
  // the months it falls in, 0 for january, for a rule by the year
  months?: number[];
  // a day that falls on a weekend moves on to the monday
  skipWeekends?: boolean;
}

export const REPEAT_MARK = '🔁';

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const WHICH = ['first', 'second', 'third', 'fourth', 'fifth'];
const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);
const ordinal = (day: number) => {
  const tens = day % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? 'th'
      : day % 10 === 1
        ? 'st'
        : day % 10 === 2
          ? 'nd'
          : day % 10 === 3
            ? 'rd'
            : 'th';
  return `${day}${suffix}`;
};

const DAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?';
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NTH = `(?:first|second|third|fourth|fifth|last) (?:${DAY}|day|weekday|weekend day)`;
const MONTH_DAY = '(?:\\d{1,2}(?:st|nd|rd|th)|last(?: day)?)';
const RULE = new RegExp(
  '^every(?: (\\d{1,3}))? (weekdays|weekday|weeks|week|days|day|months|month|years|year)' +
    `(?: in (${MONTH}(?:,? (?:and )?${MONTH})*))?` +
    `(?: on (?:the )?(${NTH}|${MONTH_DAY}(?:,? (?:and )?(?:the )?${MONTH_DAY})*|${DAY}(?:,? (?:and )?${DAY})*))?` +
    '( skipping weekends)?( when done)?(?: until (\\d{4}-\\d{2}-\\d{2}))?(?: for (\\d{1,4}) times?)?',
  'i',
);

const dayIndex = (word: string) =>
  DAY_NAMES.findIndex((name) => name.startsWith(word.slice(0, 3).toLowerCase()));
const monthIndex = (word: string) =>
  MONTH_NAMES.findIndex((name) => name.startsWith(word.slice(0, 3).toLowerCase()));
const list = (text: string) =>
  text
    .split(/,? (?:and )?(?:the )?|, /)
    .map((part) => part.trim())
    .filter(Boolean);

// a rule from its words, null when they aren't one
export function parseRepeat(text: string): { rule: RepeatRule; length: number } | null {
  const match = RULE.exec(text.trim() === text ? text : text.trimStart());
  if (!match) return null;
  const word = match[2]!.toLowerCase();
  const unit = (word.startsWith('weekday') ? 'weekday' : word.replace(/s$/, '')) as RepeatUnit;
  const rule: RepeatRule = { every: Math.max(1, Number(match[1] ?? 1)), unit };
  if (match[3] && unit === 'year')
    rule.months = [...new Set(list(match[3]).map(monthIndex))].sort((a, b) => a - b);
  const on = match[4]?.toLowerCase();
  if (on) {
    const nth = new RegExp(`^(first|second|third|fourth|fifth|last) (.+)$`).exec(on);
    if (nth && /^(day|weekday|weekend day|[a-z]+day)$/.test(nth[2]!) && !/^\d/.test(on)) {
      const kind = nth[2]!;
      rule.nth = {
        which: nth[1] === 'last' ? -1 : WHICH.indexOf(nth[1]!) + 1,
        kind:
          kind === 'day'
            ? 'day'
            : kind === 'weekday'
              ? 'weekday'
              : kind === 'weekend day'
                ? 'weekend'
                : dayIndex(kind),
      };
    } else if (/^(\d|last)/.test(on))
      rule.monthDays = [
        ...new Set(list(on).map((part) => (part.startsWith('last') ? -1 : parseInt(part, 10)))),
      ]
        .filter((day) => day === -1 || (day >= 1 && day <= 31))
        .sort((a, b) => (a === -1 ? 99 : a) - (b === -1 ? 99 : b));
    else rule.weekdays = [...new Set(list(on).map(dayIndex))].filter((day) => day >= 0).sort((a, b) => a - b);
  }
  if (match[5]) rule.skipWeekends = true;
  if (match[6]) rule.whenDone = true;
  if (match[7] && parseDateKey(match[7])) rule.until = match[7];
  if (match[8]) rule.count = Math.max(1, Number(match[8]));
  // a part that doesn't fit the unit is left out, the week has no months
  if (rule.unit !== 'week') delete rule.weekdays;
  if (rule.unit !== 'month') delete rule.monthDays;
  if (rule.unit !== 'month' && rule.unit !== 'year') delete rule.nth;
  if (rule.weekdays?.length === 0) delete rule.weekdays;
  if (rule.monthDays?.length === 0) delete rule.monthDays;
  if (rule.months?.length === 0) delete rule.months;
  return { rule, length: match[0].length };
}

function describeNth(nth: NthDay): string {
  const which = nth.which === -1 ? 'last' : (WHICH[nth.which - 1] ?? 'first');
  const kind =
    nth.kind === 'day'
      ? 'day'
      : nth.kind === 'weekday'
        ? 'weekday'
        : nth.kind === 'weekend'
          ? 'weekend day'
          : capital(DAY_NAMES[nth.kind] ?? 'monday');
  return `${which} ${kind}`;
}

export function formatRepeat(rule: RepeatRule): string {
  const unit = rule.unit === 'weekday' ? 'weekday' : rule.unit;
  const base = rule.every > 1 && unit !== 'weekday' ? `every ${rule.every} ${unit}s` : `every ${unit}`;
  const on = rule.nth
    ? ` on the ${describeNth(rule.nth)}`
    : rule.monthDays?.length
      ? ` on the ${rule.monthDays.map((day) => (day === -1 ? 'last' : ordinal(day))).join(', ')}`
      : rule.weekdays?.length
        ? ` on ${rule.weekdays.map((day) => capital(DAY_NAMES[day]!)).join(', ')}`
        : '';
  return [
    base,
    rule.months?.length ? ` in ${rule.months.map((month) => capital(MONTH_NAMES[month]!)).join(', ')}` : '',
    on,
    rule.skipWeekends ? ' skipping weekends' : '',
    rule.whenDone ? ' when done' : '',
    rule.until ? ` until ${rule.until}` : '',
    rule.count ? ` for ${rule.count} ${rule.count === 1 ? 'time' : 'times'}` : '',
  ].join('');
}

const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

const isWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6;
const lastOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

// whether a day is the nth of its kind in its month
function isNth(date: Date, nth: NthDay): boolean {
  const fits = (day: Date) =>
    nth.kind === 'day'
      ? true
      : nth.kind === 'weekday'
        ? !isWeekend(day)
        : nth.kind === 'weekend'
          ? isWeekend(day)
          : day.getDay() === nth.kind;
  if (!fits(date)) return false;
  const days: number[] = [];
  for (let day = 1; day <= lastOfMonth(date); day++)
    if (fits(new Date(date.getFullYear(), date.getMonth(), day))) days.push(day);
  const wanted = nth.which === -1 ? days[days.length - 1] : days[nth.which - 1];
  return wanted === date.getDate();
}

// monday of the week a day is in, weeks counted from monday
const weekStart = (date: Date) => addDays(date, -((date.getDay() + 6) % 7));

// a rule that picks days within its weeks, months or years: whether a day after the last one is one of them
function picks(rule: RepeatRule, from: Date, day: Date): boolean {
  switch (rule.unit) {
    case 'week': {
      const weeks = Math.round((weekStart(day).getTime() - weekStart(from).getTime()) / (7 * 86_400_000));
      return weeks % rule.every === 0 && rule.weekdays!.includes(day.getDay());
    }
    case 'month': {
      const months = (day.getFullYear() - from.getFullYear()) * 12 + day.getMonth() - from.getMonth();
      if (months % rule.every !== 0) return false;
      if (rule.nth) return isNth(day, rule.nth);
      return rule.monthDays!.some((wanted) =>
        wanted === -1 ? day.getDate() === lastOfMonth(day) : day.getDate() === wanted,
      );
    }
    case 'year': {
      if ((day.getFullYear() - from.getFullYear()) % rule.every !== 0) return false;
      if (!(rule.months ?? [from.getMonth()]).includes(day.getMonth())) return false;
      if (rule.nth) return isNth(day, rule.nth);
      return day.getDate() === Math.min(from.getDate(), lastOfMonth(day));
    }
    default:
      return false;
  }
}

function hasPicks(rule: RepeatRule): boolean {
  return (
    (rule.unit === 'week' && !!rule.weekdays?.length) ||
    (rule.unit === 'month' && (!!rule.monthDays?.length || !!rule.nth)) ||
    (rule.unit === 'year' && (!!rule.months?.length || !!rule.nth))
  );
}

// the day after a date the rule falls on next. a month that is too short ends on its last day
export function stepDate(from: Date, rule: RepeatRule): Date {
  let next = plainStep(from, rule);
  if (hasPicks(rule)) {
    // walked a day at a time, about fifty years at most
    for (let day = addDays(from, 1), steps = 0; steps < 20_000; day = addDays(day, 1), steps++)
      if (picks(rule, from, day)) {
        next = day;
        break;
      }
  }
  if (rule.skipWeekends) while (isWeekend(next)) next = addDays(next, 1);
  return next;
}

function plainStep(from: Date, rule: RepeatRule): Date {
  switch (rule.unit) {
    case 'day':
      return addDays(from, rule.every);
    case 'week':
      return addDays(from, 7 * rule.every);
    case 'weekday': {
      let next = addDays(from, 1);
      while (isWeekend(next)) next = addDays(next, 1);
      return next;
    }
    case 'month':
    case 'year': {
      const months = rule.unit === 'month' ? rule.every : rule.every * 12;
      const target = new Date(from.getFullYear(), from.getMonth() + months, 1);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
      return new Date(target.getFullYear(), target.getMonth(), Math.min(from.getDate(), last));
    }
  }
}

// the next time something due on a day comes round, from the day it was due or the day it was done, and
// the rule it carries on with. null when the rule has run out
export function nextOccurrence(
  date: string,
  rule: RepeatRule,
  doneOn: Date = new Date(),
  end?: string | null,
): { date: string; end: string | null; rule: RepeatRule } | null {
  const due = parseDateKey(date);
  if (!due) return null;
  if (rule.count !== undefined && rule.count <= 1) return null;
  let next = stepDate(rule.whenDone ? doneOn : due, rule);
  // done late, the next one is still after today
  if (!rule.whenDone)
    while (dateKey(next) < dateKey(doneOn) && rule.unit !== 'weekday') next = stepDate(next, rule);
  if (rule.until && dateKey(next) > rule.until) return null;
  const span = end ? Math.round((parseDateKey(end)!.getTime() - due.getTime()) / 86_400_000) : null;
  return {
    date: dateKey(next),
    end: span !== null && span >= 0 ? dateKey(addDays(next, span)) : null,
    rule: rule.count !== undefined ? { ...rule, count: rule.count - 1 } : rule,
  };
}
