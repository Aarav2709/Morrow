// what the views of a base have in common: rows a part at a time, and groups that fold under what their rows share
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { BaseGroup, BaseRow, BaseView } from '../../../core/bases/run';
import { display, isDate, isFile, isLink, isTag, isUrl } from '../../../core/bases/values';
import type { Value } from '../../../core/bases/values';
import type { ColorName } from '../../../core/model';
import { tagColor } from '../../../core/tags';
import { getLocale, t } from '../../i18n';
import { usePreferences } from '../../platform/preferences';
import { ShowMore, viewLimit } from '../database/Grouped';
import { BaseValue, shownDate } from './BaseValue';

export function MoreRows({ rows, children }: { rows: BaseRow[]; children: (shown: BaseRow[]) => ReactNode }) {
  const { databaseLimit } = usePreferences();
  return (
    <ShowMore rows={rows} limit={viewLimit({}, rows.length, databaseLimit)}>
      {children}
    </ShowMore>
  );
}

export function groupColour(value: Value): ColorName {
  const text = value === null || typeof value === 'boolean' || isDate(value) ? '' : display(value);
  return text ? tagColor(text) : 'gray';
}

// these lead somewhere when they are clicked, so they can't be part of the button that folds a group
const isPlace = (value: Value) => isLink(value) || isFile(value) || isUrl(value) || isTag(value);

export function GroupName({ value, label }: { value: Value; label: string }) {
  if (isPlace(value)) return <BaseValue value={value} name={label} />;
  const words =
    value === null || value === ''
      ? t('database.groupNone', { name: label })
      : typeof value === 'boolean'
        ? t(value ? 'database.groupChecked' : 'database.groupUnchecked')
        : isDate(value)
          ? shownDate(value.date)
          : display(value, getLocale());
  return <span className={`chip color-${groupColour(value)}`}>{words}</span>;
}

// which groups are folded, kept while morrow is open so that they still are when a page opens again
const folded = new Map<string, string[]>();

export function BaseGroups({
  view,
  place,
  children,
}: {
  view: BaseView;
  // what the folded groups are remembered by
  place: string;
  children: (shown: BaseRow[], group: BaseGroup) => ReactNode;
}) {
  const [closed, setClosed] = useState(() => folded.get(place) ?? []);
  const label = view.columns.find(({ id }) => id === view.definition.groupBy?.property)?.label ?? '';
  const toggle = (key: string) => {
    const next = closed.includes(key) ? closed.filter((item) => item !== key) : [...closed, key];
    folded.set(place, next);
    setClosed(next);
  };
  if (!view.groups?.length) return <p className="muted db-hint">{t('database.noGroups')}</p>;
  return (
    <div className="db-groups">
      {view.groups.map((group) => {
        const open = !closed.includes(group.key);
        const name = <GroupName value={group.value} label={label} />;
        const inside = !isPlace(group.value);
        return (
          <section key={group.key} className="db-group">
            <div className="db-group-head">
              <button
                type="button"
                className="db-group-toggle"
                aria-expanded={open}
                aria-label={inside ? undefined : display(group.value)}
                onClick={() => toggle(group.key)}
              >
                <ChevronRight size={14} className={`db-group-chevron${open ? ' is-open' : ''}`} />
                {inside && name}
              </button>
              {!inside && name}
              <span className="db-group-calc">{group.rows.length}</span>
            </div>
            {open && <MoreRows rows={group.rows}>{(shown) => children(shown, group)}</MoreRows>}
          </section>
        );
      })}
    </div>
  );
}
