// reminders set on a date in a page. this computer shows them when they are due, and any that came due
// while morrow was closed or the computer asleep as soon as it opens or wakes, kept in the notifications
// as missed. they are kept with the vault in .morrow/reminders.json, which stays on this computer, so a
// reminder of one vault waits for it while another is open
import { inlineText } from '../core/doc';
import { displayTitle } from '../core/model';
import type { DocNode, PageMeta } from '../core/model';
import { parseDateKey } from '../core/daily';
import { formatRepeat, nextOccurrence, parseRepeat } from '../core/repeat';
import { desktop } from './platform/desktop';
import { newId } from './platform/files';
import { getPreferences, readReminderList, setPreferences } from './platform/preferences';
import type { Reminder } from './platform/preferences';
import { dateLocale, t } from './i18n';
import { logNotifications, whileAwake } from './notifications';
import type { NewNotification } from './notifications';
import { getState } from './workspace';
import { zonedMoment } from './zones';

const FILE = '.morrow/reminders.json';
const CHECK_EVERY_MS = 30_000;

let list: Reminder[] = [];
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();

export function readReminders(raw: unknown): Reminder[] {
  return readReminderList((raw as { reminders?: unknown } | null)?.reminders);
}

export function writeReminders(reminders: Reminder[]): string {
  return `${JSON.stringify({ version: 1, reminders }, null, 2)}\n`;
}

// the ones in the list and in the file, the list's when both have one
const joined = (first: Reminder[], second: Reminder[]): Reminder[] => {
  const ids = new Set(first.map((item) => item.id));
  return [...first, ...second.filter((item) => !ids.has(item.id))];
};

function write(): Promise<void> {
  writing = writing
    .then(async () => {
      await desktop?.vault?.apply([{ op: 'write', path: FILE, text: writeReminders(list) }]);
    })
    .catch(() => undefined);
  return writing;
}

// reminders kept by this computer for every vault before they were kept with their vault move into this
// one's file when their page is in it, the others wait for their own vault to open
async function moveFromPreferences(): Promise<void> {
  const kept = getPreferences().reminders;
  if (!kept.length) return;
  let pages: Record<string, PageMeta>;
  try {
    pages = getState().pages;
  } catch {
    return;
  }
  const mine = kept.filter((item) => pages[item.pageId]);
  if (!mine.length) return;
  list = joined(list, mine);
  // taken out of the preferences only once they are in the file
  try {
    const results = await desktop?.vault?.apply([{ op: 'write', path: FILE, text: writeReminders(list) }]);
    const failed =
      Array.isArray(results) && results.some((result) => (result as { ok?: boolean })?.ok === false);
    if (!desktop?.vault || failed) return;
  } catch {
    return;
  }
  setPreferences({ reminders: kept.filter((item) => !pages[item.pageId]) });
}

export function loadReminders(): Promise<void> {
  loading ??= (async () => {
    try {
      const text = await desktop?.vault?.readText(FILE);
      if (text) list = joined(list, readReminders(JSON.parse(text)));
    } catch {
      // no reminders set in this vault yet
    }
    await moveFromPreferences();
  })();
  return loading;
}

export function getReminders(): Reminder[] {
  return list;
}

export function setReminders(next: Reminder[]): void {
  list = next.slice(0, 2000);
  void loadReminders().then(write);
}

// which task a reminder belongs to: its words as tasks read them. two tasks on one day in one page, as
// a daily note often has, each keep their own reminders, and a reminder set on a date itself has none
export function taskReminderKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function belongs(item: Reminder, pageId: string, date: string, task: string | null): boolean {
  return item.pageId === pageId && item.date === date && (item.task ?? null) === task;
}

export function remindersFor(pageId: string, date: string, task: string | null = null): Reminder[] {
  return getReminders().filter((item) => belongs(item, pageId, date, task));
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
  const reminders = getReminders().filter((item) => !belongs(item, pageId, date, null));
  setReminders([...reminders, { id: newId(), pageId, date, at, ...(repeat ? { repeat } : {}) }]);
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
  const reminders = getReminders().filter((item) => !belongs(item, pageId, date, task));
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
  setReminders([...reminders, ...added]);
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
  setReminders(getReminders().filter((item) => !gone.has(item.id)));
}

export function removeReminders(pageId: string, date: string, task: string | null = null): void {
  setReminders(getReminders().filter((item) => !belongs(item, pageId, date, task)));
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
        .map((child) => (child.type === 'hardBreak' || child.type === 'softBreak' ? '\n' : inlineText(child)))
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

// the reminders due by now go off, and repeating ones are set for their next day still to come. one missed
// many times while morrow was closed goes off once
function remind(now = Date.now()): void {
  const due = list.filter((item) => item.at <= now);
  if (!due.length) return;
  const again = due.flatMap((item) => {
    let next = nextReminder(item);
    for (let step = 0; next && next.at <= now && step < 400; step++) next = nextReminder(next);
    return next && next.at > now ? [next] : [];
  });
  setReminders([...list.filter((item) => item.at > now), ...again]);
  const { pages, docs } = getState();
  logNotifications(
    due.flatMap((item): NewNotification[] => {
      const page = pages[item.pageId];
      // a reminder on a page that has gone is let go quietly
      if (!page || page.trashedAt !== null) return [];
      const day = parseDateKey(item.date);
      const when = day
        ? day.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
        : item.date;
      // a task's reminder says the task, the date's words could be another task's on the same day
      const text = item.task?.slice(0, 120) || reminderText(docs[page.id], item.date);
      return [
        {
          kind: item.task ? 'task' : 'reminder',
          title: displayTitle(page),
          body: t('reminders.body', { date: text ?? when }),
          at: item.at,
          target: { pageId: page.id, date: item.date, ...(item.task ? { task: item.task } : {}) },
        },
      ];
    }),
    now,
  );
}

// reminders are only looked at once the vault's are read, or one could be set over them
export async function checkReminders(now = Date.now()): Promise<void> {
  await loadReminders();
  remind(now);
}

export function startReminders(): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  void loadReminders().then(() => {
    if (!stopped) stop = whileAwake(() => remind(), CHECK_EVERY_MS);
  });
  return () => {
    stopped = true;
    stop?.();
  };
}
