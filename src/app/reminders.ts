// reminders set on a date in a page. this computer shows them when they are due, and any that came due
// while morrow was closed as soon as it opens
import { inlineText } from '../core/doc';
import { displayTitle } from '../core/model';
import type { DocNode } from '../core/model';
import { parseDateKey } from '../core/daily';
import { formatRepeat, nextOccurrence, parseRepeat } from '../core/repeat';
import { desktop } from './platform/desktop';
import { newId } from './platform/files';
import { getPreferences, setPreferences } from './platform/preferences';
import type { Reminder } from './platform/preferences';
import { dateLocale, t } from './i18n';
import { getState } from './workspace';
import { zonedMoment } from './zones';

const CHECK_EVERY_MS = 30_000;

// which task a reminder belongs to: its words as tasks read them. two tasks on one day in one page, as
// a daily note often has, each keep their own reminders, and a reminder set on a date itself has none
export function taskReminderKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function belongs(item: Reminder, pageId: string, date: string, task: string | null): boolean {
  return item.pageId === pageId && item.date === date && (item.task ?? null) === task;
}

export function remindersFor(pageId: string, date: string, task: string | null = null): Reminder[] {
  return getPreferences().reminders.filter((item) => belongs(item, pageId, date, task));
}

// the reminders a task has. ones set before reminders knew their task are kept on the day alone, and the
// task takes those due by the time it starts. one later in the day was set on the date itself, and an
// all-day task would move it back to the morning, so it stays the date's
export function taskReminders(
  pageId: string,
  date: string,
  text: string,
  start: number,
): { list: Reminder[]; untold: boolean } {
  const own = remindersFor(pageId, date, taskReminderKey(text));
  if (own.length) return { list: own, untold: false };
  return { list: remindersFor(pageId, date).filter((item) => item.at <= start), untold: true };
}

// a reminder on the day at the given time. a date that repeats reminds again on each of its days
export function addReminder(
  pageId: string,
  date: string,
  hour: number,
  minute = 0,
  repeat?: string | null,
): void {
  const day = parseDateKey(date);
  if (!day) return;
  // in the time zone picked in settings, or this computer's
  const at = zonedMoment(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
  const reminders = getPreferences().reminders.filter((item) => !belongs(item, pageId, date, null));
  setPreferences({
    reminders: [...reminders, { id: newId(), pageId, date, at, ...(repeat ? { repeat } : {}) }],
  });
}

// a task's reminders, as many as it has, such as a week before it and half an hour before. they replace
// the ones it had
export function setRemindersAt(
  pageId: string,
  date: string,
  ats: number[],
  repeat?: string | null,
  task: string | null = null,
): void {
  const reminders = getPreferences().reminders.filter((item) => !belongs(item, pageId, date, task));
  // one whose moment has passed, a week early for a task tomorrow, waits for the date's next time if it
  // repeats, and is left out if not
  const added = [...new Set(ats)].flatMap((at): Reminder[] => {
    let item: Reminder | null = {
      id: newId(),
      pageId,
      date,
      at,
      ...(repeat ? { repeat } : {}),
      ...(task !== null ? { task } : {}),
    };
    for (let step = 0; item && item.at <= Date.now() && step < 400; step++) item = nextReminder(item);
    return item && item.at > Date.now() ? [item] : [];
  });
  setPreferences({ reminders: [...reminders, ...added] });
}

// the reminder a repeating one leaves behind when it goes off, as long before the date's next day as it
// was before this one, so one set a day early stays a day early
export function nextReminder(item: Reminder): Reminder | null {
  const parsed = item.repeat ? parseRepeat(item.repeat) : null;
  const fired = new Date(item.at);
  const next = parsed ? nextOccurrence(item.date, parsed.rule, fired) : null;
  const day = next ? parseDateKey(next.date) : null;
  const was = parseDateKey(item.date);
  if (!next || !day || !was) return null;
  const at = (on: Date) =>
    zonedMoment(on.getFullYear(), on.getMonth(), on.getDate(), fired.getHours(), fired.getMinutes());
  return {
    id: newId(),
    pageId: item.pageId,
    date: next.date,
    at: item.at + at(day) - at(was),
    repeat: formatRepeat(next.rule),
    ...(item.task !== undefined ? { task: item.task } : {}),
  };
}

export function forgetReminders(ids: string[]): void {
  if (!ids.length) return;
  const gone = new Set(ids);
  setPreferences({ reminders: getPreferences().reminders.filter((item) => !gone.has(item.id)) });
}

export function removeReminders(pageId: string, date: string, task: string | null = null): void {
  setPreferences({
    reminders: getPreferences().reminders.filter((item) => !belongs(item, pageId, date, task)),
  });
}

// the words written before the date in the page, "Food for cats" in "Food for cats @Tuesday", so the
// notification says what the reminder is about. null when the date stands alone
export function reminderText(doc: DocNode | undefined, date: string): string | null {
  let found: string | null = null;
  const visit = (node: DocNode): void => {
    if (found !== null) return;
    const children = node.content ?? [];
    const at = children.findIndex((child) => child.type === 'dateMention' && child.attrs?.date === date);
    if (at >= 0) {
      const before = children
        .slice(0, at)
        .map((child) => (child.type === 'hardBreak' ? '\n' : inlineText(child)))
        .join('')
        .split('\n')
        .pop()!
        .replace(/[\s,:;–—-]+$/, '')
        .trim();
      found = before.slice(0, 120);
      return;
    }
    children.forEach(visit);
  };
  if (doc) visit(doc);
  return found || null;
}

function remind(now = Date.now()): void {
  const { reminders } = getPreferences();
  const due = reminders.filter((item) => item.at <= now);
  if (!due.length) return;
  // repeating ones are set again for their next day
  const again = due.flatMap((item) => nextReminder(item) ?? []);
  setPreferences({ reminders: [...reminders.filter((item) => item.at > now), ...again] });
  const { pages } = getState();
  for (const item of due) {
    const page = pages[item.pageId];
    // a reminder on a page that has gone is let go quietly
    if (!page || page.trashedAt !== null) continue;
    const day = parseDateKey(item.date);
    const when = day
      ? day.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
      : item.date;
    // a task's reminder says the task, the date's words could be another task's on the same day
    const text = item.task?.slice(0, 120) || reminderText(getState().docs[page.id], item.date);
    desktop?.notify?.(displayTitle(page), t('reminders.body', { date: text ?? when }), page.id);
  }
}

export function startReminders(): () => void {
  remind();
  const timer = setInterval(() => remind(), CHECK_EVERY_MS);
  return () => clearInterval(timer);
}
