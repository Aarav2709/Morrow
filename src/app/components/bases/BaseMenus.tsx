// the tools over a view of a base, and what opens from them, from its tabs and from the names of its columns
import {
  ArrowDown,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Download,
  EyeOff,
  FileCode2,
  Filter,
  Group,
  MoreHorizontal,
  Pencil,
  Settings2,
  SlidersHorizontal,
  SquareFunction,
  Trash2,
  Ungroup,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { conditionCount, readFilters } from '../../../core/bases/conditions';
import { readPropertyId, VIEW_TYPES, writtenId } from '../../../core/bases/definition';
import type { BaseViewType, PropertyId, ViewDefinition } from '../../../core/bases/definition';
import { boardProperty, propertyKind } from '../../../core/bases/properties';
import { tableToCsv, tableToHtml, tableToMarkdown, viewTable } from '../../../core/bases/table';
import type { YamlValue } from '../../../core/bases/edit';
import { moveKey } from '../../../core/database';
import { t } from '../../i18n';
import { copyRichText } from '../../platform/desktop';
import { saveFile } from '../../platform/files';
import { toast } from '../../ui';
import { DraftInput } from '../database/PropertyValue';
import { Menu } from '../Menu';
import type { MenuAnchor, MenuEntry } from '../Menu';
import { Popover } from '../Popover';
import { FilterPanel } from './BaseFilters';
import { LayoutPanel, SortPanel, TypeSelect } from './BasePanels';
import type { PanelProps } from './BasePanels';
import { FormulaEditor, NameField, PropertiesPanel, shownIds } from './BaseProperties';
import type { BaseEdit } from './BaseView';
import { VIEW_ICONS, viewWord } from './labels';
import { isSameProperty } from './pickers';
import { useBasePlace } from './place';

// what is open over a base: one of its tools, or the menu of a column or a tab
export type Panel = { anchor: HTMLElement } & (
  | { kind: 'sort' | 'layout' | 'properties' | 'more' }
  | { kind: 'filter'; start?: PropertyId }
  | { kind: 'column' | 'name'; id: PropertyId }
  | { kind: 'formula'; name: string | null }
);

export function BaseTools({
  base,
  view,
  editable,
  onPanel,
}: Pick<PanelProps, 'base' | 'view'> & { editable: boolean; onPanel: (panel: Panel) => void }) {
  const { filters, sort, groupBy } = view.definition;
  const conditions = [base.definition.filters, filters].reduce<number>((sum, raw) => {
    const group = readFilters(raw);
    return sum + (group ? conditionCount(group) : 1);
  }, 0);
  const tool = (
    kind: 'filter' | 'sort' | 'layout' | 'properties',
    Icon: LucideIcon,
    label: string,
    n = 0,
  ) => (
    <button
      type="button"
      className={`text-tool${n ? ' is-active' : ''}`}
      onClick={(event) => onPanel({ kind, anchor: event.currentTarget })}
    >
      <Icon size={13} /> {label}
      {n ? ` ${n}` : ''}
    </button>
  );
  return (
    <div className="db-tools">
      {editable && (
        <>
          {tool('filter', Filter, t('database.filter'), conditions)}
          {tool('sort', ArrowDownUp, t('database.sort'), sort.length)}
          {tool('layout', Settings2, t(groupBy ? 'database.group' : 'slash.sections.layout'))}
          {tool('properties', SlidersHorizontal, t('database.properties'))}
        </>
      )}
      <button
        type="button"
        className="icon-button small"
        aria-label={t('bases.more')}
        title={t('bases.more')}
        aria-haspopup="menu"
        onClick={(event) => onPanel({ kind: 'more', anchor: event.currentTarget })}
      >
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}

function MoreMenu({
  view,
  anchor,
  onWrite,
  onClose,
}: Pick<PanelProps, 'view'> & { anchor: HTMLElement; onWrite?: () => void; onClose: () => void }) {
  const table = () => viewTable(view.columns, view.rows);
  const entries: MenuEntry[] = [
    {
      label: t('bases.copyTable'),
      icon: Copy,
      onSelect: () =>
        void copyRichText(tableToMarkdown(table()), tableToHtml(table())).then((done) =>
          toast(t(done ? 'toasts.textCopied' : 'editor.couldNotCopy'), done ? undefined : { tone: 'error' }),
        ),
    },
    {
      label: t('bases.exportCsv'),
      icon: Download,
      // the mark at the start is how a spreadsheet knows which letters it has
      onSelect: () => saveFile(`${view.definition.name}.csv`, `\ufeff${tableToCsv(table())}`, 'text/csv'),
    },
    ...(onWrite
      ? [{ separator: true } as const, { label: t('bases.editText'), icon: FileCode2, onSelect: onWrite }]
      : []),
  ];
  return <Menu anchor={anchor} label={t('bases.more')} entries={entries} onClose={onClose} />;
}

function ColumnMenu({
  base,
  view,
  edit,
  id,
  anchor,
  onPanel,
  onClose,
}: PanelProps & {
  id: PropertyId;
  anchor: HTMLElement;
  onPanel: (panel: Panel) => void;
  onClose: () => void;
}) {
  const { sort, groupBy } = view.definition;
  const { source, name } = readPropertyId(id);
  const dates = propertyKind(base, id) === 'date';
  const shown = shownIds(view);
  const at = shown.indexOf(id);
  const [first] = sort;
  const by = (direction: 'ASC' | 'DESC'): MenuEntry => {
    const checked = !!first && isSameProperty(first.property, id) && first.direction === direction;
    const others = sort.filter((item) => !isSameProperty(item.property, id));
    const words =
      direction === 'ASC'
        ? dates
          ? 'database.sortOldNew'
          : 'database.sortAscending'
        : dates
          ? 'database.sortNewOld'
          : 'bases.sortDescending';
    return {
      label: t(words),
      icon: direction === 'ASC' ? ArrowUp : ArrowDown,
      checked,
      // picked once more it is not sorted by any longer
      onSelect: () =>
        edit((text) => text.setSort(checked ? others : [{ property: id, direction }, ...others])),
    };
  };
  const grouped = !!groupBy && isSameProperty(groupBy.property, id);
  const move = (by: -1 | 1) => edit((text) => text.setOrder(moveKey(shown, id, shown[at + by]!)));
  const entries: MenuEntry[] = [
    by('ASC'),
    by('DESC'),
    { separator: true },
    {
      label: t(grouped ? 'bases.ungroup' : 'bases.groupByThis'),
      icon: grouped ? Ungroup : Group,
      onSelect: () => edit((text) => text.setGroup(grouped ? null : { property: id, direction: 'ASC' })),
    },
    {
      label: t('bases.filterByThis'),
      icon: Filter,
      onSelect: () => onPanel({ kind: 'filter', anchor, start: id }),
    },
    { separator: true },
    { label: t('pageMenu.rename'), icon: Pencil, onSelect: () => onPanel({ kind: 'name', anchor, id }) },
    ...(source === 'formula'
      ? [
          {
            label: t('bases.editFormula'),
            icon: SquareFunction,
            onSelect: () => onPanel({ kind: 'formula', anchor, name }),
          },
        ]
      : []),
    {
      label: t('editor.moveColumnLeft'),
      icon: ArrowLeft,
      disabled: at <= 0,
      onSelect: () => move(-1),
    },
    {
      label: t('editor.moveColumnRight'),
      icon: ArrowRight,
      disabled: at === shown.length - 1,
      onSelect: () => move(1),
    },
    {
      label: t('database.hide'),
      icon: EyeOff,
      onSelect: () => edit((text) => text.setOrder(shown.filter((item) => item !== id))),
    },
    ...(source === 'formula'
      ? [
          { separator: true } as const,
          {
            label: t('bases.deleteFormula'),
            icon: Trash2,
            danger: true,
            onSelect: () => edit((_, whole) => whole.removeFormula(name)),
          },
        ]
      : []),
  ];
  return <Menu anchor={anchor} label={t('bases.columnMenu')} entries={entries} onClose={onClose} />;
}

export function BasePanel({
  panel,
  onPanel,
  onClose,
  onWrite,
  edit,
  ...shown
}: Pick<PanelProps, 'base' | 'view'> & {
  panel: Panel;
  edit: BaseEdit | null;
  onPanel: (panel: Panel) => void;
  onClose: () => void;
  onWrite?: () => void;
}) {
  const { anchor } = panel;
  if (panel.kind === 'more')
    return <MoreMenu view={shown.view} anchor={anchor} onWrite={onWrite} onClose={onClose} />;
  if (!edit) return null;
  const props = { ...shown, edit };
  if (panel.kind === 'column')
    return <ColumnMenu {...props} id={panel.id} anchor={anchor} onPanel={onPanel} onClose={onClose} />;
  const [label, wide, content] =
    panel.kind === 'filter'
      ? [t('database.filters'), true, <FilterPanel {...props} start={panel.start} />]
      : panel.kind === 'sort'
        ? [t('database.sorting'), true, <SortPanel {...props} />]
        : panel.kind === 'layout'
          ? [t('slash.sections.layout'), false, <LayoutPanel {...props} />]
          : panel.kind === 'name'
            ? [t('pageMenu.rename'), false, <NameField {...props} id={panel.id} onDone={onClose} />]
            : panel.kind === 'formula'
              ? [
                  t('database.typeFormula'),
                  true,
                  <FormulaEditor {...props} name={panel.name} onDone={onClose} />,
                ]
              : [
                  t('database.properties'),
                  false,
                  <PropertiesPanel
                    {...props}
                    onFormula={(name) => onPanel({ kind: 'formula', anchor, name })}
                  />,
                ];
  return (
    <Popover
      // the panel that opens in place of another starts afresh
      key={`${panel.kind}/${panel.kind === 'formula' ? panel.name : ''}`}
      anchor={anchor}
      onClose={onClose}
      label={label}
      className={`db-panel${wide ? ' is-wide' : ''}`}
    >
      {content}
    </Popover>
  );
}

// a name no other view has, as a link to a view goes by it
export function freeName(views: ViewDefinition[], wanted: string): string {
  const taken = new Set(views.map((view) => view.name.toLowerCase()));
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
  return name;
}

export function AddView({
  base,
  view,
  edit,
  anchor,
  onAdded,
  onClose,
}: PanelProps & { anchor: HTMLElement; onAdded: (name: string) => void; onClose: () => void }) {
  const { vault } = useBasePlace();
  const add = (type: BaseViewType) => {
    const name = freeName(base.definition.views, viewWord(type));
    const shown = shownIds(view);
    // it begins with the same properties, and a board with something its cards can be told apart by
    const by =
      type === 'kanban' ? (view.definition.groupBy?.property ?? boardProperty(base, vault, shown)) : null;
    const made: { [key: string]: YamlValue } = {
      type,
      name,
      ...(view.definition.order ? { order: shown.map(writtenId) } : {}),
      ...(by ? { groupBy: { property: writtenId(by), direction: 'ASC' } } : {}),
    };
    edit((_, whole) => whole.addView(made));
    onAdded(name);
  };
  return (
    <Menu
      anchor={anchor}
      label={t('database.addAView')}
      onClose={onClose}
      entries={VIEW_TYPES.map((type) => ({
        label: viewWord(type),
        icon: VIEW_ICONS[type],
        onSelect: () => add(type),
      }))}
    />
  );
}

// the menu of a tab: what its view is called, how it is laid out and where it is among the others
export function ViewSettings({
  views,
  index,
  edit,
  anchor,
  onNamed,
  onClose,
}: {
  views: ViewDefinition[];
  index: number;
  edit: BaseEdit;
  anchor: MenuAnchor;
  // it goes by another name now, which is how the picked view is known
  onNamed: (before: string, name: string) => void;
  onClose: () => void;
}) {
  const definition = views[index];
  if (!definition) return null;
  const move = (to: number) => {
    edit((_, whole) => whole.moveView(index, to));
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('database.viewSettings')} className="db-panel">
      <label className="field">
        <span>{t('database.name')}</span>
        <DraftInput
          type="text"
          className="text-input small"
          label={t('database.viewName')}
          value={definition.name}
          editable
          onCommit={(text) => {
            const others = views.filter((_, at) => at !== index);
            const name = freeName(others, text.trim() || viewWord(definition.type));
            edit((one) => one.set('name', name));
            onNamed(definition.name, name);
          }}
        />
      </label>
      <TypeSelect definition={definition} edit={edit} />
      <div className="popover-actions">
        <button
          type="button"
          className="icon-button small"
          aria-label={t('bases.moveViewLeft')}
          title={t('bases.moveViewLeft')}
          disabled={index === 0}
          onClick={() => move(index - 1)}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="icon-button small"
          aria-label={t('bases.moveViewRight')}
          title={t('bases.moveViewRight')}
          disabled={index === views.length - 1}
          onClick={() => move(index + 1)}
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="button small"
          onClick={() => {
            edit((_, whole) => whole.copyView(index, freeName(views, definition.name)));
            onClose();
          }}
        >
          {t('pageMenu.duplicate')}
        </button>
        <button
          type="button"
          className="button small danger"
          disabled={views.length <= 1}
          onClick={() => {
            edit((_, whole) => whole.removeView(index));
            onClose();
          }}
        >
          <Trash2 size={13} /> {t('database.deleteView')}
        </button>
      </div>
    </Popover>
  );
}
