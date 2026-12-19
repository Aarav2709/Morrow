// every notification morrow shows is also kept in a list, so one that went off while morrow was closed, the
// computer was asleep or you were looking away still waits to be seen. kept for this computer in
// .morrow/notifications.json, which does not sync, as each computer shows its own
import { useSyncExternalStore } from 'react';
import {
  addNotifications,
  readNotifications,
  snoozeTime,
  unreadCount,
  wakeSnoozed,
  wasMissed,
  writeNotifications,
} from '../core/notifications';
import type { NotificationEntry, SnoozeChoice } from '../core/notifications';
import { t, tp } from './i18n';
import { desktop } from './platform/desktop';
import { newId } from './platform/files';

const FILE = '.morrow/notifications.json';
const CHECK_EVERY_MS = 30_000;
// more than this many missed at once are told in one notification, not a stack of them
const MAX_TOLD_APART = 3;
// focusing the window looks again, but not more often than this
const AGAIN_AFTER_MS = 5_000;

let entries: NotificationEntry[] = [];
let loading: Promise<void> | null = null;
let saving: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();
let badge: number | null = null;
const listeners = new Set<() => void>();

function publish(next: NotificationEntry[]): void {
  entries = next;
  syncBadge();
  listeners.forEach((listener) => listener());
}

// the unread count on the taskbar or dock icon, set again only when it changes
function syncBadge(): void {
  const count = unreadCount(entries, Date.now());
  if (count === badge) return;
  badge = count;
  desktop?.setBadge?.(count);
}

export function loadNotifications(): Promise<void> {
  loading ??= (async () => {
    try {
      const text = await desktop?.vault?.readText(FILE);
      // any logged while the file was being read are kept with the ones in it
      if (text) publish(addNotifications(readNotifications(JSON.parse(text)), entries));
    } catch {
      // nothing logged on this computer yet
    }
  })();
  return loading;
}

function write(): Promise<void> {
  writing = writing
    .then(async () => {
      await loadNotifications();
      await desktop?.vault?.apply([{ op: 'write', path: FILE, text: writeNotifications(entries) }]);
    })
    .catch(() => undefined);
  return writing;
}

// changes come in bursts, several reminders at once or a few clicks in the list, and are written once
function save(next: NotificationEntry[]): void {
  publish(next);
  if (saving) clearTimeout(saving);
  saving = setTimeout(() => {
    saving = null;
    void write();
  }, 300);
}

// writes what is waiting at once, for tests and before morrow closes
export function flushNotifications(): Promise<void> {
  if (saving) {
    clearTimeout(saving);
    saving = null;
    return write();
  }
  return writing;
}

export function getNotifications(): NotificationEntry[] {
  return entries;
}

export interface NewNotification {
  kind: NotificationEntry['kind'];
  title: string;
  body: string;
  // when it was due, now for one that goes off on time
  at?: number;
  target?: NotificationEntry['target'];
}

// shows each by the system and keeps it in the list as unread. ones that came due while morrow was closed
// or asleep are marked missed, and many of them at once are told in a single notification
export function logNotifications(fresh: NewNotification[], now = Date.now()): void {
  if (!fresh.length) return;
  const logged = fresh.map((item): NotificationEntry => ({
    id: newId(),
    kind: item.kind,
    title: item.title,
    body: item.body,
    at: item.at ?? now,
    firedAt: now,
    read: false,
    missed: wasMissed(item.at ?? now, now),
    target: item.target ?? {},
  }));
  const missed = logged.filter((entry) => entry.missed);
  const together = missed.length > MAX_TOLD_APART;
  for (const entry of logged)
    if (!together || !entry.missed) desktop?.notify?.(entry.title, entry.body, entry.target.pageId ?? null);
  if (together)
    desktop?.notify?.(
      t('notifications.missedTitle'),
      tp('notifications.missedBody', missed.length, { count: missed.length }),
      null,
    );
  void loadNotifications();
  save(addNotifications(entries, logged));
}

// marking a snoozed one unread brings it back now, or it would stay out of sight with nothing changed
export function markRead(id: string, read = true): void {
  const changes = (entry: NotificationEntry) =>
    entry.id === id && (entry.read !== read || (!read && entry.snoozedUntil !== undefined));
  if (!entries.some(changes)) return;
  save(
    entries.map((entry) => {
      if (!changes(entry)) return entry;
      if (read) return { ...entry, read };
      const { snoozedUntil: _gone, ...rest } = entry;
      return { ...rest, read };
    }),
  );
}

export function markAllRead(): void {
  if (entries.every((entry) => entry.read)) return;
  save(entries.map((entry) => (entry.read ? entry : { ...entry, read: true })));
}

export function dismissNotification(id: string): void {
  save(entries.filter((entry) => entry.id !== id));
}

export function clearNotifications(): void {
  if (entries.length) save([]);
}

// put off until later, when it goes off again and is unread once more
export function snoozeNotification(id: string, choice: SnoozeChoice, now = new Date()): number {
  const until = snoozeTime(choice, now);
  save(entries.map((entry) => (entry.id === id ? { ...entry, read: true, snoozedUntil: until } : entry)));
  return until;
}

function wake(now = Date.now()): void {
  const { entries: next, woke } = wakeSnoozed(entries, now);
  if (!woke.length) return syncBadge();
  for (const entry of woke) desktop?.notify?.(entry.title, entry.body, entry.target.pageId ?? null);
  save(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  void loadNotifications();
  return () => listeners.delete(listener);
};

export function useNotifications(): NotificationEntry[] {
  return useSyncExternalStore(subscribe, () => entries);
}

export function useUnreadCount(): number {
  return useSyncExternalStore(subscribe, () => unreadCount(entries, Date.now()));
}

// runs a check now, every so often, and as soon as the computer wakes or morrow is looked at again. a timer
// does not run while the computer sleeps, so waking shows as the window coming back or the next tick
export function whileAwake(check: () => void, everyMs: number): () => void {
  let last = Date.now();
  const again = () => {
    if (Date.now() - last < AGAIN_AFTER_MS) return;
    last = Date.now();
    check();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') again();
  };
  check();
  const timer = setInterval(() => {
    last = Date.now();
    check();
  }, everyMs);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', again);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', again);
  };
}

// snoozed notifications come back when their time comes, and the badge follows the list
export function startNotifications(): () => void {
  void loadNotifications().then(() => wake());
  return whileAwake(() => wake(), CHECK_EVERY_MS);
}
