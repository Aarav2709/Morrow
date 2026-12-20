// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '../core/model';
import { reminderText } from './reminders';

const date = (key: string): DocNode => ({ type: 'dateMention', attrs: { date: key } });
const text = (words: string): DocNode => ({ type: 'text', text: words });
const doc = (...lines: DocNode[][]): DocNode => ({
  type: 'doc',
  content: lines.map((content) => ({ type: 'paragraph', content })),
});

describe('reminder notifications', () => {
  it('say what is written before the date', () => {
    const page = doc([text('Other line')], [text('Food for cats '), date('2026-11-10')]);
    expect(reminderText(page, '2026-11-10')).toBe('Food for cats');
  });

  it('have nothing to add for a date on its own', () => {
    expect(reminderText(doc([date('2026-11-10'), text(' later')]), '2026-11-10')).toBeNull();
    expect(reminderText(doc([text('No date here')]), '2026-11-10')).toBeNull();
  });
});

describe('reminders on a repeating date', () => {
  it('set the next one at the same time on the next day it falls on', async () => {
    const { nextReminder } = await import('./reminders');
    const at = new Date(2026, 10, 20, 9, 30).getTime();
    const next = nextReminder({
      id: 'a',
      pageId: 'p',
      date: '2026-11-20',
      at,
      repeat: 'every week for 2 times',
    })!;
    expect(next.date).toBe('2026-11-27');
    expect(new Date(next.at).getHours()).toBe(9);
    expect(new Date(next.at).getMinutes()).toBe(30);
    expect(next.repeat).toBe('every week for 1 time');
    expect(nextReminder(next)).toBeNull();
    expect(nextReminder({ id: 'b', pageId: 'p', date: '2026-11-20', at })).toBeNull();
  });

  it('stay as long before the next day as they were before this one', async () => {
    const { nextReminder } = await import('./reminders');
    // a week before a task on the 20th
    const at = new Date(2026, 10, 13, 18, 0).getTime();
    const next = nextReminder({ id: 'a', pageId: 'p', date: '2026-11-20', at, repeat: 'every month' })!;
    expect(next.date).toBe('2026-12-20');
    const fires = new Date(next.at);
    expect([fires.getMonth(), fires.getDate(), fires.getHours()]).toEqual([11, 13, 18]);
  });
});

describe('reminders of tasks', () => {
  const day = '2099-03-10';
  const start = new Date(2099, 2, 10, 9, 0).getTime();
  const early = (days: number) => start - days * 86_400_000;

  it('stack up, a day, three days and a week before', async () => {
    const { remindersFor, setReminders, setRemindersAt } = await import('./reminders');
    setReminders([]);
    setRemindersAt('p', day, [early(1), early(3), early(7), early(3)], null, 'Pay rent');
    const kept = remindersFor('p', day, 'Pay rent');
    expect(kept.map((item) => item.at).sort()).toEqual([early(7), early(3), early(1)]);
    expect(kept.every((item) => item.task === 'Pay rent')).toBe(true);
  });

  it('are kept apart for two tasks on the same day in one page, and from the date of its own', async () => {
    const { addReminder, getReminders, remindersFor, removeReminders, setReminders, setRemindersAt } =
      await import('./reminders');
    setReminders([]);
    setRemindersAt('p', day, [early(1), early(7)], null, 'Pay rent');
    setRemindersAt('p', day, [early(2)], null, 'Call mum');
    addReminder('p', day, 8);
    // saving one task again replaces only its own
    setRemindersAt('p', day, [early(3)], null, 'Call mum');
    expect(remindersFor('p', day, 'Pay rent').map((item) => item.at)).toEqual([early(1), early(7)]);
    expect(remindersFor('p', day, 'Call mum').map((item) => item.at)).toEqual([early(3)]);
    expect(remindersFor('p', day)).toHaveLength(1);
    // a new reminder from the date's menu leaves the tasks' alone
    addReminder('p', day, 10);
    removeReminders('p', day, 'Call mum');
    expect(remindersFor('p', day, 'Pay rent')).toHaveLength(2);
    expect(remindersFor('p', day, 'Call mum')).toHaveLength(0);
    expect(getReminders()).toHaveLength(3);
  });

  it('take the ones set before they knew their task, but not a later one set on the date', async () => {
    const { forgetReminders, getReminders, remindersFor, setReminders, setRemindersAt, taskReminders } =
      await import('./reminders');
    setReminders([]);
    // from before, a day early and at the start, and one at 18:00 from the date's menu
    setRemindersAt('p', day, [early(1), start]);
    const evening = { id: 'evening', pageId: 'p', date: day, at: new Date(2099, 2, 10, 18).getTime() };
    setReminders([...getReminders(), evening]);
    const kept = taskReminders('p', day, 'Pay rent', start);
    expect(kept.untold).toBe(true);
    expect(kept.list.map((item) => item.at).sort()).toEqual([early(1), start]);
    // saved as the task's, the evening one is left on the date
    forgetReminders(kept.list.map((item) => item.id));
    setRemindersAt('p', day, [early(1), start], null, 'Pay rent');
    expect(remindersFor('p', day).map((item) => item.id)).toEqual(['evening']);
    expect(taskReminders('p', day, 'Pay rent', start)).toMatchObject({ untold: false });
    expect(taskReminders('p', day, '  Pay   rent', start).list).toHaveLength(2);
  });

  it('are known by the words of the task however they are spaced', async () => {
    const { taskReminderKey } = await import('./reminders');
    expect(taskReminderKey('  Pay   the\nrent ')).toBe('Pay the rent');
  });

  it('keep their task when a repeating one sets the next', async () => {
    const { nextReminder } = await import('./reminders');
    const next = nextReminder({
      id: 'a',
      pageId: 'p',
      date: '2026-11-20',
      at: new Date(2026, 10, 19, 9).getTime(),
      repeat: 'every week',
      task: 'Water the plants',
    })!;
    expect(next.date).toBe('2026-11-27');
    expect(next.task).toBe('Water the plants');
  });

  it('say the task they are for when they go off, not the first words on that day', async () => {
    const { notify } = useVault();
    // a daily note with two tasks on the same day, the second one's reminder is due
    mockWorkspace({
      p: [
        { type: 'text', text: 'Pay rent ' },
        { type: 'dateMention', attrs: { date: day } },
      ],
    });
    const { checkReminders, getReminders, setReminders } = await import('./reminders');
    const { getNotifications } = await import('./notifications');
    setReminders([{ id: 'a', pageId: 'p', date: day, at: Date.now() - 1000, task: 'Call mum' }]);
    await checkReminders();
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]![1]).toContain('Call mum');
    expect(notify.mock.calls[0]![1]).not.toContain('Pay rent');
    expect(getReminders()).toHaveLength(0);
    // and it waits, unread, in the notifications, leading to the task
    expect(getNotifications()).toMatchObject([
      { kind: 'task', read: false, missed: false, target: { pageId: 'p', date: day, task: 'Call mum' } },
    ]);
  });
});

let files = new Map<string, string>();

// a vault with a fake bridge, read by fresh copies of the modules as when morrow opens. what a test before is
// still saving goes to the files of its own
function useVault() {
  const kept = files;
  vi.resetModules();
  const notify = vi.fn();
  (window as { morrow?: unknown }).morrow = {
    notify,
    vault: {
      readText: async (path: string) => kept.get(path) ?? null,
      apply: async (ops: Array<{ op: string; path: string; text: string }>) => {
        for (const op of ops) if (op.op === 'write') kept.set(op.path, op.text);
      },
    },
  };
  return { notify };
}

function mockWorkspace(pages: Record<string, DocNode[]>) {
  vi.doMock('./workspace', () => ({
    getState: () => ({
      pages: Object.fromEntries(
        Object.keys(pages).map((id) => [id, { id, title: `Page ${id}`, trashedAt: null }]),
      ),
      docs: Object.fromEntries(
        Object.entries(pages).map(([id, content]) => [
          id,
          { type: 'doc', content: [{ type: 'paragraph', content }] },
        ]),
      ),
    }),
  }));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  files = new Map();
  localStorage.clear();
});

afterEach(() => {
  vi.doUnmock('./workspace');
  delete (window as { morrow?: unknown }).morrow;
  vi.resetModules();
});

describe('reminders kept with their vault', () => {
  const day = '2099-03-10';

  it('are written to .morrow and read back with their task the next time morrow opens', async () => {
    useVault();
    const first = await import('./reminders');
    await first.loadReminders();
    first.setRemindersAt('p', day, [new Date(2099, 2, 9, 9).getTime()], 'every week', 'Pay rent');
    await settle();
    const saved = JSON.parse(files.get('.morrow/reminders.json')!) as {
      reminders: Record<string, unknown>[];
    };
    expect(saved.reminders).toMatchObject([
      { pageId: 'p', date: day, task: 'Pay rent', repeat: 'every week' },
    ]);
    // one that is not a reminder is let go, the others are kept as they were
    saved.reminders.push({ ...saved.reminders[0]!, id: 'odd', task: 5 }, { id: 'no' });
    files.set('.morrow/reminders.json', JSON.stringify(saved));

    useVault();
    const again = await import('./reminders');
    await again.loadReminders();
    expect(again.getReminders()).toEqual(first.getReminders());
    expect(again.remindersFor('p', day, 'Pay rent')).toHaveLength(1);
  });

  it('move out of the preferences into the vault their page is in, and wait there for the others', async () => {
    useVault();
    mockWorkspace({ p: [] });
    const at = new Date(2099, 2, 10, 9).getTime();
    const { setPreferences } = await import('./platform/preferences');
    setPreferences({
      reminders: [
        { id: 'mine', pageId: 'p', date: day, at },
        { id: 'theirs', pageId: 'elsewhere', date: day, at },
      ],
    });
    const { getReminders, loadReminders } = await import('./reminders');
    await loadReminders();
    expect(getReminders().map((item) => item.id)).toEqual(['mine']);
    expect(JSON.parse(files.get('.morrow/reminders.json')!)).toMatchObject({ reminders: [{ id: 'mine' }] });
    const { getPreferences } = await import('./platform/preferences');
    expect(getPreferences().reminders.map((item) => item.id)).toEqual(['theirs']);
  });

  it('missed while morrow was closed go off when it opens, kept as missed and unread', async () => {
    const { notify } = useVault();
    mockWorkspace({ p: [{ type: 'text', text: 'Dentist ' }] });
    const now = Date.now();
    files.set(
      '.morrow/reminders.json',
      JSON.stringify({
        reminders: [
          { id: 'a', pageId: 'p', date: day, at: now - 3 * 3_600_000, task: 'Dentist' },
          { id: 'b', pageId: 'gone', date: day, at: now - 3_600_000 },
          { id: 'c', pageId: 'p', date: day, at: now + 3_600_000 },
        ],
      }),
    );
    const { checkReminders, getReminders } = await import('./reminders');
    const { flushNotifications, getNotifications } = await import('./notifications');
    await checkReminders(now);
    // the one on a page that has gone is let go, the one still to come waits
    expect(getReminders().map((item) => item.id)).toEqual(['c']);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]).toEqual(['Page p', expect.stringContaining('Dentist'), 'p']);
    expect(getNotifications()).toMatchObject([{ kind: 'task', missed: true, read: false }]);
    await flushNotifications();
    expect(JSON.parse(files.get('.morrow/notifications.json')!).entries).toHaveLength(1);
  });

  it('tell many missed at once in one notification, and keep each in the list', async () => {
    const { notify } = useVault();
    mockWorkspace({ p: [] });
    const now = Date.now();
    const { checkReminders, setReminders } = await import('./reminders');
    const { getNotifications } = await import('./notifications');
    setReminders(
      [1, 2, 3, 4, 5].map((hours) => ({
        id: `r${hours}`,
        pageId: 'p',
        date: day,
        at: now - hours * 3_600_000,
      })),
    );
    await checkReminders(now);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]![0]).toBe('Missed reminders');
    expect(notify.mock.calls[0]![1]).toContain('5');
    expect(getNotifications()).toHaveLength(5);
    expect(getNotifications().every((entry) => entry.missed && !entry.read)).toBe(true);
  });

  it('that repeat go off once for all the days missed, and are set for the next day still to come', async () => {
    useVault();
    mockWorkspace({ p: [] });
    const { checkReminders, getReminders, setReminders } = await import('./reminders');
    const now = new Date(2026, 10, 20, 12).getTime();
    // every day at 9, last gone off three days ago
    setReminders([
      {
        id: 'a',
        pageId: 'p',
        date: '2026-11-17',
        at: new Date(2026, 10, 17, 9).getTime(),
        repeat: 'every day',
      },
    ]);
    await checkReminders(now);
    const { getNotifications } = await import('./notifications');
    expect(getNotifications()).toHaveLength(1);
    expect(getReminders()).toMatchObject([{ date: '2026-11-21' }]);
  });
});
