// the filters and sorts of a view, in its tools' panels and as buttons under its tabs that switch each on and
// off without losing it
import { ArrowDown, ArrowUp, CaseSensitive, ChevronDown, Group, ListFilter, Plus, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { CREATED_PROP, filterApplies, TITLE_PROP, UPDATED_PROP } from '../../../core/database';
import { conditionsOf } from '../../../core/filters';
import { isFilterGroup } from '../../../core/model';
import type { DatabaseDef, FilterGroup, FilterRule, SortRule } from '../../../core/model';
import { t, tp } from '../../i18n';
import { sortLabel } from '../../i18n/labels';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { Popover } from '../Popover';
import { Switch } from '../primitives';
import { updateView } from './data';
import { FilterRuleEditor } from './FilterRuleEditor';
import { addFilter, changeFilter, FilterTree, makeGroup, removeFilter, switched } from './FilterTree';
import type { Shown } from './FilterTree';
import { describeFilter, describeFilters, propName } from './filterWords';
import { DraftInput } from './PropertyValue';
import { PROP_ICONS } from './propIcons';

function changeSort({ dbId, view }: Shown, index: number, patch: Partial<SortRule>): void {
  updateView(dbId, view.id, (current) => ({
    ...current,
    sorts: current.sorts.map((sort, at) => (at === index ? { ...sort, ...patch } : sort)),
  }));
}

function removeSort({ dbId, view }: Shown, index: number): void {
  updateView(dbId, view.id, (current) => ({
    ...current,
    sorts: current.sorts.filter((_sort, at) => at !== index),
  }));
}

function addSort({ dbId, view }: Shown, prop: string): void {
  updateView(dbId, view.id, (current) => ({ ...current, sorts: [...current.sorts, { prop, dir: 'asc' }] }));
}

// the properties rows can be filtered by, a button holds no value
const iconOf = (database: DatabaseDef, id: string): LucideIcon => {
  const type = database.properties.find((prop) => prop.id === id)?.type;
  if (type) return PROP_ICONS[type];
  return id === CREATED_PROP
    ? PROP_ICONS.createdTime
    : id === UPDATED_PROP
      ? PROP_ICONS.editedTime
      : CaseSensitive;
};
const filterable = (database: DatabaseDef) => [
  TITLE_PROP,
  ...database.properties.filter((prop) => prop.type !== 'button').map((prop) => prop.id),
];
const sortable = (database: DatabaseDef) => [...filterable(database), CREATED_PROP, UPDATED_PROP];
const propEntries = (database: DatabaseDef, ids: string[], onSelect: (id: string) => void): MenuEntry[] =>
  ids.map((id) => ({
    label: propName(database, id),
    icon: iconOf(database, id),
    onSelect: () => onSelect(id),
  }));

function SortFields({ sort, index, ...shown }: Shown & { sort: SortRule; index: number }) {
  const { database } = shown;
  return (
    <>
      <select
        className="text-input small"
        aria-label={t('database.sortBy')}
        value={sort.prop}
        onChange={(event) => changeSort(shown, index, { prop: event.target.value })}
      >
        {sortable(database).map((id) => (
          <option key={id} value={id}>
            {propName(database, id)}
          </option>
        ))}
      </select>
      <select
        className="text-input small"
        aria-label={t('database.direction')}
        value={sort.dir}
        onChange={(event) =>
          changeSort(shown, index, { dir: event.target.value === 'desc' ? 'desc' : 'asc' })
        }
      >
        {(['desc', 'asc'] as const).map((dir) => (
          <option key={dir} value={dir}>
            {sortLabel(database, sort.prop, dir)}
          </option>
        ))}
      </select>
    </>
  );
}

export function FilterPanel(shown: Shown) {
  return (
    <>
      {shown.view.filters.length === 0 && <p className="muted small">{t('database.noFilters')}</p>}
      <FilterTree {...shown} />
    </>
  );
}

export function SortPanel(shown: Shown) {
  const { view } = shown;
  return (
    <>
      {view.sorts.length === 0 && <p className="muted small">{t('database.noSorts')}</p>}
      {view.sorts.map((sort, index) => (
        <div key={`${sort.prop}-${index}`} className="db-rule">
          <input
            type="checkbox"
            aria-label={t('database.useSort')}
            title={t('database.useSort')}
            checked={!sort.off}
            onChange={(event) => changeSort(shown, index, switched(event.target.checked))}
          />
          <SortFields {...shown} sort={sort} index={index} />
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.removeSort')}
            onClick={() => removeSort(shown, index)}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <button type="button" className="link-button" onClick={() => addSort(shown, TITLE_PROP)}>
        <Plus size={13} /> {t('database.addASort')}
      </button>
    </>
  );
}

// one saved filter or sort: its name switches it, the arrow beside it opens what it asks for
function SavedChip({
  icon: Icon,
  name,
  words,
  hint,
  on,
  waiting,
  editable,
  open,
  onOpen,
  onSwitch,
  onRemove,
  useLabel,
  removeLabel,
  more,
  wide,
  children,
}: {
  icon: LucideIcon;
  name: string;
  words?: string;
  hint?: string;
  on: boolean;
  // still missing what it asks for, so there is nothing to switch yet
  waiting?: boolean;
  editable: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSwitch: (on: boolean) => void;
  onRemove: () => void;
  useLabel: string;
  removeLabel: string;
  // another thing to do with it, before removing it
  more?: ReactNode;
  // needs the room of a group's conditions
  wide?: boolean;
  children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = words ? `${name}: ${words}` : name;
  const action = waiting ? null : t(on ? 'database.switchOff' : 'database.switchOn');
  return (
    <>
      <span
        ref={setAnchor}
        className={`saved-chip${on && !waiting ? ' is-on' : ''}`}
        onContextMenu={(event) => {
          if (!editable) return;
          event.preventDefault();
          event.stopPropagation();
          onOpen(true);
        }}
      >
        <button
          type="button"
          className="saved-chip-name"
          aria-pressed={on && !waiting}
          disabled={!editable}
          title={[hint ?? label, action].filter(Boolean).join('\n')}
          onClick={() => (waiting ? onOpen(!open) : onSwitch(!on))}
        >
          <Icon size={13} />
          <span>{label}</span>
        </button>
        {editable && (
          <button
            type="button"
            className="saved-chip-edit"
            aria-label={t('database.changeNamed', { name: label })}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => onOpen(!open)}
          >
            <ChevronDown size={12} />
          </button>
        )}
      </span>
      {open && anchor && (
        <Popover
          anchor={anchor}
          onClose={() => onOpen(false)}
          label={label}
          className={`db-panel${wide ? ' is-wide' : ''}`}
        >
          {children}
          <label className="field-inline saved-chip-switch">
            <span>{useLabel}</span>
            <Switch label={useLabel} checked={on} onChange={onSwitch} />
          </label>
          <div className="filter-adds">
            {more}
            <button
              type="button"
              className="link-button small"
              onClick={() => {
                onOpen(false);
                onRemove();
              }}
            >
              {removeLabel}
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}

// the filters and sorts a view keeps, under its tabs. one that is off stays where it was for the next time
export function FilterBar({ editable, ...shown }: Shown & { editable: boolean }) {
  const { database, view } = shown;
  // which one's panel is open, a filter by its id and a sort by its place
  const [open, setOpen] = useState<string | number | null>(null);
  const [adding, setAdding] = useState<{ what: 'filter' | 'sort'; anchor: HTMLElement } | null>(null);
  if (!view.filters.length && !view.sorts.length) return null;
  const opens = (key: string | number) => ({
    open: open === key,
    onOpen: (next: boolean) => setOpen((current) => (next ? key : current === key ? null : current)),
  });
  const ruleChip = (rule: FilterRule) => ({
    icon: iconOf(database, rule.prop),
    name: propName(database, rule.prop),
    words: describeFilter(rule, database),
    removeLabel: t('database.removeFilter'),
    more: (
      <button type="button" className="link-button small" onClick={() => setOpen(makeGroup(shown, rule))}>
        {t('database.makeFilterGroup')}
      </button>
    ),
    children: (
      <FilterRuleEditor
        database={database}
        rule={rule}
        spread
        onChange={(patch) => changeFilter(shown, rule.id, patch)}
      />
    ),
  });
  const groupChip = (group: FilterGroup) => ({
    icon: ListFilter,
    name: group.name ?? tp('database.filterRules', conditionsOf([group]).length),
    hint: describeFilters(group.rules, group.match, database),
    removeLabel: t('database.removeFilterGroup'),
    wide: true,
    children: (
      <>
        <DraftInput
          type="text"
          label={t('database.filterName')}
          className="text-input small"
          value={group.name ?? ''}
          placeholder={t('database.filterName')}
          editable
          onCommit={(name) => changeFilter(shown, group.id, { name: name.trim().slice(0, 200) || undefined })}
        />
        <FilterTree {...shown} group={group} depth={1} />
      </>
    ),
  });
  return (
    <div className="saved-bar" role="group" aria-label={t('database.savedFilters')}>
      {view.sorts.map((sort, index) => (
        <SavedChip
          key={`sort-${index}`}
          icon={sort.dir === 'desc' ? ArrowDown : ArrowUp}
          name={propName(database, sort.prop)}
          hint={`${propName(database, sort.prop)}: ${sortLabel(database, sort.prop, sort.dir)}`}
          on={!sort.off}
          editable={editable}
          {...opens(index)}
          onSwitch={(on) => changeSort(shown, index, switched(on))}
          onRemove={() => removeSort(shown, index)}
          useLabel={t('database.useSort')}
          removeLabel={t('database.removeSort')}
        >
          <div className="db-rule">
            <SortFields {...shown} sort={sort} index={index} />
          </div>
        </SavedChip>
      ))}
      {view.filters.map((node, index) => (
        <Fragment key={node.id}>
          {index > 0 && view.filterMatch === 'any' && (
            <span className="saved-or">{t('database.filterOr')}</span>
          )}
          <SavedChip
            {...(isFilterGroup(node) ? groupChip(node) : ruleChip(node))}
            on={!node.off}
            waiting={!filterApplies({ ...node, off: false })}
            editable={editable}
            {...opens(node.id)}
            onSwitch={(on) => changeFilter(shown, node.id, switched(on))}
            onRemove={() => removeFilter(shown, node.id)}
            useLabel={t('database.useFilter')}
          />
        </Fragment>
      ))}
      {editable &&
        (['filter', 'sort'] as const).map((what) => (
          <button
            key={what}
            type="button"
            className="saved-add"
            onClick={(event) => setAdding({ what, anchor: event.currentTarget })}
          >
            <Plus size={13} /> {t(`database.${what}`)}
          </button>
        ))}
      {adding && (
        <Menu
          anchor={adding.anchor}
          label={t(adding.what === 'filter' ? 'database.addAFilter' : 'database.addASort')}
          onClose={() => setAdding(null)}
          entries={
            adding.what === 'filter'
              ? // it opens at once, to say what it should let through
                [
                  ...propEntries(database, filterable(database), (prop) =>
                    setOpen(addFilter(shown, { prop })),
                  ),
                  { separator: true },
                  {
                    label: t('database.filterGroup'),
                    icon: Group,
                    onSelect: () => setOpen(addFilter(shown, 'group')),
                  },
                ]
              : propEntries(database, sortable(database), (id) => addSort(shown, id))
          }
        />
      )}
    </div>
  );
}
