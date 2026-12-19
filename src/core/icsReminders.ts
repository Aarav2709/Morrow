// reminders for the events of calendars from other apps. they are kept apart from the events, so a followed
// calendar stays exactly as it was fetched. an event's own reminders are found by its calendar and its title
// rather than its date or uid, so they carry over when the calendar is fetched again and when next year's
// dates arrive, carnival or easter on a new day. an event with no title is found by its uid instead
import { dateKey, parseDateKey } from './daily';
import type { CalendarEvent } from './ics';

// a calendar as reminders see it, a followed one or a file brought in once
export interface ReminderFeed {
  id: string;
  name: string;
  url: string | null;
  events: CalendarEvent[];
}

export interface FeedReminders {
  // minutes before each event of the calendar, unless the event has its own
  default: number[];
  // an event's own reminders by eventKey. an empty list means that event has none
  events: Record<string, number[]>;
}

export interface CalendarReminderRules {
  // by feedKey
  feeds: Record<string, FeedReminders>;
}

export interface DueEventReminder {
  // the same reminder has the same key each time it is looked for, so it goes off once
  key: string;
  at: number;
  feed: ReminderFeed;
  event: CalendarEvent;
}

const MAX_FEEDS = 60;
const MAX_EVENT_RULES = 1000;
const MAX_OFFSETS = 20;
// as early as the custom reminder can be set, 999 days
const MAX_MINUTES = 999 * 1440;
// an event with no time of day reminds from 9:00 on its day, the way an all-day task does
const ALL_DAY_HOUR = 9;

export const emptyReminderRules = (): CalendarReminderRules => ({ feeds: {} });

// the title as a rule knows it: any case, any spacing, and without a year, so "Diwali 2026" and "Diwali
// 2027" are the same event. a year in brackets leaves no empty brackets behind
export function normalizeSummary(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(^|[^\p{L}\p{N}])(?:19|20)\d{2}(?![\p{L}\p{N}])/gu, '$1')
    .replace(/[([{]\s*[)\]}]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:;|/·–—-]+|[\s,:;|/·–—-]+$/g, '');
}

// a followed calendar by its address, so its rules survive removing and following it again on another
// computer. a file brought in once has only its id
export function feedKey(feed: Pick<ReminderFeed, 'id' | 'url'>): string {
  return feed.url ? feed.url.trim() : `file:${feed.id}`;
}

// the key an event's own reminders are kept under
export function eventKey(event: Pick<CalendarEvent, 'title' | 'uid'>): string {
  const title = normalizeSummary(event.title);
  return title ? `title:${title}` : `uid:${event.uid}`;
}

// the reminders an event has, as minutes before it starts, and whether they are its own or the calendar's
export function eventOffsets(
  rules: CalendarReminderRules,
  feed: Pick<ReminderFeed, 'id' | 'url'>,
  event: Pick<CalendarEvent, 'title' | 'uid'>,
): { minutes: number[]; own: boolean } {
  const rule = rules.feeds[feedKey(feed)];
  if (!rule) return { minutes: [], own: false };
  // the uid is looked for too, an event that had no title when its reminders were set may have one now
  const own = rule.events[eventKey(event)] ?? rule.events[`uid:${event.uid}`];
  return own ? { minutes: own, own: true } : { minutes: rule.default, own: false };
}

// when the event starts on this computer's clock
export function eventStart(event: Pick<CalendarEvent, 'date' | 'time'>): number | null {
  const day = parseDateKey(event.date);
  if (!day) return null;
  const [hour, minute] = event.time ? event.time.split(':').map(Number) : [ALL_DAY_HOUR, 0];
  day.setHours(hour ?? ALL_DAY_HOUR, minute ?? 0, 0, 0);
  return Number.isNaN(day.getTime()) ? null : day.getTime();
}

// the reminders that came due after since and by now. one missed while morrow was closed still goes off
// as long as its event is today or later, a reminder for something already over says nothing useful
export function dueEventReminders(
  feeds: ReminderFeed[],
  rules: CalendarReminderRules,
  since: number,
  now: number,
): DueEventReminder[] {
  const today = dateKey(new Date(now));
  const due: DueEventReminder[] = [];
  for (const feed of feeds) {
    const rule = rules.feeds[feedKey(feed)];
    if (!rule) continue;
    for (const event of feed.events) {
      if (event.date < today) continue;
      const { minutes } = eventOffsets(rules, feed, event);
      if (!minutes.length) continue;
      const start = eventStart(event);
      if (start === null) continue;
      for (const before of minutes) {
        const at = start - before * 60_000;
        if (at > since && at <= now)
          due.push({ key: `${feedKey(feed)}|${event.uid}|${event.date}|${before}`, at, feed, event });
      }
    }
  }
  return due.sort((a, b) => a.at - b.at);
}

const offsets = (raw: unknown): number[] | null =>
  Array.isArray(raw)
    ? [
        ...new Set(
          raw.filter(
            (value): value is number =>
              typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_MINUTES,
          ),
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, MAX_OFFSETS)
    : null;

// the rules as kept in their file, anything that isn't a rule is let go
export function readReminderRules(raw: unknown): CalendarReminderRules {
  const feeds = (raw as { feeds?: unknown } | null)?.feeds;
  const rules = emptyReminderRules();
  if (!feeds || typeof feeds !== 'object' || Array.isArray(feeds)) return rules;
  for (const [key, value] of Object.entries(feeds).slice(0, MAX_FEEDS)) {
    if (!key || !value || typeof value !== 'object') continue;
    const item = value as { default?: unknown; events?: unknown };
    const events: Record<string, number[]> = {};
    if (item.events && typeof item.events === 'object' && !Array.isArray(item.events))
      for (const [name, list] of Object.entries(item.events).slice(0, MAX_EVENT_RULES)) {
        const minutes = offsets(list);
        if (minutes && /^(title|uid):./.test(name)) events[name] = minutes;
      }
    rules.feeds[key] = { default: offsets(item.default) ?? [], events };
  }
  return rules;
}

function withFeed(
  rules: CalendarReminderRules,
  feed: Pick<ReminderFeed, 'id' | 'url'>,
  change: (rule: FeedReminders) => FeedReminders,
): CalendarReminderRules {
  const key = feedKey(feed);
  const next = change(rules.feeds[key] ?? { default: [], events: {} });
  const feeds = { ...rules.feeds };
  // a calendar with no reminders left leaves nothing behind in the file
  if (!next.default.length && !Object.keys(next.events).length) delete feeds[key];
  else feeds[key] = next;
  return { feeds };
}

// the reminders every event of a calendar has
export function withFeedReminders(
  rules: CalendarReminderRules,
  feed: Pick<ReminderFeed, 'id' | 'url'>,
  minutes: number[],
): CalendarReminderRules {
  return withFeed(rules, feed, (rule) => ({ ...rule, default: offsets(minutes) ?? [] }));
}

// an event's own reminders, which win over the calendar's. null gives it the calendar's again
export function withEventReminders(
  rules: CalendarReminderRules,
  feed: Pick<ReminderFeed, 'id' | 'url'>,
  event: Pick<CalendarEvent, 'title' | 'uid'>,
  minutes: number[] | null,
): CalendarReminderRules {
  return withFeed(rules, feed, (rule) => {
    const events = { ...rule.events };
    delete events[eventKey(event)];
    delete events[`uid:${event.uid}`];
    if (minutes) {
      events[eventKey(event)] = offsets(minutes) ?? [];
      // the oldest go first once there are too many
      for (const name of Object.keys(events).slice(0, -MAX_EVENT_RULES)) delete events[name];
    }
    return { ...rule, events };
  });
}

// a calendar taken away takes its reminders with it
export function withoutFeed(
  rules: CalendarReminderRules,
  feed: Pick<ReminderFeed, 'id' | 'url'>,
): CalendarReminderRules {
  const feeds = { ...rules.feeds };
  delete feeds[feedKey(feed)];
  return { feeds };
}
