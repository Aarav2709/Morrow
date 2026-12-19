// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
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
    const { remindersFor, setRemindersAt } = await import('./reminders');
    const { setPreferences } = await import('./platform/preferences');
    setPreferences({ reminders: [] });
    setRemindersAt('p', day, [early(1), early(3), early(7), early(3)], null, 'Pay rent');
    const kept = remindersFor('p', day, 'Pay rent');
    expect(kept.map((item) => item.at).sort()).toEqual([early(7), early(3), early(1)]);
    expect(kept.every((item) => item.task === 'Pay rent')).toBe(true);
  });

  it('are kept apart for two tasks on the same day in one page, and from the date of its own', async () => {
    const { addReminder, remindersFor, removeReminders, setRemindersAt } = await import('./reminders');
    const { getPreferences, setPreferences } = await import('./platform/preferences');
    setPreferences({ reminders: [] });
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
    expect(getPreferences().reminders).toHaveLength(3);
  });

  it('take the ones set before they knew their task, but not a later one set on the date', async () => {
    const { forgetReminders, remindersFor, setRemindersAt, taskReminders } = await import('./reminders');
    const { getPreferences, setPreferences } = await import('./platform/preferences');
    setPreferences({ reminders: [] });
    // from before, a day early and at the start, and one at 18:00 from the date's menu
    setRemindersAt('p', day, [early(1), start]);
    const evening = { id: 'evening', pageId: 'p', date: day, at: new Date(2099, 2, 10, 18).getTime() };
    setPreferences({ reminders: [...getPreferences().reminders, evening] });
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

  it('are read back with their task after morrow opens again', async () => {
    const { setRemindersAt } = await import('./reminders');
    const { setPreferences } = await import('./platform/preferences');
    setPreferences({ reminders: [] });
    setRemindersAt('p', day, [early(1)], null, 'Pay rent');
    const saved = JSON.parse(localStorage.getItem('morrow.preferences')!) as {
      reminders: { task?: unknown }[];
    };
    expect(saved.reminders[0]!.task).toBe('Pay rent');
    // one with a task that is not words is let go, others are kept as they were
    saved.reminders.push({ ...saved.reminders[0]!, task: 5 });
    localStorage.setItem('morrow.preferences', JSON.stringify(saved));
    vi.resetModules();
    const { getPreferences } = await import('./platform/preferences');
    expect(getPreferences().reminders.map((item) => item.task)).toEqual(['Pay rent']);
  });
  it('say the task they are for when they go off, not the first words on that day', async () => {
    vi.resetModules();
    const notify = vi.fn();
    const host = window as { morrow?: unknown };
    host.morrow = { notify };
    // a daily note with two tasks on the same day, the second one's reminder is due
    vi.doMock('./workspace', () => ({
      getState: () => ({
        pages: { p: { id: 'p', title: 'Today', trashedAt: null } },
        docs: {
          p: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Pay rent ' },
                  { type: 'dateMention', attrs: { date: day } },
                ],
              },
            ],
          },
        },
      }),
    }));
    try {
      const { startReminders } = await import('./reminders');
      const { getPreferences, setPreferences } = await import('./platform/preferences');
      setPreferences({
        reminders: [{ id: 'a', pageId: 'p', date: day, at: Date.now() - 1000, task: 'Call mum' }],
      });
      startReminders()();
      expect(notify).toHaveBeenCalledOnce();
      expect(notify.mock.calls[0]![1]).toContain('Call mum');
      expect(notify.mock.calls[0]![1]).not.toContain('Pay rent');
      expect(getPreferences().reminders).toHaveLength(0);
    } finally {
      vi.doUnmock('./workspace');
      delete host.morrow;
      vi.resetModules();
    }
  });
});
