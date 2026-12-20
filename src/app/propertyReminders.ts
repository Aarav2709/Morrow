// a database's date property can remind on this computer before each row's date, such as a day before a row is
// due. the moments are worked out from the rows each time they are looked at, so a date changed in another app,
// by a bulk edit or by an automation moves its reminder with it. when they were last looked at is kept on this
// computer, so one that came due while morrow was closed goes off as it opens, as long as its date isn't over
import { rowsOf } from '../core/database';
import { dateOver, remindMoments } from '../core/dates';
import { displayTitle } from '../core/model';
import type { WorkspaceState } from '../core/model';
import { describeDateValue } from './dateValues';
import { t } from './i18n';
import { logNotifications, whileAwake } from './notifications';
import { getPreferences } from './platform/preferences';
import { vaultKey } from './platform/vaultStorage';
import { getState } from './workspace';
import { zonedMoment } from './zones';

const KEY = 'morrow.dateReminders';
const CHECK_EVERY_MS = 30_000;
// a long time closed doesn't bring a flood of them at once
const MOST_AT_ONCE = 20;

export interface DateReminder {
  key: string;
  pageId: string;
  title: string;
  body: string;
  at: number;
}

// the reminders that came due after from and by now. a late one, due before the last look, goes off only while
// its date is still to come or going on
export function dueDateReminders(
  state: WorkspaceState,
  from: number,
  now: number,
  zone: string | null = getPreferences().timeZone,
): DateReminder[] {
  const out: DateReminder[] = [];
  for (const page of Object.values(state.pages)) {
    if (page.kind !== 'database' || !page.database || page.trashedAt !== null) continue;
    const props = page.database.properties.filter((prop) => prop.type === 'date' && prop.remind?.length);
    if (!props.length) continue;
    for (const row of rowsOf(state, page.id)) {
      if (row.trashedAt !== null || row.archivedAt !== null) continue;
      for (const prop of props) {
        const value = row.properties[prop.id] ?? null;
        const moments = remindMoments(prop, value, zonedMoment, zone).filter((at) => at > from && at <= now);
        if (!moments.length) continue;
        const over = dateOver(prop, value, zonedMoment, zone);
        const late = now - CHECK_EVERY_MS * 2;
        for (const at of moments) {
          if (at < late && over !== null && over < now) continue;
          out.push({
            key: `${row.id}:${prop.id}:${at}`,
            pageId: row.id,
            title: displayTitle(row),
            body: t('dateProperty.reminderBody', { name: prop.name, date: describeDateValue(prop, value) }),
            at,
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// each vault was last looked at when it was last open, not when any of them was
function lastLook(): number | null {
  try {
    const raw = Number(localStorage.getItem(vaultKey(KEY)));
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  } catch {
    return null;
  }
}

function check(now = Date.now()): void {
  let state: WorkspaceState;
  try {
    state = getState();
  } catch {
    return;
  }
  // the first look on this computer starts from now, so dates long past don't all go off at once
  const from = lastLook() ?? now;
  try {
    localStorage.setItem(vaultKey(KEY), String(now));
  } catch {
    // looked at again from the same moment next time, at worst
  }
  // kept in the notifications like every other reminder, one missed while morrow was closed too
  logNotifications(
    dueDateReminders(state, Math.min(from, now), now)
      .slice(-MOST_AT_ONCE)
      .map(({ title, body, at, pageId }) => ({
        kind: 'reminder' as const,
        title,
        body,
        at,
        target: { pageId },
      })),
    now,
  );
}

export function startDateReminders(): () => void {
  return whileAwake(() => check(), CHECK_EVERY_MS);
}
