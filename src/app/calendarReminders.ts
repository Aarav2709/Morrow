// reminders for events of calendars from other apps go off from the events as last fetched. nothing is
// fetched for them, a followed calendar is only fetched again when the tasks calendar is shown
import { dueEventReminders, eventStart } from '../core/icsReminders';
import type { DueEventReminder } from '../core/icsReminders';
import { getCalendarReminders, getCalendars, loadCalendarReminders, loadCalendars } from './calendars';
import { dateLocale, t } from './i18n';
import { logNotifications, whileAwake } from './notifications';
import { vaultKey } from './platform/vaultStorage';

const KEY = 'morrow.calendarReminders';
const CHECK_EVERY_MS = 30_000;
// reminders missed while morrow was closed are looked for this far back, no further
const CATCH_UP_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TOLD = 500;

// kept for each vault, one that came due while another vault was open is told when its own opens
interface Told {
  // when reminders were last looked for on this computer
  checkedAt: number;
  // the ones that went off, so none goes off twice, also if the clock is turned back
  keys: string[];
}

function readTold(): Told | null {
  try {
    const raw = JSON.parse(localStorage.getItem(vaultKey(KEY)) ?? 'null') as Partial<Told> | null;
    if (!raw || typeof raw.checkedAt !== 'number') return null;
    return {
      checkedAt: raw.checkedAt,
      keys: Array.isArray(raw.keys) ? raw.keys.filter((key): key is string => typeof key === 'string') : [],
    };
  } catch {
    return null;
  }
}

function writeTold(told: Told): void {
  try {
    localStorage.setItem(vaultKey(KEY), JSON.stringify({ ...told, keys: told.keys.slice(-MAX_TOLD) }));
  } catch {
    // looked for again next time, the keys keep any from going off twice
  }
}

// what the notification says under the event's title: its calendar and when it is
export function eventReminderBody(item: Pick<DueEventReminder, 'feed' | 'event'>): string {
  const start = eventStart(item.event);
  const when =
    start === null
      ? item.event.date
      : new Date(start).toLocaleString(dateLocale(), {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          ...(item.event.time ? { hour: 'numeric', minute: '2-digit' } : {}),
        });
  return t('tasks.eventReminderBody', { calendar: item.feed.name, when });
}

export async function checkCalendarReminders(now = Date.now()): Promise<void> {
  await Promise.all([loadCalendars(), loadCalendarReminders()]);
  const told = readTold();
  // the first time, only reminders from now on go off, not every one the calendars ever had
  if (!told) return writeTold({ checkedAt: now, keys: [] });
  const since = Math.max(told.checkedAt, now - CATCH_UP_MS);
  const fresh = dueEventReminders(getCalendars(), getCalendarReminders(), since, now).filter(
    (item) => !told.keys.includes(item.key),
  );
  logNotifications(
    fresh.map((item) => ({
      kind: 'event' as const,
      title: item.event.title || t('tasks.untitledEvent'),
      body: eventReminderBody(item),
      at: item.at,
      target: { calendarId: item.feed.id, uid: item.event.uid, date: item.event.date },
    })),
    now,
  );
  writeTold({
    checkedAt: Math.max(now, told.checkedAt),
    keys: [...told.keys, ...fresh.map((item) => item.key)],
  });
}

export function startCalendarReminders(): () => void {
  return whileAwake(() => void checkCalendarReminders().catch(() => undefined), CHECK_EVERY_MS);
}
