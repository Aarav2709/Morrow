// the conditions of a view's filters, or of one group of them, under each other with the word that joins them
import { Copy, FolderOutput, Group, MoreHorizontal, Plus, Power, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { TITLE_PROP } from '../../../core/database';
import { changeFilters, copyFilter, MAX_GROUPS_DEEP } from '../../../core/filters';
import { isFilterGroup } from '../../../core/model';
import type { DatabaseDef, FilterGroup, FilterNode, FilterRule, PageId, ViewDef } from '../../../core/model';
import { t } from '../../i18n';
import { newId } from '../../platform/files';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { updateView } from './data';
import { FilterRuleEditor, newCondition } from './FilterRuleEditor';

export interface Shown {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
}

export function editFilter(
  { dbId, view }: Shown,
  id: string,
  change: (node: FilterNode) => FilterNode[],
): void {
  updateView(dbId, view.id, (current) => ({
    ...current,
    filters: changeFilters(current.filters, id, change),
  }));
}
export const changeFilter = (shown: Shown, id: string, patch: Partial<FilterRule> | Partial<FilterGroup>) =>
  editFilter(shown, id, (node) => [{ ...node, ...patch } as FilterNode]);
export const removeFilter = (shown: Shown, id: string) => editFilter(shown, id, () => []);

// a group starts out matching the other way from what it is in, as one that matched the same way would change
// nothing
const otherMatch = (match: 'all' | 'any') => (match === 'any' ? 'all' : 'any');
const matchOf = (view: ViewDef, group?: FilterGroup) => (group ? group.match : (view.filterMatch ?? 'all'));

// adds a condition or a group to the view, or to a group of it, and gives its id
export function addFilter(shown: Shown, what: { prop: string } | 'group', group?: FilterGroup): string {
  const { dbId, database, view } = shown;
  const rule = { id: newId(), ...newCondition(database, what === 'group' ? TITLE_PROP : what.prop) };
  const node: FilterNode =
    what === 'group' ? { id: newId(), match: otherMatch(matchOf(view, group)), rules: [rule] } : rule;
  if (group) editFilter(shown, group.id, (parent) => [withRule(parent, node)]);
  else updateView(dbId, view.id, (current) => ({ ...current, filters: [...current.filters, node] }));
  return node.id;
}
const withRule = (parent: FilterNode, node: FilterNode): FilterNode =>
  isFilterGroup(parent) ? { ...parent, rules: [...parent.rules, node] } : parent;

export function makeGroup(shown: Shown, node: FilterNode, inside?: FilterGroup): string {
  const { off, ...rest } = node;
  const id = newId();
  editFilter(shown, node.id, () => [
    { id, match: otherMatch(matchOf(shown.view, inside)), rules: [rest], ...(off ? { off } : {}) },
  ]);
  return id;
}

// only one that is off says so in the file
export const switched = (on: boolean) => ({ off: on ? undefined : true });

export function FilterTree({ group, depth = 0, ...shown }: Shown & { group?: FilterGroup; depth?: number }) {
  const { dbId, database, view } = shown;
  const [menu, setMenu] = useState<{ node: FilterNode; anchor: HTMLElement } | null>(null);
  const match = matchOf(view, group);
  const filters = group ? group.rules : view.filters;
  const joined = { all: t('database.filterAnd'), any: t('database.filterOr') };
  const setMatch = (next: 'all' | 'any') => {
    if (group) changeFilter(shown, group.id, { match: next });
    else
      updateView(dbId, view.id, ({ filterMatch: _old, ...current }) =>
        next === 'any' ? { ...current, filterMatch: next } : current,
      );
  };
  const entries = (node: FilterNode): MenuEntry[] => [
    {
      label: t(node.off ? 'database.turnOn' : 'database.turnOff'),
      icon: Power,
      onSelect: () => changeFilter(shown, node.id, switched(!!node.off)),
    },
    {
      label: t('pageMenu.duplicate'),
      icon: Copy,
      onSelect: () => editFilter(shown, node.id, (current) => [current, copyFilter(current, newId)]),
    },
    ...(isFilterGroup(node)
      ? [
          {
            label: t('database.ungroupFilters'),
            icon: FolderOutput,
            onSelect: () => editFilter(shown, node.id, () => node.rules),
          },
        ]
      : depth < MAX_GROUPS_DEEP
        ? [
            {
              label: t('database.makeFilterGroup'),
              icon: Group,
              onSelect: () => makeGroup(shown, node, group),
            },
          ]
        : []),
    { separator: true },
    {
      label: t(isFilterGroup(node) ? 'database.removeFilterGroup' : 'database.removeFilter'),
      icon: Trash2,
      danger: true,
      onSelect: () => removeFilter(shown, node.id),
    },
  ];
  return (
    <div className="filter-tree">
      {filters.map((node, index) => (
        <div key={node.id} className={`filter-line${node.off ? ' is-off' : ''}`}>
          {index === 1 ? (
            <select
              className="text-input small filter-joint"
              aria-label={t('database.filterJoin')}
              value={match}
              onChange={(event) => setMatch(event.target.value === 'any' ? 'any' : 'all')}
            >
              <option value="all">{joined.all}</option>
              <option value="any">{joined.any}</option>
            </select>
          ) : (
            <span className="filter-joint">{index === 0 ? t('database.filterWhere') : joined[match]}</span>
          )}
          {isFilterGroup(node) ? (
            <div className="filter-group" role="group" aria-label={node.name ?? t('database.filterGroup')}>
              <FilterTree {...shown} group={node} depth={depth + 1} />
            </div>
          ) : (
            <FilterRuleEditor
              database={database}
              rule={node}
              onChange={(patch) => changeFilter(shown, node.id, patch)}
            />
          )}
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.filterMore')}
            aria-haspopup="menu"
            onClick={(event) => setMenu({ node, anchor: event.currentTarget })}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      ))}
      <div className="filter-adds">
        <button
          type="button"
          className="link-button"
          onClick={() => addFilter(shown, { prop: TITLE_PROP }, group)}
        >
          <Plus size={13} /> {t('database.addAFilter')}
        </button>
        {depth < MAX_GROUPS_DEEP && (
          <button type="button" className="link-button" onClick={() => addFilter(shown, 'group', group)}>
            <Plus size={13} /> {t('database.addAFilterGroup')}
          </button>
        )}
      </div>
      {menu && (
        <Menu
          anchor={menu.anchor}
          label={t('database.filterMore')}
          entries={entries(menu.node)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
