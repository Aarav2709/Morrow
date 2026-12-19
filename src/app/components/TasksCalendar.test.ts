// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateKey } from '../../core/daily';
import { emptyWorkspace } from '../../core/model';

const files = new Map<string, string>();
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

// the tasks calendar of a vault that follows a calendar of holidays, with one today
async function mount(focus: { day: string; event: string | null } | null = null) {
  vi.resetModules();
  const today = dateKey(new Date());
  files.clear();
  files.set(
    '.morrow/calendars.json',
    JSON.stringify({
      calendars: [
        {
          id: 'h',
          name: 'Holidays',
          url: 'https://example.com/holidays.ics',
          updatedAt: Date.now(),
          events: [{ date: today, time: null, title: 'Carnival', description: 'Samba all day', uid: 'c' }],
        },
      ],
    }),
  );
  (window as unknown as { morrow: unknown }).morrow = {
    vault: {
      readText: async (path: string) => files.get(path) ?? null,
      apply: async (ops: Array<{ op: string; path: string; text: string }>) => {
        for (const op of ops) if (op.op === 'write') files.set(op.path, op.text);
      },
    },
  };
  const { TasksCalendar } = await import('./TasksCalendar');
  const host = document.createElement('main');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(createElement(TasksCalendar, { mode: 'week', tasks: [], state: emptyWorkspace(), focus })),
  );
  await flush();
  return host;
}

const option = (label: string) =>
  [...document.querySelectorAll<HTMLLabelElement>('.reminder-option')].find(
    (item) => item.textContent === label,
  )!;

describe('an event from a followed calendar', () => {
  it('opens to set its own reminders, kept beside the calendar, which stays as it was', async () => {
    const host = await mount();
    const before = files.get('.morrow/calendars.json');
    const chip = host.querySelector<HTMLButtonElement>('button.calendar-chip.is-event')!;
    expect(chip.textContent).toBe('Carnival');
    act(() => chip.click());
    const panel = document.querySelector<HTMLElement>('.event-reminders')!;
    // what the calendar says is shown, never as something to edit
    expect(panel.textContent).toContain('Carnival');
    expect(panel.textContent).toContain('Samba all day');
    expect(panel.querySelector('input[type="text"], textarea')).toBeNull();

    act(() => panel.querySelector<HTMLButtonElement>('.reminder-field')!.click());
    act(() => option('A day before').querySelector('input')!.click());
    await flush();
    expect(JSON.parse(files.get('.morrow/calendar-reminders.json')!)).toEqual({
      feeds: { 'https://example.com/holidays.ics': { default: [], events: { 'title:carnival': [1440] } } },
    });
    expect(files.get('.morrow/calendars.json')).toBe(before);
    // the event shows it has reminders
    expect(host.querySelector('button.calendar-chip.is-event .calendar-chip-bell')).not.toBeNull();

    // escape in the list of reminders closes only the list
    act(() => {
      option('A day before')
        .querySelector('input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('.reminder-options')).toBeNull();
    expect(document.querySelector('.event-reminders')).not.toBeNull();

    // its own reminders can give way to the calendar's again
    act(() => document.querySelector<HTMLButtonElement>('.event-reminders-reset')!.click());
    await flush();
    expect(JSON.parse(files.get('.morrow/calendar-reminders.json')!)).toEqual({ feeds: {} });
  });

  it('opens by itself on its day when a notification of it was clicked', async () => {
    await mount({ day: dateKey(new Date()), event: 'h/c' });
    const panel = document.querySelector('.event-reminders');
    expect(panel?.textContent).toContain('Carnival');
  });

  it('opens from the day picked as well', async () => {
    const host = await mount();
    act(() => host.querySelector<HTMLButtonElement>('.tasks-agenda-event-button')!.click());
    expect(document.querySelector('.event-reminders')?.textContent).toContain('Holidays');
  });
});
