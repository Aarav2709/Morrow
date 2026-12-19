// makes the pages repeating templates are due for, when morrow opens and while it stays open
import { dueRecurrences, LAST_KEY, periodStart, repeatDatabase, withRecurrence } from '../core/recurring';
import type { Repeat } from '../core/recurring';
import type { Command } from '../core/commands';
import { displayTitle } from '../core/model';
import type { PageId } from '../core/model';
import { applyTemplate, fillExtra, fillTemplate, hasPlaceholder } from '../core/templates';
import { isEffectivelyTrashed } from '../core/tree';
import { templateRowCommands } from './operations';
import { newId } from './platform/files';
import { openPage } from './router';
import { toast } from './ui';
import { getState, runAll } from './workspace';
import { dateLocale, t } from './i18n';

// the new page's name says which period it is for, like "Weekly review, week of 19 October". a weekly
// template made on chosen days names the day instead
export function periodLabel(repeat: Repeat, date: Date, onDays = false): string {
  const start = periodStart(onDays ? 'daily' : repeat, date);
  if (repeat === 'monthly') return start.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
  const day = start.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  return repeat === 'weekly' && !onDays ? t('repeat.weekOf', { day }) : day;
}

export function makeDuePages(now = new Date()): void {
  const state = getState();
  const made: Array<{ id: PageId; title: string }> = [];
  for (const due of dueRecurrences(state, now)) {
    const { template, recurrence, key, day } = due;
    const usable = (page: PageId | null) =>
      page && state.pages[page] && !isEffectivelyTrashed(state.pages, page) ? page : null;
    const parent = usable(recurrence.into);
    // a template for a database makes a row of it, with the values the template gives its properties, and
    // so does one told to make its pages inside a database
    const database =
      usable(repeatDatabase(state, template, recurrence)) ??
      (parent && state.pages[parent]?.database ? parent : null);
    const id = newId();
    // a template whose title has {{date}} in it says where the date goes, the rest get it added at the end
    const title = hasPlaceholder(template.title)
      ? fillTemplate(template.title, { title: '', date: day }).trim()
      : `${displayTitle(template)}, ${periodLabel(recurrence.repeat, day, recurrence.on.length > 0)}`;
    const values = { title, date: day };
    const extra = fillExtra(template.extra, values);
    const make: Command[] | null = database
      ? templateRowCommands(database, template.id, { id, title, date: day, now: now.getTime() })
      : [
          {
            type: 'page.create',
            id,
            parentId: parent,
            now: now.getTime(),
            title,
            icon: template.icon,
            tags: template.tags,
            doc: applyTemplate(
              state.docs[template.id] ?? { type: 'doc', content: [{ type: 'paragraph' }] },
              values,
            ),
          },
          ...(Object.keys(extra).length
            ? [{ type: 'page.setFields' as const, id, extra, now: now.getTime() }]
            : []),
          ...(template.cover
            ? [{ type: 'page.setCover' as const, id, cover: template.cover, now: now.getTime() }]
            : []),
        ];
    if (!make) continue;
    const result = runAll([
      ...make,
      {
        type: 'page.setFields',
        id: template.id,
        extra: withRecurrence(template.extra, { [LAST_KEY]: key }),
        now: now.getTime(),
      },
    ]);
    if (result.ok) made.push({ id, title });
  }
  if (made.length === 1)
    toast(t('repeat.madeOne', { title: made[0]!.title }), {
      action: { label: t('common.open'), run: () => openPage(made[0]!.id) },
    });
  else if (made.length > 1) toast(t('repeat.madeMany', { length: made.length }));
}

// a template made from a time of day, like every monday from 9:00, is made within a minute of it
const CHECK_EVERY_MS = 60 * 1000;

// checks now, then every minute and whenever the window comes back, so a new day is noticed
export function startRecurring(): () => void {
  const check = () => makeDuePages();
  check();
  const timer = setInterval(check, CHECK_EVERY_MS);
  window.addEventListener('focus', check);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', check);
  };
}
