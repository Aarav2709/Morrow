import { Repeat as RepeatIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { displayTitle } from '../../core/model';
import type { PageId, PageMeta } from '../../core/model';
import {
  AT_KEY,
  INTO_KEY,
  LAST_KEY,
  ON_KEY,
  pagePath,
  recurrenceOf,
  REPEAT_KEY,
  REPEATS,
  timeOfDayText,
  WEEKDAY_NAMES,
  withRecurrence,
} from '../../core/recurring';
import type { Repeat } from '../../core/recurring';
import { foldText } from '../../core/search';
import { findTemplatesPage, templateDatabase } from '../../core/templates';
import { flattenTree, isDescendantOf } from '../../core/tree';
import { run, useWorkspace } from '../workspace';
import { Popover } from './Popover';
import { Select } from './Select';
import { dateLocale, t } from '../i18n';
import type { TranslationKey } from '../i18n';

const REPEAT_LABELS: Record<Repeat | 'off', TranslationKey> = {
  off: 'repeat.never',
  daily: 'repeat.everyDay',
  weekdays: 'repeat.everyWeekday',
  weekly: 'repeat.everyWeek',
  monthly: 'repeat.everyMonth',
};

// the week from monday, with the days named in the language of the app. 4 january 2026 was a sunday
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const dayName = (day: number, weekday: 'short' | 'long') =>
  new Date(2026, 0, 4 + day).toLocaleDateString(dateLocale(), { weekday });

function saveRecurrence(page: PageMeta, changes: Parameters<typeof withRecurrence>[1]): void {
  run({ type: 'page.setFields', id: page.id, extra: withRecurrence(page.extra, changes), now: Date.now() });
}

// on a template: how often it makes a page by itself, on which days and from what time, and where those
// pages go. a template for a database makes rows of it unless it is told otherwise
export function RepeatBar({ page, editable }: { page: PageMeta; editable: boolean }) {
  const state = useWorkspace();
  const recurrence = recurrenceOf(state, page);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const save = (changes: Parameters<typeof withRecurrence>[1]) => saveRecurrence(page, changes);
  const into = recurrence?.into ? state.pages[recurrence.into] : null;
  const databaseId = templateDatabase(state, page);
  const database = databaseId ? state.pages[databaseId] : null;
  const toggleDay = (day: number) => {
    const days = recurrence?.on ?? [];
    const next = days.includes(day) ? days.filter((each) => each !== day) : [...days, day];
    save({
      [ON_KEY]: next.length
        ? WEEK.filter((each) => next.includes(each)).map((each) => WEEKDAY_NAMES[each]!)
        : null,
    });
  };
  return (
    <div className="repeat-bar">
      <RepeatIcon size={14} aria-hidden="true" />
      <Select<Repeat | 'off'>
        label={t('repeat.repeat')}
        value={recurrence?.repeat ?? 'off'}
        options={(['off', ...REPEATS] as const).map((value) => ({ value, label: t(REPEAT_LABELS[value]) }))}
        disabled={!editable}
        onChange={(value) =>
          save(
            value === 'off'
              ? { [REPEAT_KEY]: null, [INTO_KEY]: null, [LAST_KEY]: null, [ON_KEY]: null, [AT_KEY]: null }
              : { [REPEAT_KEY]: value, ...(value === 'weekly' ? {} : { [ON_KEY]: null }) },
          )
        }
      />
      {recurrence?.repeat === 'weekly' && (
        <>
          <span className="muted">{t('repeat.on')}</span>
          <span className="repeat-picks" role="group" aria-label={t('repeat.onDays')}>
            {WEEK.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={recurrence.on.includes(day)}
                aria-label={dayName(day, 'long')}
                title={dayName(day, 'long')}
                className={recurrence.on.includes(day) ? 'is-active' : ''}
                disabled={!editable}
                onClick={() => toggleDay(day)}
              >
                {dayName(day, 'short')}
              </button>
            ))}
          </span>
        </>
      )}
      {recurrence && (
        <>
          <span className="muted">{t('repeat.at')}</span>
          {/* kept when the field is left, as a time half typed in reads as no time at all */}
          <input
            key={String(recurrence.at)}
            type="time"
            className="text-input small"
            aria-label={t('repeat.timeOfDay')}
            title={t('repeat.timeHint')}
            disabled={!editable}
            defaultValue={recurrence.at === null ? '' : timeOfDayText(recurrence.at)}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            onBlur={(event) => {
              const value = event.currentTarget.value || null;
              if (value !== (recurrence.at === null ? null : timeOfDayText(recurrence.at)))
                save({ [AT_KEY]: value });
            }}
          />
          <span className="muted">
            {database && !into ? t('repeat.makesRowIn') : t('repeat.makesPageIn')}
          </span>
          <button
            type="button"
            className="button small"
            disabled={!editable}
            onClick={(event) => setPicking(event.currentTarget)}
          >
            {into ? displayTitle(into) : database ? displayTitle(database) : t('repeat.topLevel')}
          </button>
        </>
      )}
      {picking && (
        <Popover
          anchor={picking}
          onClose={() => setPicking(null)}
          label={t('repeat.whereNewPagesGo')}
          className="repeat-picker"
        >
          <DestinationList
            exclude={findTemplatesPage(state)?.id ?? null}
            first={database ? displayTitle(database) : t('dialogs.move.topLevel')}
            onPick={(id) => {
              // the template's own database is where its rows go anyway, so it is not written down
              save({ [INTO_KEY]: id && id !== databaseId ? `[[${pagePath(state, id)}]]` : null });
              setPicking(null);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

function DestinationList({
  exclude,
  first,
  onPick,
}: {
  exclude: PageId | null;
  // the choice at the top that writes no page down: the top level, or a template's database
  first: string;
  onPick: (id: PageId | null) => void;
}) {
  const state = useWorkspace();
  const [query, setQuery] = useState('');
  const targets = useMemo(() => {
    const folded = foldText(query.trim());
    return flattenTree(state.pages)
      .filter(
        ({ page }) => !exclude || (page.id !== exclude && !isDescendantOf(state.pages, page.id, exclude)),
      )
      .filter(({ page }) => !folded || foldText(displayTitle(page)).includes(folded))
      .slice(0, 200);
  }, [state.pages, exclude, query]);
  return (
    <>
      <input
        className="text-input small"
        placeholder={t('dialogs.move.placeholder')}
        aria-label={t('dialogs.move.placeholder')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      <ul className="move-list" role="listbox" aria-label={t('dialogs.move.ariaList')}>
        {!query && (
          <li>
            <button type="button" className="move-target" onClick={() => onPick(null)}>
              {first}
            </button>
          </li>
        )}
        {targets.map(({ page, depth }) => (
          <li key={page.id}>
            <button
              type="button"
              className="move-target"
              style={{ paddingLeft: `${12 + (query ? 0 : depth * 16)}px` }}
              onClick={() => onPick(page.id)}
            >
              {displayTitle(page)}
            </button>
          </li>
        ))}
        {targets.length === 0 && <li className="muted move-empty">{t('dialogs.move.noMatches')}</li>}
      </ul>
    </>
  );
}
