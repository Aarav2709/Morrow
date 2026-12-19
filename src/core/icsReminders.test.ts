import { describe, expect, it } from 'vitest';
import { parseIcs } from './ics';
import type { CalendarEvent } from './ics';
import {
  dueEventReminders,
  emptyReminderRules,
  eventKey,
  eventOffsets,
  eventStart,
  feedKey,
  normalizeSummary,
  readReminderRules,
  withEventReminders,
  withFeedReminders,
  withoutFeed,
} from './icsReminders';
import type { ReminderFeed } from './icsReminders';

const event = (date: string, title: string, uid: string, time: string | null = null): CalendarEvent => ({
  date,
  time,
  title,
  description: '',
  uid,
});
const holidays = (events: CalendarEvent[]): ReminderFeed => ({
  id: 'h',
  name: 'Holidays',
  url: 'https://example.com/holidays.ics',
  events,
});
const at = (y: number, m: number, d: number, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();

describe('reminders for calendar events', () => {
  it('know an event by its title in any case, spacing or year', () => {
    expect(normalizeSummary('  Carnival   Monday ')).toBe('carnival monday');
    expect(normalizeSummary('Diwali 2026')).toBe(normalizeSummary('DIWALI 2027'));
    expect(normalizeSummary('Easter (2027)')).toBe('easter');
    expect(normalizeSummary('2026 – New Year')).toBe('new year');
    // a number that is not a year stays, so different events stay apart
    expect(normalizeSummary('Room 101')).toBe('room 101');
    expect(normalizeSummary('A2026')).toBe('a2026');
    expect(eventKey({ title: '', uid: 'x@feed' })).toBe('uid:x@feed');
  });

  it('key a followed calendar by its address and a file by its id', () => {
    expect(feedKey({ id: 'a', url: ' https://example.com/c.ics ' })).toBe('https://example.com/c.ics');
    expect(feedKey({ id: 'a', url: null })).toBe('file:a');
  });

  it("give every event the calendar's reminders unless it has its own", () => {
    const carnival = event('2027-02-08', 'Carnival', 'c-2027');
    const easter = event('2027-03-28', 'Easter', 'e-2027');
    const feed = holidays([carnival, easter]);
    let rules = withFeedReminders(emptyReminderRules(), feed, [1440]);
    rules = withEventReminders(rules, feed, carnival, [2880, 1440]);
    expect(eventOffsets(rules, feed, carnival)).toEqual({ minutes: [1440, 2880], own: true });
    expect(eventOffsets(rules, feed, easter)).toEqual({ minutes: [1440], own: false });
    // none of its own wins over the calendar's
    rules = withEventReminders(rules, feed, easter, []);
    expect(eventOffsets(rules, feed, easter)).toEqual({ minutes: [], own: true });
    rules = withEventReminders(rules, feed, easter, null);
    expect(eventOffsets(rules, feed, easter)).toEqual({ minutes: [1440], own: false });
    // another calendar has nothing from this one
    expect(eventOffsets(rules, { id: 'x', url: null }, carnival)).toEqual({ minutes: [], own: false });
  });

  it("carry over to next year's dates and new uids when the calendar is fetched again", () => {
    const feed = holidays([event('2026-02-16', 'Carnival 2026', 'c-2026')]);
    const rules = withEventReminders(emptyReminderRules(), feed, feed.events[0]!, [1440]);
    const next = holidays([event('2027-02-08', 'Carnival 2027', 'c-2027')]);
    expect(eventOffsets(rules, next, next.events[0]!)).toEqual({ minutes: [1440], own: true });
    // a day before carnival at 9:00, the morning the day before
    const due = dueEventReminders([next], rules, at(2027, 2, 7, 8, 59), at(2027, 2, 7, 9, 0));
    expect(due.map((item) => [item.key, new Date(item.at).getHours()])).toEqual([
      ['https://example.com/holidays.ics|c-2027|2027-02-08|1440', 9],
    ]);
  });

  it('find an event with no title by its uid', () => {
    const untitled = event('2027-01-10', '', 'u1', '10:30');
    const feed = holidays([untitled]);
    const rules = withEventReminders(emptyReminderRules(), feed, untitled, [30]);
    expect(Object.keys(rules.feeds[feedKey(feed)]!.events)).toEqual(['uid:u1']);
    // and still once it has been given a title
    expect(eventOffsets(rules, feed, { ...untitled, title: 'Dentist' }).minutes).toEqual([30]);
  });

  it('go off once in the time they come due, and only for events not yet over', () => {
    const feed = holidays([
      event('2027-05-01', 'Labour Day', 'l', null),
      event('2027-05-01', 'Parade', 'p', '14:00'),
      event('2027-04-01', 'Long gone', 'g', null),
    ]);
    const rules = withFeedReminders(emptyReminderRules(), feed, [0, 60, 4320]);
    expect(eventStart(feed.events[1]!)).toBe(at(2027, 5, 1, 14));
    const morning = dueEventReminders([feed], rules, at(2027, 5, 1, 0), at(2027, 5, 1, 9));
    expect(morning.map((item) => item.key)).toEqual([
      'https://example.com/holidays.ics|l|2027-05-01|60',
      'https://example.com/holidays.ics|l|2027-05-01|0',
    ]);
    const afternoon = dueEventReminders([feed], rules, at(2027, 5, 1, 9), at(2027, 5, 1, 14));
    expect(afternoon.map((item) => item.event.title)).toEqual(['Parade', 'Parade']);
    // a reminder missed while closed for a week goes off, one for an event already over does not
    const missed = dueEventReminders([feed], rules, at(2027, 3, 20), at(2027, 4, 29));
    expect(missed.map((item) => item.key)).toEqual([
      'https://example.com/holidays.ics|l|2027-05-01|4320',
      'https://example.com/holidays.ics|p|2027-05-01|4320',
    ]);
  });

  it('read back what they wrote, and let go of anything that is not a rule', () => {
    const feed = holidays([event('2027-02-08', 'Carnival', 'c')]);
    let rules = withFeedReminders(emptyReminderRules(), feed, [1440, 0, 1440]);
    rules = withEventReminders(rules, feed, feed.events[0]!, [2880]);
    rules = withFeedReminders(rules, { id: 'f', url: null }, [30]);
    const text = `${JSON.stringify(rules, null, 2)}\n`;
    expect(readReminderRules(JSON.parse(text))).toEqual(rules);
    expect(rules.feeds['https://example.com/holidays.ics']!.default).toEqual([0, 1440]);
    expect(
      readReminderRules({
        feeds: {
          a: { default: [5, -1, 1.5, 'x'], events: { 'title:x': [10], other: [1], 'uid:y': 'no' } },
          b: 'nonsense',
        },
      }),
    ).toEqual({ feeds: { a: { default: [5], events: { 'title:x': [10] } } } });
    expect(readReminderRules(null)).toEqual(emptyReminderRules());
    expect(readReminderRules({ feeds: [] })).toEqual(emptyReminderRules());
  });

  it('leave nothing behind for a calendar with no reminders or one taken away', () => {
    const feed = holidays([event('2027-02-08', 'Carnival', 'c')]);
    const rules = withFeedReminders(emptyReminderRules(), feed, [60]);
    expect(withFeedReminders(rules, feed, [])).toEqual(emptyReminderRules());
    expect(withoutFeed(rules, feed)).toEqual(emptyReminderRules());
  });

  it('never change the events themselves', () => {
    const text = 'BEGIN:VEVENT\r\nUID:c\r\nDTSTART;VALUE=DATE:20270208\r\nSUMMARY:Carnival\r\nEND:VEVENT\r\n';
    const feed = holidays(parseIcs(text));
    const before = JSON.stringify(feed);
    const rules = withEventReminders(emptyReminderRules(), feed, feed.events[0]!, [1440]);
    dueEventReminders([feed], rules, 0, at(2027, 2, 8));
    expect(JSON.stringify(feed)).toBe(before);
  });
});
