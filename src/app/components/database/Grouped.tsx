import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  arrangeGroups,
  DATE_TOTALS,
  dayKey,
  formatAggregate,
  groupCalcOf,
  groupKey,
  groupRows,
  groupSummary,
  isDayType,
  subGroupProp,
  subGroups,
  TITLE_PROP,
  totalsFor,
} from '../../../core/database';
import type {
  DatabaseDef,
  GroupCalc,
  PageId,
  PageMeta,
  PropDef,
  PropType,
  Total,
  ViewDef,
} from '../../../core/model';
import { dateLocale, t, tp } from '../../i18n';
import { namedGroups } from '../../i18n/labels';
import { usePreferences } from '../../platform/preferences';
import { Menu } from '../Menu';
import { updateView } from './data';
import { formatDay } from './PropertyValue';
import { PROP_ICONS } from './propIcons';

// how many rows a view shows at first: its own limit, or the default from settings once it has more rows
// than that. 0 shows them all
export function viewLimit(view: Pick<ViewDef, 'limit'>, total: number, fallback: number): number {
  if (view.limit !== undefined) return view.limit;
  return fallback > 0 && total > fallback ? fallback : 0;
}

// rows past the limit wait under a footer that shows how many there are and loads more of them, a page
// of them at a time or all at once
export function ShowMore<Row>({
  rows,
  limit,
  children,
}: {
  rows: Row[];
  // 0 shows them all
  limit: number;
  children: (shown: Row[]) => ReactNode;
}) {
  const [extra, setExtra] = useState(0);
  const [all, setAll] = useState(false);
  const count = !limit || all ? rows.length : Math.min(rows.length, limit + extra);
  return (
    <>
      {children(count === rows.length ? rows : rows.slice(0, count))}
      {count < rows.length && (
        <div className="db-load-more">
          <span className="muted small">{t('database.showingOf', { count, total: rows.length })}</span>
          <button type="button" className="link-button small" onClick={() => setExtra(extra + limit)}>
            {t('database.loadMore', { count: Math.min(limit, rows.length - count) })}
          </button>
          <button type="button" className="link-button small" onClick={() => setAll(true)}>
            {t('database.showAll')}
          </button>
        </div>
      )}
    </>
  );
}

// a view's rows a part at a time. it is given all of them too, so what it works out covers them all
export function Limited({
  view,
  rows,
  fold,
  children,
}: {
  view: ViewDef;
  rows: PageMeta[];
  // the rows in the order they show, nested ones under their parents and those under a folded row left out.
  // the limit counts these, what is worked out still covers every row
  fold?: (rows: PageMeta[]) => PageMeta[];
  children: (shown: PageMeta[], all: PageMeta[]) => ReactNode;
}) {
  const { databaseLimit } = usePreferences();
  const listed = fold ? fold(rows) : rows;
  return (
    <ShowMore rows={listed} limit={viewLimit(view, listed.length, databaseLimit)}>
      {(shown) => children(shown, rows)}
    </ShowMore>
  );
}

// a table, list or gallery split into a group for each value of a property. a group folds under its
// heading, which is kept with the view so it stays folded when the page opens again
export function Grouped({
  dbId,
  database,
  view,
  rows,
  editable,
  fold,
  children,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
  editable: boolean;
  fold?: (rows: PageMeta[]) => PageMeta[];
  children: (shown: PageMeta[], all: PageMeta[]) => ReactNode;
}) {
  // a database that can't be changed still folds its groups while it is open
  const [folded, setFolded] = useState<string[] | null>(null);
  const collapsed = folded ?? view.collapsedGroups ?? [];
  const groups = arrangeGroups(
    namedGroups(
      groupRows(rows, view.groupBy, database, view.groupStep),
      database.properties.find((prop) => prop.id === view.groupBy),
    ),
    view,
  );
  const subProp = subGroupProp(view, database);
  const subs = subGroups(rows, view, database).length > 0;
  const toggle = (key: string) => {
    const next = collapsed.includes(key) ? collapsed.filter((item) => item !== key) : [...collapsed, key];
    if (editable) {
      setFolded(null);
      updateView(dbId, view.id, (current) => ({ ...current, collapsedGroups: next }));
    } else setFolded(next);
  };
  if (groups.length === 0) return <p className="muted db-hint">{t('database.noGroups')}</p>;
  return (
    <div className="db-groups">
      {groups.map((group) => {
        const key = groupKey(group);
        const open = !collapsed.includes(key);
        return (
          <section key={key} className="db-group" aria-label={group.label}>
            <div className="db-group-head">
              <button
                type="button"
                className="db-group-toggle"
                aria-expanded={open}
                onClick={() => toggle(key)}
              >
                <ChevronRight size={14} className={`db-group-chevron${open ? ' is-open' : ''}`} />
                <span className={`chip color-${group.color}`}>{group.label}</span>
              </button>
              <GroupCalcButton
                dbId={dbId}
                database={database}
                view={view}
                rows={group.rows}
                editable={editable}
              />
            </div>
            {open && !subs && (
              <Limited view={view} rows={group.rows} fold={fold}>
                {children}
              </Limited>
            )}
            {open &&
              subs &&
              namedGroups(subGroups(group.rows, view, database), subProp).map((sub) => {
                // a sub-group folds on its own, kept by both keys so the same value folds in each group apart
                const subKey = `${key}/${groupKey(sub)}`;
                const subOpen = !collapsed.includes(subKey);
                return (
                  <section key={subKey} className="db-group db-subgroup" aria-label={sub.label}>
                    <div className="db-group-head">
                      <button
                        type="button"
                        className="db-group-toggle"
                        aria-expanded={subOpen}
                        onClick={() => toggle(subKey)}
                      >
                        <ChevronRight size={13} className={`db-group-chevron${subOpen ? ' is-open' : ''}`} />
                        <span className={`chip color-${sub.color}`}>{sub.label}</span>
                      </button>
                      <GroupCalcButton
                        dbId={dbId}
                        database={database}
                        view={view}
                        rows={sub.rows}
                        editable={editable}
                      />
                    </div>
                    {subOpen && (
                      <Limited view={view} rows={sub.rows} fold={fold}>
                        {children}
                      </Limited>
                    )}
                  </section>
                );
              })}
          </section>
        );
      })}
    </div>
  );
}

// a date works out its earliest and latest day and the days between them, so its kinds say so
const DATE_LABELS = {
  min: 'database.dateTotals.min',
  max: 'database.dateTotals.max',
  range: 'database.dateTotals.range',
} as const;
const dateTotal = (total: Total, type: PropType | 'title') => isDayType(type) && DATE_TOTALS.includes(total);

// the name of a kind of total for a property of a type, used at the foot of a column and the head of a group
export function totalLabel(total: Total | 'none', type: PropType | 'title'): string {
  if (total !== 'none' && dateTotal(total, type)) return t(DATE_LABELS[total as keyof typeof DATE_LABELS]);
  return t(`database.totals.${total}`);
}

// a worked out total as it is shown, a date's earliest or latest day as a date and its range in days
export function shownTotal(
  total: Total,
  value: number | null,
  type: PropType | 'title',
  prop?: PropDef,
): string {
  if (value === null || !dateTotal(total, type)) return formatAggregate(total, value, prop, dateLocale());
  return total === 'range' ? tp('database.totalDays', value) : formatDay(dayKey(value));
}

// what the head of a group works out over all of its rows, not only the ones shown so far: how many there are
// unless the view picks another calculation over one of its properties, or none. the pick, made here, holds
// for every group of the view, on a board for its columns and lanes too
export function GroupCalcButton({
  dbId,
  database,
  view,
  rows,
  editable,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
  editable: boolean;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const summary = groupSummary(rows, view, database);
  // the name column works out as text does
  const props: PropDef[] = [
    { id: TITLE_PROP, name: database.titleName || t('database.name'), type: 'text', options: [] },
    // a button has no value to work anything out from
    ...database.properties.filter((prop) => prop.type !== 'button'),
  ];
  const over = summary?.prop ? props.find((prop) => prop.id === summary.prop) : undefined;
  const type = summary?.prop === TITLE_PROP ? 'title' : (over?.type ?? 'text');
  const kind = summary && totalLabel(summary.total, type);
  const name = over?.name ?? '';
  const label = !summary
    ? t('database.groupCalc')
    : name
      ? t('database.groupCalcOf', { total: kind!, name })
      : kind!;
  const shown = !summary ? null : summary.total === 'count' ? (
    formatAggregate('count', summary.value, undefined, dateLocale())
  ) : (
    <>
      <span className="db-total-kind">{kind}</span> {shownTotal(summary.total, summary.value, type, over)}
    </>
  );
  if (!editable)
    return shown === null ? null : (
      <span className="db-group-calc" title={label}>
        {shown}
      </span>
    );
  const picked = groupCalcOf(view, database);
  // picking what is already picked leaves the database's file as it is
  const set = (calc: GroupCalc | null) => {
    if (JSON.stringify(calc ?? undefined) === JSON.stringify(view.groupCalc)) return;
    updateView(dbId, view.id, (current) => {
      const { groupCalc: _old, ...rest } = current;
      return calc ? { ...rest, groupCalc: calc } : rest;
    });
  };
  return (
    <>
      <button
        type="button"
        className="db-group-calc"
        title={label}
        aria-haspopup="menu"
        onClick={(event) => setMenu(event.currentTarget)}
      >
        {shown ?? <span className="db-group-calc-pick">{t('database.calculate')}</span>}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          label={t('database.groupCalc')}
          onClose={() => setMenu(null)}
          entries={[
            {
              label: t('database.totals.none'),
              checked: picked.total === 'none',
              onSelect: () => set({ total: 'none' }),
            },
            // a count is what a group shows when the view picks nothing, so it is kept by leaving the pick out
            {
              label: t('database.totals.count'),
              checked: picked.total === 'count',
              onSelect: () => set(null),
            },
            { separator: true },
            ...props.map((prop) => ({
              label: prop.name,
              icon: PROP_ICONS[prop.type],
              checked: picked.prop === prop.id,
              submenu: totalsFor(prop.id === TITLE_PROP ? 'title' : prop.type)
                .filter((total) => total !== 'count')
                .map((total) => ({
                  label: totalLabel(total, prop.id === TITLE_PROP ? 'title' : prop.type),
                  checked: picked.prop === prop.id && picked.total === total,
                  onSelect: () => set({ total, prop: prop.id }),
                })),
            })),
          ]}
        />
      )}
    </>
  );
}
