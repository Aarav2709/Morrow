// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, string>();
const notify = vi.fn();
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  delete (window as { morrow?: unknown }).morrow;
  vi.resetModules();
});

const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const rows = () => [...document.querySelectorAll<HTMLElement>('.notification-row')];
const button = (row: HTMLElement, label: string) =>
  [...row.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label,
  )!;

// a vault with a page on it, and two notifications morrow showed: a reminder on the page that went off while
// morrow was closed, and one for an event of a calendar from another app
async function mount() {
  vi.resetModules();
  files.clear();
  notify.mockClear();
  window.location.hash = '#/notifications';
  (window as unknown as { morrow: unknown }).morrow = {
    notify,
    vault: {
      readText: async (path: string) => files.get(path) ?? null,
      apply: async (ops: Array<{ op: string; path: string; text: string }>) => {
        for (const op of ops) if (op.op === 'write') files.set(op.path, op.text);
      },
    },
  };
  const { MemoryVault } = await import('../../storage/memoryVault');
  const { WorkspaceSession } = await import('../../storage/session');
  const { VaultRepository } = await import('../../storage/vaultRepository');
  const { setSession } = await import('../workspace');
  let seq = 0;
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  setSession(opened.value);
  opened.value.executeAll([
    { type: 'page.create', id: 'groceries', parentId: null, title: 'Groceries', now: 1 },
  ]);

  const notifications = await import('../notifications');
  const now = Date.now();
  notifications.logNotifications(
    [
      {
        kind: 'event',
        title: 'Carnival',
        body: 'Holidays',
        at: now,
        target: { calendarId: 'h', uid: 'c', date: '2027-02-08' },
      },
      {
        kind: 'reminder',
        title: 'Groceries',
        body: 'A reminder for Tuesday',
        at: now - 3 * 3_600_000,
        target: { pageId: 'groceries', date: '2026-11-10' },
      },
    ],
    now,
  );
  const { NotificationsView } = await import('./NotificationsView');
  const host = document.createElement('main');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(NotificationsView)));
  await flush();
  return notifications;
}

describe('the notifications page', () => {
  it('lists what went off, unread, with when it was due and whether it was missed', async () => {
    const notifications = await mount();
    expect(rows().map((row) => row.querySelector('.link-row-title')?.textContent)).toEqual([
      'Unread: CarnivalHolidays',
      'Unread: GroceriesA reminder for Tuesday',
    ]);
    expect(rows().every((row) => row.classList.contains('is-unread'))).toBe(true);
    expect(rows()[1]!.querySelector('.link-row-meta')?.textContent).toMatch(/^Missed, /);
    expect(rows()[0]!.querySelector('.link-row-meta')?.textContent).not.toMatch(/Missed/);

    // marked read and back, and kept in the vault's .morrow folder
    act(() => button(rows()[1]!, 'Mark read').click());
    expect(rows()[1]!.classList.contains('is-unread')).toBe(false);
    await notifications.flushNotifications();
    const saved = JSON.parse(files.get('.morrow/notifications.json')!) as { entries: { read: boolean }[] };
    expect(saved.entries.map((entry) => entry.read)).toEqual([false, true]);
    act(() => button(rows()[1]!, 'Mark unread').click());
    expect(rows()[1]!.classList.contains('is-unread')).toBe(true);

    act(() => button(document.querySelector<HTMLElement>('.collection-header')!, 'Mark all read').click());
    expect(rows().some((row) => row.classList.contains('is-unread'))).toBe(false);
  });

  it('opens the page at the date a reminder was set on, and an event on its day', async () => {
    await mount();
    act(() => rows()[1]!.querySelector<HTMLButtonElement>('.link-row')!.click());
    expect(decodeURIComponent(window.location.hash)).toBe('#/page/groceries?anchor=date:2026-11-10');
    expect(rows()[1]!.classList.contains('is-unread')).toBe(false);
    act(() => rows()[0]!.querySelector<HTMLButtonElement>('.link-row')!.click());
    expect(decodeURIComponent(window.location.hash)).toBe('#/tasks?day=2027-02-08&event=h/c');
  });

  it('snoozes one out of the count until later, and dismisses one for good', async () => {
    const notifications = await mount();
    act(() => button(rows()[0]!, 'Snooze').click());
    const hour = [...document.querySelectorAll<HTMLButtonElement>('.menu-item')].find(
      (item) => item.textContent === 'For an hour',
    )!;
    act(() => hour.click());
    expect(rows()[0]!.classList.contains('is-snoozed')).toBe(true);
    expect(rows()[0]!.querySelector('.link-row-meta')?.textContent).toMatch(/^Snoozed until /);
    const { unreadCount } = await import('../../core/notifications');
    expect(unreadCount(notifications.getNotifications(), Date.now())).toBe(1);

    // marked unread while snoozed, it comes back now rather than staying out of sight
    act(() => button(rows()[0]!, 'Mark unread').click());
    expect(rows()[0]!.classList.contains('is-snoozed')).toBe(false);
    expect(rows()[0]!.classList.contains('is-unread')).toBe(true);
    expect(notifications.getNotifications()[0]!.snoozedUntil).toBeUndefined();
    expect(unreadCount(notifications.getNotifications(), Date.now())).toBe(2);

    act(() => button(rows()[1]!, 'Dismiss').click());
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain('Carnival');
  });
});
