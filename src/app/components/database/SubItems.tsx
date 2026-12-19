import { ChevronRight } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { MAX_SUB_ITEM_DEPTH, withRelationPair } from '../../../core/hierarchy';
import { displayTitle } from '../../../core/model';
import type { DatabaseDef, DateShift, PageId, PageMeta, ViewDef } from '../../../core/model';
import { t } from '../../i18n';
import { newId } from '../../platform/files';
import { Switch } from '../primitives';
import { updateDatabase } from './data';

// the rows of a view shown with the rows under them, kept on this computer for each view so a nested table
// opens again as it was left. rows start folded, as notion's do
const expandedKey = (scope: string) => `morrow.expanded.${scope}`;
const MAX_REMEMBERED = 500;

function readExpanded(scope: string): Set<PageId> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(expandedKey(scope)) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function useExpanded(scope: string): {
  expanded: ReadonlySet<PageId>;
  toggle: (id: PageId, open?: boolean) => void;
} {
  const [state, setState] = useState(() => ({ scope, ids: readExpanded(scope) }));
  const expanded = useMemo(() => (state.scope === scope ? state.ids : readExpanded(scope)), [state, scope]);
  const toggle = useCallback(
    (id: PageId, open?: boolean) => {
      const ids = new Set(expanded);
      if (open ?? !ids.has(id)) ids.add(id);
      else ids.delete(id);
      setState({ scope, ids });
      try {
        localStorage.setItem(expandedKey(scope), JSON.stringify([...ids].slice(-MAX_REMEMBERED)));
      } catch {
        // only a convenience
      }
    },
    [expanded, scope],
  );
  return { expanded, toggle };
}

// the arrow before a row's name that shows or hides the rows under it, an empty space of the same width on
// rows with none so every name at a depth lines up
export function NestToggle({
  row,
  childCount,
  open,
  onToggle,
}: {
  row: PageMeta;
  childCount: number;
  open: boolean;
  onToggle: () => void;
}) {
  if (childCount === 0) return <span className="db-nest-toggle is-empty" aria-hidden />;
  const title = displayTitle(row);
  return (
    <button
      type="button"
      className="db-nest-toggle"
      aria-expanded={open}
      aria-label={open ? t('database.collapseRow', { title }) : t('database.expandRow', { title })}
      title={open ? t('database.collapseRow', { title }) : t('database.expandRow', { title })}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <ChevronRight size={13} className={`db-nest-chevron${open ? ' is-open' : ''}`} />
      <span className="db-nest-count">{childCount}</span>
    </button>
  );
}

// how far a row is indented at its depth, the deepest ones lining up with the last level
export const nestIndent = (depth: number): number => Math.min(depth, MAX_SUB_ITEM_DEPTH) * 18;

// sub-items and dependencies are turned on for the whole database, each with its two relations, found by their
// names when they are already there or made. turning one off keeps the relations and the links in them
function enable(dbId: PageId, kind: 'subItems' | 'dependencies'): void {
  updateDatabase(dbId, (current) => {
    if (kind === 'subItems') {
      const { database, ids } = withRelationPair(
        current,
        dbId,
        [t('database.parentItem'), t('database.subItems')],
        newId,
      );
      return { ...database, subItems: { parent: ids[0], children: ids[1] } };
    }
    const { database, ids } = withRelationPair(
      current,
      dbId,
      [t('database.blockedBy'), t('database.blocking')],
      newId,
    );
    return { ...database, dependencies: { blockedBy: ids[0], blocking: ids[1] } };
  });
}

function disable(dbId: PageId, kind: 'subItems' | 'dependencies'): void {
  updateDatabase(dbId, (current) => {
    const { [kind]: _old, ...rest } = current;
    return rest;
  });
}

// the switches for sub-items, in a table or a timeline, and for dependencies and how they shift dates, in a
// timeline, shown in the view's layout settings
export function LinkedRowsSettings({
  dbId,
  database,
  view,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
}) {
  if (view.type !== 'table' && view.type !== 'timeline') return null;
  return (
    <>
      <label className="field-inline" title={t('database.subItemsHelp')}>
        <span>{t('database.subItems')}</span>
        <Switch
          label={t('database.subItems')}
          checked={!!database.subItems}
          onChange={(on) => (on ? enable(dbId, 'subItems') : disable(dbId, 'subItems'))}
        />
      </label>
      {view.type === 'timeline' && (
        <label className="field-inline" title={t('database.dependenciesHelp')}>
          <span>{t('database.dependencies')}</span>
          <Switch
            label={t('database.dependencies')}
            checked={!!database.dependencies}
            onChange={(on) => (on ? enable(dbId, 'dependencies') : disable(dbId, 'dependencies'))}
          />
        </label>
      )}
      {view.type === 'timeline' && database.dependencies && (
        <label className="field">
          <span>{t('database.shiftDates')}</span>
          <select
            className="text-input small"
            value={database.dependencies.shift ?? 'overlap'}
            onChange={(event) =>
              updateDatabase(dbId, (current) => {
                if (!current.dependencies) return current;
                const { shift: _old, ...rest } = current.dependencies;
                const shift = event.target.value as DateShift;
                return { ...current, dependencies: shift === 'overlap' ? rest : { ...rest, shift } };
              })
            }
          >
            {(['overlap', 'keep', 'none'] as const).map((shift) => (
              <option key={shift} value={shift}>
                {t(`database.shifts.${shift}`)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}
