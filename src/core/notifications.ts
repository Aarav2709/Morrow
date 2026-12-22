// what morrow told you and when, kept on this computer so a reminder that went off while you were away still
// waits to be seen. reading and writing the log, what counts as unread, and snoozed ones coming back

export const NOTIFICATION_KINDS = ['reminder', 'task', 'event', 'formula'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

// where a notification leads: a page, the date or task on it, or an event of a calendar from another app
export interface NotificationTarget {
  pageId?: string;
  date?: string;
  task?: string;
  calendarId?: string;
  uid?: string;
}

export interface NotificationEntry {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  // when it was due, and when it went off, later when morrow was closed or the computer asleep
  at: number;
  firedAt: number;
  read: boolean;
  missed: boolean;
  // put off until then, it is out of the count and goes off again at that time
  snoozedUntil?: number;
  target: NotificationTarget;
}

export const MAX_NOTIFICATIONS = 300;
// a reminder looked for this long after it was due did not go off on time, morrow was closed or asleep
export const LATE_MS = 2 * 60 * 1000;

export const SNOOZE_CHOICES = ['10m', '1h', 'tomorrow'] as const;
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number];

export function wasMissed(at: number, firedAt: number): boolean {
  return firedAt - at > LATE_MS;
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

function readTarget(raw: unknown): NotificationTarget {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const target: NotificationTarget = {};
  for (const key of ['pageId', 'date', 'task', 'calendarId', 'uid'] as const)
    if (typeof source[key] === 'string') target[key] = text(source[key], 500);
  return target;
}

// the log as kept in .morrow/notifications.json, anything that is not a notification is let go
export function readNotifications(raw: unknown): NotificationEntry[] {
  const list = (raw as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list
    .flatMap((item: Partial<NotificationEntry> | null): NotificationEntry[] => {
      if (
        !item ||
        typeof item.id !== 'string' ||
        seen.has(item.id) ||
        !NOTIFICATION_KINDS.includes(item.kind as NotificationKind) ||
        typeof item.at !== 'number' ||
        typeof item.firedAt !== 'number'
      )
        return [];
      seen.add(item.id);
      return [
        {
          id: item.id,
          kind: item.kind!,
          title: text(item.title, 200),
          body: text(item.body, 500),
          at: item.at,
          firedAt: item.firedAt,
          read: item.read === true,
          missed: item.missed === true,
          ...(typeof item.snoozedUntil === 'number' ? { snoozedUntil: item.snoozedUntil } : {}),
          target: readTarget(item.target),
        },
      ];
    })
    .slice(0, MAX_NOTIFICATIONS);
}

export function writeNotifications(entries: NotificationEntry[]): string {
  return `${JSON.stringify({ version: 1, entries: entries.slice(0, MAX_NOTIFICATIONS) }, null, 2)}\n`;
}

export function isSnoozed(entry: NotificationEntry, now: number): boolean {
  return entry.snoozedUntil !== undefined && entry.snoozedUntil > now;
}

export function unreadCount(entries: NotificationEntry[], now: number): number {
  return entries.filter((entry) => !entry.read && !isSnoozed(entry, now)).length;
}

// newest first. one logged again under the same id takes the place of the old one
export function addNotifications(
  entries: NotificationEntry[],
  fresh: NotificationEntry[],
): NotificationEntry[] {
  const ids = new Set(fresh.map((entry) => entry.id));
  return [...fresh, ...entries.filter((entry) => !ids.has(entry.id))]
    .sort((a, b) => b.firedAt - a.firedAt)
    .slice(0, MAX_NOTIFICATIONS);
}

// snoozed ones whose time has come go off again as new and unread
export function wakeSnoozed(
  entries: NotificationEntry[],
  now: number,
): { entries: NotificationEntry[]; woke: NotificationEntry[] } {
  const woke = entries
    .filter((entry) => entry.snoozedUntil !== undefined && entry.snoozedUntil <= now)
    .map(({ snoozedUntil: _gone, ...entry }) => ({ ...entry, read: false, firedAt: now }));
  if (!woke.length) return { entries, woke };
  return { entries: addNotifications(entries, woke), woke };
}

// when a snooze ends: in ten minutes, in an hour, or at nine the next morning
export function snoozeTime(choice: SnoozeChoice, now: Date): number {
  if (choice === '10m') return now.getTime() + 10 * 60 * 1000;
  if (choice === '1h') return now.getTime() + 60 * 60 * 1000;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0).getTime();
}
