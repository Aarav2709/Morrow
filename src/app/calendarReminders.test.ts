// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, string>();
const notify = vi.fn();

const calendarsFile = {
  calendars: [
    {
      id: 'h',
      name: 'Holidays',
      url: 'https://example.com/holidays.ics',
      updatedAt: 1,
      events: [
        { date: '2027-02-08', time: null, title: 'Carnival', description: 'Party', uid: 'c-2027' },
        { date: '2027-02-08', time: '20:00', title: 'Parade', description: '', uid: 'p-2027' },
      ],
    },
  ],
};

// a fresh copy of the modules each time, reading the vault the fake bridge holds, as morrow does when it opens
async function open() {
  vi.resetModules();
  (window as unknown as { morrow: unknown }).morrow = {
    vault: {
      readText: async (path: string) => files.get(path) ?? null,
      apply: async (ops: Array<{ op: string; path: string; text: string }>) => {
        for (const op of ops) if (op.op === 'write') files.set(op.path, op.text);
      },
    },
    notify,
  };
  return { ...(await import('./calendars')), ...(await import('./calendarReminders')) };
}

beforeEach(() => {
  files.clear();
  files.set('.morrow/calendars.json', `${JSON.stringify(calendarsFile, null, 2)}\n`);
  localStorage.clear();
  notify.mockClear();
});

describe('reminders for calendars from other apps', () => {
  it('are kept in a file of their own, read back the next time, and leave the calendars as they were', async () => {
    const before = files.get('.morrow/calendars.json');
    const first = await open();
    await first.loadCalendars();
    const [holidays] = first.getCalendars();
    await first.setFeedReminders(holidays!, [1440]);
    await first.setEventReminders(holidays!, holidays!.events[1]!, [30]);
    expect(files.get('.morrow/calendars.json')).toBe(before);
    expect(JSON.parse(files.get('.morrow/calendar-reminders.json')!)).toEqual({
      feeds: { 'https://example.com/holidays.ics': { default: [1440], events: { 'title:parade': [30] } } },
    });

    const again = await open();
    await again.loadCalendarReminders();
    expect(again.getCalendarReminders()).toEqual(first.getCalendarReminders());

    // a calendar taken away takes its reminders with it
    await again.loadCalendars();
    await again.removeCalendar('h');
    expect(JSON.parse(files.get('.morrow/calendar-reminders.json')!)).toEqual({ feeds: {} });
  });

  it('leave the file of reminders alone when a calendar with none is taken away', async () => {
    const app = await open();
    await app.loadCalendars();
    await app.removeCalendar('h');
    expect(files.has('.morrow/calendar-reminders.json')).toBe(false);

    // nor is it written again for one with none when another calendar has some
    files.set('.morrow/calendars.json', `${JSON.stringify(calendarsFile, null, 2)}\n`);
    const kept = `${JSON.stringify({ feeds: { 'file:other': { default: [60], events: {} } } }, null, 2)}\n`;
    files.set('.morrow/calendar-reminders.json', kept);
    const apply = vi.fn();
    const again = await open();
    const bridge = (window as unknown as { morrow: { vault: { apply: unknown } } }).morrow.vault;
    const write = bridge.apply as (ops: Array<{ op: string; path: string; text: string }>) => Promise<void>;
    bridge.apply = async (ops: Array<{ op: string; path: string; text: string }>) => {
      apply(ops.map((op) => op.path));
      await write(ops);
    };
    await again.loadCalendars();
    await again.removeCalendar('h');
    expect(apply.mock.calls).toEqual([[['.morrow/calendars.json']]]);
    expect(files.get('.morrow/calendar-reminders.json')).toBe(kept);
  });

  it('go off once when due, from the events as last fetched, and not for the past on the first run', async () => {
    const app = await open();
    await app.loadCalendars();
    await app.setFeedReminders(app.getCalendars()[0]!, [1440]);

    // the first look on a computer only notes the time, a day before carnival at 9:00 has just passed
    // and does not go off
    await app.checkCalendarReminders(new Date(2027, 1, 7, 9, 5).getTime());
    await app.checkCalendarReminders(new Date(2027, 1, 7, 9, 10).getTime());
    expect(notify).not.toHaveBeenCalled();

    // looked for last the day before, morrow then closed, it goes off once morrow is open again
    localStorage.setItem(
      'morrow.calendarReminders',
      JSON.stringify({ checkedAt: new Date(2027, 1, 6).getTime(), keys: [] }),
    );
    await app.checkCalendarReminders(new Date(2027, 1, 7, 12).getTime());
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe('Carnival');
    expect(notify.mock.calls[0]![1]).toContain('Holidays');
    expect(notify.mock.calls[0]![2]).toBeNull();

    // the parade's goes off at 20:00 the day before, and nothing goes off twice
    await app.checkCalendarReminders(new Date(2027, 1, 7, 20).getTime());
    await app.checkCalendarReminders(new Date(2027, 1, 7, 20, 1).getTime());
    expect(notify.mock.calls.map((call) => call[0])).toEqual(['Carnival', 'Parade']);
  });

  it('that come due while another vault is open go off when their own opens', async () => {
    const app = await open();
    const { openVaultStorage } = await import('./platform/vaultStorage');
    await app.loadCalendars();
    await app.setFeedReminders(app.getCalendars()[0]!, [1440]);
    openVaultStorage('C:/Home');
    await app.checkCalendarReminders(new Date(2027, 1, 6, 9).getTime());
    openVaultStorage('C:/Work');
    await app.checkCalendarReminders(new Date(2027, 1, 7, 12).getTime());
    expect(notify).not.toHaveBeenCalled();
    openVaultStorage('C:/Home');
    await app.checkCalendarReminders(new Date(2027, 1, 7, 13).getTime());
    expect(notify.mock.calls.map((call) => call[0])).toEqual(['Carnival']);
  });
});
