import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Calendar,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Columns3,
  Database,
  Download,
  Eye,
  EyeOff,
  FileText,
  Filter,
  GalleryVerticalEnd,
  GanttChart,
  GripVertical,
  LayoutDashboard,
  LayoutList,
  LayoutTemplate,
  Maximize2,
  Pencil,
  Paintbrush,
  Plus,
  Settings,
  Settings2,
  Table2,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cardPicture } from '../../../core/cards';
import { dateKey } from '../../../core/daily';
import { dateDays, formatDateValue, moveDateValue, parseDateValue } from '../../../core/dates';
import { describeClock } from '../../dateValues';
import { knownZone } from '../../zones';
import {
  numericProp,
  arrangeGroups,
  groupKey,
  canGroupBy,
  groupRows,
  groupValue,
  subGroupProp,
  subGroups,
  moveGroup,
  rowsOf,
  TITLE_PROP,
  moveKey,
  placeColumn,
  viewColumns,
  wrapsValues,
  VIEW_LABELS,
  visibleRows,
  newView,
  valueOf,
  columnTotal,
  totalsFor,
} from '../../../core/database';
import type { RowTint } from '../../../core/database';
import { foldTree, rowTree } from '../../../core/hierarchy';
import type { TreeEntry } from '../../../core/hierarchy';
import type { PropType, Total } from '../../../core/model';
import { displayTitle, hasOptions, VIEW_TYPES } from '../../../core/model';
import { unclaimedKeys } from '../../../core/properties';
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from '../../../core/migrations';
import type {
  DocNode,
  DatabaseDef,
  PageId,
  PageMeta,
  PropDef,
  PropValue,
  ViewDef,
  ViewType,
} from '../../../core/model';
import { newId, pickFiles, saveFile } from '../../platform/files';
import { eventsToIcs, parseIcs } from '../../../core/ics';
import { toast } from '../../ui';
import { openRow } from '../../openRow';
import { pointerPlace } from '../../contextMenu';
import { openPage } from '../../router';
import { createRowFromTemplate, newDatabaseTemplate, trashRows } from '../../operations';
import { databaseTemplates, defaultTemplate } from '../../../core/templates';
import { getState, run, useWorkspace } from '../../workspace';
import { usePreferences } from '../../platform/preferences';
import { Menu } from '../Menu';
import type { MenuAnchor, MenuEntry } from '../Menu';
import { Popover } from '../Popover';
import { Switch } from '../primitives';
import { Emoji } from '../Emoji';
import { PageIcon } from '../Sidebar';
import { addColumnsFromPages, createRow, setValue, updateDatabase, updateView } from './data';
import { addSourceTab, duplicateView, otherDatabases, removeView } from './sources';
import { BulkEditBar, toggleRowSelection } from './BulkEdit';
import { GroupCalcButton, Grouped, Limited, shownTotal, totalLabel } from './Grouped';
import { AutomationsPanel } from './AutomationsPanel';
import { ColorRulesPanel, TintedValue, tintStyle, titleTint, useRowTints } from './ColorRules';
import { FilterRuleEditor } from './FilterRuleEditor';
import { ChartSettings, ChartView } from './ChartView';
import { DashboardView } from './DashboardView';
import { DatabaseSettings } from './DatabaseSettings';
import { FormView } from './FormView';
import { TimelineView } from './TimelineView';
import { LinkedRowsSettings, NestToggle, nestIndent, useExpanded } from './SubItems';
import {
  Chip,
  DraftInput,
  NewProperty,
  ProgressBar,
  PropertyDisplay,
  PropertyInput,
  WrappedText,
} from './PropertyValue';
import { CardSettings } from './CardSettings';
import { useCover } from '../Cover';
import { PropertySettings } from './PropertySettings';
import { dateLocale, t, tp } from '../../i18n';
import { namedGroups, propLabel, sortLabel, viewLabel, viewName } from '../../i18n/labels';

const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  table: Table2,
  board: Columns3,
  calendar: Calendar,
  list: LayoutList,
  gallery: GalleryVerticalEnd,
  dashboard: LayoutDashboard,
  timeline: GanttChart,
  form: ClipboardList,
  chart: ChartColumn,
};

const viewKey = (id: PageId) => `morrow.view.${id}`;

function readViewChoice(id: PageId): string | null {
  try {
    return localStorage.getItem(viewKey(id));
  } catch {
    return null;
  }
}

export function DatabaseView({
  page,
  editable,
  onlyView = null,
  tabs: givenTabs,
}: {
  page: PageMeta;
  editable: boolean;
  // one view shown alone, without the tabs for the others, as a database embedded with #view does
  onlyView?: string | null;
  // the tabs of the database that shows this one's rows in one of them
  tabs?: ReactNode;
}) {
  const state = useWorkspace();
  const database = useMemo(() => page.database ?? { properties: [], views: [] }, [page.database]);
  const [viewId, setViewId] = useState<string | null>(() => readViewChoice(page.id));
  // views made for linked views in other pages show there, the database's own tabs leave them out
  const ownViews = useMemo(() => database.views.filter((candidate) => !candidate.linked), [database.views]);
  const view =
    database.views.find((candidate) => candidate.id === onlyView) ??
    ownViews.find((candidate) => candidate.id === viewId) ??
    ownViews[0] ??
    database.views[0] ??
    null;
  const allRows = useMemo(() => rowsOf(state, page.id), [state, page.id]);
  const rows = useMemo(
    () => (view ? visibleRows(allRows, view, database) : allRows),
    [allRows, view, database],
  );
  const [tabMenu, setTabMenu] = useState<{ view: ViewDef; anchor: MenuAnchor } | null>(null);
  const [movingView, setMovingView] = useState<string | null>(null);
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null);
  const selectionScope = `${page.id}:${view?.id ?? ''}`;
  const [selection, setSelection] = useState<{ scope: string; ids: Set<PageId> }>(() => ({
    scope: selectionScope,
    ids: new Set(),
  }));
  const selected = useMemo(
    () => (selection.scope === selectionScope ? selection.ids : new Set<PageId>()),
    [selection, selectionScope],
  );
  const lastSelectedRef = useRef<{ scope: string; id: PageId | null }>({ scope: selectionScope, id: null });

  const choose = (id: string) => {
    setViewId(id);
    try {
      localStorage.setItem(viewKey(page.id), id);
    } catch {
      // the choice is only remembered for convenience
    }
  };

  // a database always has at least one view
  useEffect(() => {
    if (editable && database.views.length === 0)
      updateDatabase(page.id, (current) => ({ ...current, views: [newView('table', current, newId)] }));
  }, [editable, database.views.length, page.id]);

  const selectedRows = useMemo(
    () => (view?.type === 'table' && editable ? rows.filter((row) => selected.has(row.id)) : []),
    [view?.type, editable, rows, selected],
  );
  // the rows of a table or timeline nested under their parents, the ones under a folded row left out
  const nesting = useExpanded(`${page.id}.${view?.id ?? ''}`);
  const nested = !!database.subItems && (view?.type === 'table' || view?.type === 'timeline');
  const fold = useMemo(
    () =>
      nested
        ? (subset: PageMeta[]) =>
            foldTree(rowTree(subset, database, allRows), nesting.expanded).map((entry) => entry.row)
        : undefined,
    [nested, database, allRows, nesting.expanded],
  );

  if (!view) return null;
  // properties in the order of the view's columns, for cards and lists as well as the table
  const visible = viewColumns(view, database.properties).filter(
    (column): column is PropDef => column !== TITLE_PROP && !view.hidden.includes(column.id),
  );
  const clearSelection = () => {
    setSelection({ scope: selectionScope, ids: new Set() });
    lastSelectedRef.current = { scope: selectionScope, id: null };
  };
  const toggleRow = (id: PageId, shiftKey: boolean, visibleRowIds: PageId[]) => {
    const anchor = lastSelectedRef.current.scope === selectionScope ? lastSelectedRef.current.id : null;
    setSelection((current) => {
      const base = current.scope === selectionScope ? current.ids : new Set<PageId>();
      return {
        scope: selectionScope,
        ids: toggleRowSelection(base, visibleRowIds, id, anchor, shiftKey),
      };
    });
    lastSelectedRef.current = { scope: selectionScope, id };
  };
  const toggleAllRows = (ids: PageId[], checked: boolean) => {
    setSelection((current) => {
      const next = new Set(current.scope === selectionScope ? current.ids : []);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return { scope: selectionScope, ids: next };
    });
    lastSelectedRef.current = { scope: selectionScope, id: null };
  };

  const others = addMenu ? otherDatabases(state, page.id) : [];
  const tabs = (
    <div className="db-tabs" role="tablist" aria-label={t('database.views')}>
      {(onlyView ? database.views.filter((candidate) => candidate.id === view.id) : ownViews).map(
        (candidate) => {
          // another database's view may have been made a board since
          const shown = candidate.source
            ? state.pages[candidate.source]?.database?.views.find((item) => item.id === candidate.sourceView)
            : undefined;
          const Icon = VIEW_ICONS[shown?.type ?? candidate.type];
          return (
            <button
              key={candidate.id}
              type="button"
              role="tab"
              aria-selected={candidate.id === view.id}
              title={
                candidate.source && state.pages[candidate.source]
                  ? t('database.rowsFrom', { name: displayTitle(state.pages[candidate.source]!) })
                  : undefined
              }
              className={`db-tab${candidate.id === view.id ? ' is-active' : ''}${movingView === candidate.id ? ' is-moving' : ''}`}
              onClick={() => choose(candidate.id)}
              // a view is dragged along the tabs to another place
              draggable={editable}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/x-morrow-view', candidate.id);
                setMovingView(candidate.id);
              }}
              onDragEnd={() => setMovingView(null)}
              onDragOver={(event) => movingView && event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const moved = movingView;
                setMovingView(null);
                if (!moved || moved === candidate.id) return;
                updateDatabase(page.id, (current) => {
                  const order = moveKey(
                    current.views.map((item) => item.id),
                    moved,
                    candidate.id,
                  );
                  return {
                    ...current,
                    views: order.map((id) => current.views.find((item) => item.id === id)!),
                  };
                });
              }}
              onContextMenu={(event) => {
                if (!editable) return;
                event.preventDefault();
                setTabMenu({ view: candidate, anchor: pointerPlace(event) });
              }}
              onDoubleClick={(event) =>
                editable && setTabMenu({ view: candidate, anchor: event.currentTarget })
              }
            >
              <Icon size={14} /> {viewName(candidate)}
            </button>
          );
        },
      )}
      {editable && !onlyView && (
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.addAView')}
          onClick={(event) => setAddMenu(event.currentTarget)}
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );
  const menus = (
    <>
      {addMenu && (
        <Menu
          anchor={addMenu}
          label={t('database.addAView')}
          onClose={() => setAddMenu(null)}
          entries={[
            ...VIEW_TYPES.map((type): MenuEntry => ({
              label: viewLabel(type),
              icon: VIEW_ICONS[type],
              onSelect: () => {
                const created = newView(type, database, newId);
                if (
                  updateDatabase(page.id, (current) => ({ ...current, views: [...current.views, created] }))
                )
                  choose(created.id);
              },
            })),
            ...(others.length
              ? [
                  { separator: true } as const,
                  {
                    label: t('database.fromAnother'),
                    icon: Database,
                    submenu: others.map((other): MenuEntry => ({
                      label: displayTitle(other),
                      onSelect: () => {
                        const id = addSourceTab(page.id, other.id);
                        if (id) choose(id);
                      },
                    })),
                  },
                ]
              : []),
          ]}
        />
      )}
      {tabMenu && (
        <ViewSettings
          dbId={page.id}
          database={database}
          view={tabMenu.view}
          anchor={tabMenu.anchor}
          onClose={() => setTabMenu(null)}
        />
      )}
    </>
  );
  // the tab shows another database: that one draws its own view, with its own tools, under these tabs
  if (view.source) {
    const source = state.pages[view.source];
    const drawn = source?.database?.views.find((item) => item.id === view.sourceView) ?? null;
    return source?.database && source.trashedAt === null && !drawn?.source ? (
      <>
        <DatabaseView
          key={`${source.id}/${view.sourceView}`}
          page={source}
          editable={editable}
          onlyView={drawn?.id ?? source.database.views.find((item) => !item.source)?.id ?? null}
          tabs={givenTabs ?? tabs}
        />
        {menus}
      </>
    ) : (
      <section className="database" aria-label={t('sidebar.database')}>
        <div className="db-bar">{givenTabs ?? tabs}</div>
        <p className="muted db-hint">{t('database.sourceGone')}</p>
        {menus}
      </section>
    );
  }

  return (
    <section
      className="database"
      aria-label={t('sidebar.database')}
      onKeyDown={(event) => {
        if (
          selectedRows.length === 0 ||
          (event.target as HTMLElement).closest(
            'input:not([type="checkbox"]), textarea, select, [role="dialog"]',
          )
        )
          return;
        if (event.key === 'Escape') clearSelection();
        // rows picked with their boxes go to the trash with delete, as files do
        if (editable && (event.key === 'Delete' || event.key === 'Backspace')) {
          event.preventDefault();
          if (trashRows(selectedRows.map((row) => row.id))) clearSelection();
        }
      }}
    >
      <div className="db-bar">
        {givenTabs ?? tabs}
        <Toolbar dbId={page.id} database={database} view={view} rows={allRows} editable={editable} />
      </div>
      {editable && <ColumnSuggestion dbId={page.id} database={database} rows={allRows} />}
      {selectedRows.length > 0 && (
        <BulkEditBar
          dbId={page.id}
          database={database}
          selectedRows={selectedRows}
          onClear={clearSelection}
        />
      )}

      {(view.type === 'table' || view.type === 'list' || view.type === 'gallery') &&
        (() => {
          // a table, list or gallery, split into groups when the view groups its rows
          const draw = (shown: PageMeta[], all: PageMeta[]) =>
            view.type === 'table' ? (
              <TableView
                dbId={page.id}
                database={database}
                view={view}
                rows={shown}
                totalRows={all}
                props={visible}
                editable={editable}
                selectedIds={selected}
                onToggleRow={(id, shiftKey) =>
                  toggleRow(
                    id,
                    shiftKey,
                    shown.map((item) => item.id),
                  )
                }
                onToggleAll={toggleAllRows}
                nesting={nested ? { allRows, ...nesting } : undefined}
              />
            ) : view.type === 'list' ? (
              <ListView
                rows={shown}
                props={visible}
                database={database}
                view={view}
                wrap={wrapsValues(view)}
              />
            ) : (
              <GalleryView
                rows={shown}
                props={visible}
                database={database}
                view={view}
                wrap={wrapsValues(view)}
              />
            );
          const grouped = !!view.groupBy && database.properties.some((prop) => prop.id === view.groupBy);
          return grouped ? (
            <Grouped
              dbId={page.id}
              database={database}
              view={view}
              rows={rows}
              editable={editable}
              fold={view.type === 'table' ? fold : undefined}
            >
              {draw}
            </Grouped>
          ) : (
            <Limited key={view.id} view={view} rows={rows} fold={view.type === 'table' ? fold : undefined}>
              {draw}
            </Limited>
          );
        })()}
      {view.type === 'board' && (
        <BoardView
          dbId={page.id}
          database={database}
          view={view}
          rows={rows}
          props={visible}
          editable={editable}
        />
      )}
      {view.type === 'dashboard' && (
        <DashboardView dbId={page.id} database={database} view={view} rows={rows} editable={editable} />
      )}
      {view.type === 'calendar' && (
        <CalendarView dbId={page.id} database={database} view={view} rows={rows} editable={editable} />
      )}
      {view.type === 'timeline' && (
        <TimelineView
          database={database}
          view={view}
          rows={rows}
          allRows={allRows}
          editable={editable}
          nesting={nested ? nesting : undefined}
        />
      )}
      {view.type === 'form' && (
        <FormView dbId={page.id} database={database} hidden={view.hidden} editable={editable} />
      )}
      {view.type === 'chart' && <ChartView database={database} view={view} rows={rows} />}
      {/* a chart draws its rows rather than showing them, so a new one would be made out of sight */}
      {!['table', 'dashboard', 'form', 'chart'].includes(view.type) && editable && (
        <span className="db-new-rows">
          <NewRowButton dbId={page.id} onClick={() => newRowAndOpen(page.id, {})} />
          <FromTemplate dbId={page.id} />
        </span>
      )}
      <p className="db-count muted small">
        {rows.length === allRows.length
          ? tp('database.rows', rows.length)
          : t('database.rowsOf', { count: rows.length, total: allRows.length })}
      </p>

      {menus}
    </section>
  );
}

// the rows with a date go out as a calendar file, all day events on their dates
function exportIcs(dbId: PageId, propId: string, rows: PageMeta[]): void {
  const page = getState().pages[dbId];
  const prop = page?.database?.properties.find((candidate) => candidate.id === propId);
  const events = rows.flatMap((row) => {
    const value = parseDateValue(row.properties[propId]);
    // a date goes out with its time, the day it runs to and the zone its times are in
    return value
      ? [
          {
            uid: `${row.id}@morrow`,
            date: value.start,
            time: value.startTime,
            end: value.end,
            endTime: value.endTime,
            // a zone this computer doesn't know would leave other calendars guessing, its times go out as written
            timeZone: prop?.timeZone && knownZone(prop.timeZone) ? prop.timeZone : null,
            title: displayTitle(row),
            description: '',
          },
        ]
      : [];
  });
  const name = page ? displayTitle(page) : 'Calendar';
  saveFile(`${name}.ics`, eventsToIcs(name, events), 'text/calendar');
}

// each event in a calendar file becomes a row on its date, with its notes as the row's text
async function importIcs(dbId: PageId, propId: string): Promise<void> {
  const [file] = await pickFiles('.ics,text/calendar', false);
  if (!file) return;
  const events = parseIcs(await file.text());
  for (const event of events.slice(0, 2000)) {
    const date = formatDateValue({ start: event.date, startTime: event.time, end: null, endTime: null });
    const id = createRow(dbId, { [propId]: date }, event.title || event.date);
    if (id && event.description)
      run({
        type: 'page.setDoc',
        id,
        now: Date.now(),
        doc: {
          type: 'doc',
          content: event.description
            .split('\n')
            .map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })),
        },
      });
  }
  toast(t('database.importedIcs', { count: events.length }));
}

// the database's templates beside New: a row from one of them, a new template, the one new rows start from
// and each to edit, where it can also be made to repeat. a row becomes one with Save as template in its
// page's menu too
function FromTemplate({ dbId }: { dbId: PageId }) {
  const state = useWorkspace();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const templates = databaseTemplates(state, dbId);
  const chosen = defaultTemplate(state, dbId)?.id ?? null;
  const setDefault = (id: PageId | null) =>
    updateDatabase(dbId, ({ defaultTemplate: _old, ...rest }) =>
      id ? { ...rest, defaultTemplate: id } : rest,
    );
  const entries: MenuEntry[] = templates.length
    ? [
        { heading: t('database.fromTemplate') },
        ...templates.map((template): MenuEntry => ({
          label: displayTitle(template),
          icon: FileText,
          onSelect: () => {
            const id = createRowFromTemplate(dbId, template.id);
            if (id) openRow(id);
          },
        })),
        { separator: true },
        {
          label: t('database.defaultTemplate'),
          icon: LayoutTemplate,
          submenu: [
            { label: t('database.emptyRow'), checked: chosen === null, onSelect: () => setDefault(null) },
            ...templates.map((template): MenuEntry => ({
              label: displayTitle(template),
              checked: template.id === chosen,
              onSelect: () => setDefault(template.id),
            })),
          ],
        },
        {
          label: t('database.editTemplate'),
          icon: Pencil,
          submenu: templates.map((template): MenuEntry => ({
            label: displayTitle(template),
            onSelect: () => openPage(template.id),
          })),
        },
        { label: t('database.newTemplate'), icon: Plus, onSelect: () => newDatabaseTemplate(dbId) },
      ]
    : [{ label: t('database.newTemplate'), icon: Plus, onSelect: () => newDatabaseTemplate(dbId) }];
  return (
    <>
      <button
        type="button"
        className="db-new-row"
        aria-haspopup="menu"
        onClick={(event) => setMenu(event.currentTarget)}
      >
        <LayoutTemplate size={14} /> {t('database.templates')}
      </button>
      {menu && (
        <Menu anchor={menu} label={t('database.templates')} onClose={() => setMenu(null)} entries={entries} />
      )}
    </>
  );
}

// New, which says so when new rows start from a template
function NewRowButton({ dbId, onClick }: { dbId: PageId; onClick: () => void }) {
  const template = defaultTemplate(useWorkspace(), dbId);
  return (
    <button
      type="button"
      className="db-new-row"
      title={template ? t('database.newFromDefault', { name: displayTitle(template) }) : undefined}
      onClick={onClick}
    >
      <Plus size={14} /> {t('database.new')}
    </button>
  );
}

// a new row starts from the database's default template when it has one
function newRow(dbId: PageId, values: Record<string, PropValue> = {}): PageId | null {
  const template = defaultTemplate(getState(), dbId);
  return template ? createRowFromTemplate(dbId, template.id, values) : createRow(dbId, values);
}

function newRowAndOpen(dbId: PageId, values: Record<string, PropValue>): void {
  const id = newRow(dbId, values);
  if (id) openRow(id);
}

function ViewSettings({
  dbId,
  database,
  view,
  anchor,
  onClose,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  anchor: MenuAnchor;
  onClose: () => void;
}) {
  const state = useWorkspace();
  // a tab for another database's rows has that database's view changed, only its name is its own
  const source = view.source ? state.pages[view.source] : undefined;
  const sourceView = source?.database?.views.find((item) => item.id === view.sourceView);
  const shown =
    source?.database && sourceView
      ? { dbId: source.id, database: source.database, view: sourceView }
      : { dbId, database, view };
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('database.viewSettings')}>
      {source && (
        <p className="muted small">
          {t('database.rowsFrom', { name: displayTitle(source) })}{' '}
          <button type="button" className="link-button" onClick={() => openPage(source.id)}>
            {t('database.openSource')}
          </button>
        </p>
      )}
      {/* a linked view's name is how its page finds it, so it keeps the one it was made with */}
      <label className="field" hidden={view.linked}>
        <span>{t('database.name')}</span>
        <DraftInput
          type="text"
          label={t('database.viewName')}
          className="text-input small"
          value={view.name}
          editable
          onCommit={(name) =>
            updateView(dbId, view.id, (current) => ({
              ...current,
              name: name.trim() || VIEW_LABELS[current.type],
            }))
          }
        />
      </label>
      <label className="field">
        <span>{t('slash.sections.layout')}</span>
        <select
          className="text-input small"
          value={shown.view.type}
          onChange={(event) =>
            updateView(shown.dbId, shown.view.id, (current) => {
              const type = event.target.value as ViewType;
              const fresh = newView(type, shown.database, () => current.id);
              return {
                ...current,
                type,
                groupBy: current.groupBy ?? fresh.groupBy,
                dateProp: current.dateProp ?? fresh.dateProp,
                // a view made a chart starts from the chart a new one would have
                ...(type === 'chart' && !current.chart ? { chart: fresh.chart } : {}),
              };
            })
          }
        >
          {VIEW_TYPES.map((type) => (
            <option key={type} value={type}>
              {viewLabel(type)}
            </option>
          ))}
        </select>
      </label>
      <div className="popover-actions">
        <button
          type="button"
          className="button small"
          onClick={() => {
            duplicateView(dbId, view);
            onClose();
          }}
        >
          {t('pageMenu.duplicate')}
        </button>
        <button
          type="button"
          className="button small danger"
          disabled={database.views.length <= 1}
          onClick={() => {
            removeView(dbId, view);
            onClose();
          }}
        >
          <Trash2 size={13} /> {t('database.deleteView')}
        </button>
      </div>
    </Popover>
  );
}

type ToolPanel = 'filter' | 'sort' | 'colors' | 'properties' | 'layout' | 'automations' | 'settings';

// the frontmatter keys rows already have but no column shows yet, such as the properties of notes that
// came from obsidian, offered once until they are added or dismissed
function ColumnSuggestion({
  dbId,
  database,
  rows,
}: {
  dbId: PageId;
  database: DatabaseDef;
  rows: PageMeta[];
}) {
  const keys = useMemo(() => unclaimedKeys(database, rows), [database, rows]);
  const storageKey = `morrow.columns-dismissed.${dbId}`;
  const [dismissed, setDismissed] = useState<string>(() => {
    try {
      return localStorage.getItem(storageKey) ?? '';
    } catch {
      return '';
    }
  });
  const signature = keys.join('\n');
  if (keys.length === 0 || dismissed === signature) return null;
  const names = keys.slice(0, 4).join(', ');
  const shown = keys.length > 4 ? t('database.andMore', { names, count: keys.length - 4 }) : names;
  return (
    <div className="db-suggest" role="note">
      <Columns3 size={14} />
      <span>{tp('database.suggestColumns', keys.length, { names: shown })}</span>
      <button type="button" className="button small" onClick={() => addColumnsFromPages(dbId, keys)}>
        {t('database.addAsColumns')}
      </button>
      <button
        type="button"
        className="icon-button tiny"
        aria-label={t('common.dismiss')}
        onClick={() => {
          setDismissed(signature);
          try {
            localStorage.setItem(storageKey, signature);
          } catch {
            // only a convenience
          }
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function Toolbar({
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
  const unclaimed = useMemo(() => unclaimedKeys(database, rows), [database, rows]);
  const [panel, setPanel] = useState<{ kind: ToolPanel; anchor: HTMLElement } | null>(null);
  const open = (kind: ToolPanel) => (event: React.MouseEvent<HTMLElement>) =>
    setPanel({ kind, anchor: event.currentTarget });
  const names = [
    { id: TITLE_PROP, name: database.titleName || t('database.name'), type: 'text' as const },
    // a button holds no value to filter or sort by
    ...database.properties.filter((prop) => prop.type !== 'button'),
  ];
  return (
    <div className="db-tools">
      {/* a form shows no rows, so there is nothing to filter or sort */}
      {view.type !== 'form' && (
        <>
          <button
            type="button"
            className={`text-tool${view.filters.length ? ' is-active' : ''}`}
            onClick={open('filter')}
            disabled={!editable}
          >
            <Filter size={13} /> {t('database.filter')}
            {view.filters.length ? ` ${view.filters.length}` : ''}
          </button>
          <button
            type="button"
            className={`text-tool${view.sorts.length ? ' is-active' : ''}`}
            onClick={open('sort')}
            disabled={!editable}
          >
            <ArrowDownUp size={13} /> {t('database.sort')}
            {view.sorts.length ? ` ${view.sorts.length}` : ''}
          </button>
        </>
      )}
      {/* a dashboard, a form and a chart show no rows to colour */}
      {view.type !== 'form' && view.type !== 'dashboard' && view.type !== 'chart' && (
        <button
          type="button"
          className={`text-tool${view.colorRules?.length ? ' is-active' : ''}`}
          onClick={open('colors')}
          disabled={!editable}
        >
          <Paintbrush size={13} /> {t('database.colors')}
          {view.colorRules?.length ? ` ${view.colorRules.length}` : ''}
        </button>
      )}
      {view.type !== 'dashboard' && view.type !== 'form' && (
        <button type="button" className="text-tool" onClick={open('layout')} disabled={!editable}>
          <Settings2 size={13} />{' '}
          {view.type === 'chart'
            ? t('database.chart.settings')
            : view.type === 'calendar' || view.type === 'timeline'
              ? t('database.date')
              : view.groupBy
                ? t('database.group')
                : t('slash.sections.layout')}
        </button>
      )}
      <button type="button" className="text-tool" onClick={open('properties')}>
        <Eye size={13} /> {t('database.properties')}
      </button>
      {editable && (
        <button
          type="button"
          className={`text-tool${database.automations?.length ? ' is-active' : ''}`}
          onClick={open('automations')}
        >
          <Zap size={13} /> {t('database.automations')}
          {database.automations?.length ? ` ${database.automations.length}` : ''}
        </button>
      )}
      {editable && (
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.settings')}
          title={t('database.settings')}
          onClick={open('settings')}
        >
          <Settings size={14} />
        </button>
      )}
      {panel?.kind === 'colors' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.colorRules')}
          className="db-panel is-wide"
        >
          <ColorRulesPanel dbId={dbId} database={database} view={view} />
        </Popover>
      )}
      {panel?.kind === 'automations' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.automations')}
          className="db-panel is-wide"
        >
          <AutomationsPanel dbId={dbId} database={database} />
        </Popover>
      )}
      {panel?.kind === 'filter' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.filters')}
          className="db-panel"
        >
          {view.filters.length === 0 && <p className="muted small">{t('database.noFilters')}</p>}
          {view.filters.map((rule) => (
            <FilterRuleEditor
              key={rule.id}
              database={database}
              rule={rule}
              removeLabel={t('database.removeFilter')}
              onChange={(patch) =>
                updateView(dbId, view.id, (current) => ({
                  ...current,
                  filters: current.filters.map((item) =>
                    item.id === rule.id ? { ...item, ...patch } : item,
                  ),
                }))
              }
              onRemove={() =>
                updateView(dbId, view.id, (current) => ({
                  ...current,
                  filters: current.filters.filter((item) => item.id !== rule.id),
                }))
              }
            />
          ))}
          <button
            type="button"
            className="link-button"
            onClick={() =>
              updateView(dbId, view.id, (current) => ({
                ...current,
                filters: [...current.filters, { id: newId(), prop: TITLE_PROP, op: 'contains', value: '' }],
              }))
            }
          >
            <Plus size={13} /> {t('database.addAFilter')}
          </button>
        </Popover>
      )}
      {panel?.kind === 'sort' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.sorting')}
          className="db-panel"
        >
          {view.sorts.length === 0 && <p className="muted small">{t('database.noSorts')}</p>}
          {view.sorts.map((sort, index) => (
            <div key={`${sort.prop}-${index}`} className="db-rule">
              <select
                className="text-input small"
                aria-label={t('database.sortBy')}
                value={sort.prop}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    sorts: current.sorts.map((item, i) =>
                      i === index ? { ...item, prop: event.target.value } : item,
                    ),
                  }))
                }
              >
                {[
                  ...names,
                  { id: 'created', name: t('database.created') },
                  { id: 'updated', name: t('database.edited') },
                ].map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              <select
                className="text-input small"
                aria-label={t('database.direction')}
                value={sort.dir}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    sorts: current.sorts.map((item, i) =>
                      i === index ? { ...item, dir: event.target.value === 'desc' ? 'desc' : 'asc' } : item,
                    ),
                  }))
                }
              >
                {(['desc', 'asc'] as const).map((dir) => (
                  <option key={dir} value={dir}>
                    {sortLabel(database, sort.prop, dir)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="icon-button tiny"
                aria-label={t('database.removeSort')}
                onClick={() =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    sorts: current.sorts.filter((_item, i) => i !== index),
                  }))
                }
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="link-button"
            onClick={() =>
              updateView(dbId, view.id, (current) => ({
                ...current,
                sorts: [...current.sorts, { prop: TITLE_PROP, dir: 'asc' }],
              }))
            }
          >
            <Plus size={13} /> {t('database.addASort')}
          </button>
        </Popover>
      )}
      {panel?.kind === 'layout' && view.type === 'chart' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.chart.settings')}
          className="db-panel"
        >
          <ChartSettings dbId={dbId} database={database} view={view} />
        </Popover>
      )}
      {panel?.kind === 'layout' && view.type !== 'chart' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('slash.sections.layout')}
          className="db-panel"
        >
          <label className="field">
            <span>
              {view.type === 'board'
                ? t('database.groupCardsBy')
                : view.type === 'calendar'
                  ? t('database.placeRowsBy')
                  : view.type === 'timeline'
                    ? t('database.timelineStart')
                    : t('database.groupRowsBy')}
            </span>
            <select
              className="text-input small"
              value={
                (view.type === 'calendar' || view.type === 'timeline' ? view.dateProp : view.groupBy) ?? ''
              }
              onChange={(event) =>
                updateView(dbId, view.id, (current) =>
                  current.type === 'calendar' || current.type === 'timeline'
                    ? { ...current, dateProp: event.target.value || null }
                    : { ...current, groupBy: event.target.value || null },
                )
              }
            >
              <option value="">{t('database.none')}</option>
              {database.properties
                .filter((prop) =>
                  view.type === 'calendar' || view.type === 'timeline'
                    ? prop.type === 'date'
                    : canGroupBy(prop),
                )
                .map((prop) => (
                  <option key={prop.id} value={prop.id}>
                    {prop.name}
                  </option>
                ))}
            </select>
          </label>
          {view.type === 'timeline' && (
            <label className="field">
              <span>{t('database.timelineEnd')}</span>
              <select
                className="text-input small"
                value={view.endProp ?? ''}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    endProp: event.target.value || null,
                  }))
                }
              >
                <option value="">{t('database.timelineOneDay')}</option>
                {database.properties
                  .filter((prop) => prop.type === 'date' && prop.id !== view.dateProp)
                  .map((prop) => (
                    <option key={prop.id} value={prop.id}>
                      {prop.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {view.type === 'gallery' && <CardSettings dbId={dbId} database={database} view={view} />}
          {['table', 'list', 'gallery', 'board'].includes(view.type) && view.groupBy && (
            <label className="field">
              <span>{view.type === 'board' ? t('database.laneBy') : t('database.subGroupBy')}</span>
              <select
                className="text-input small"
                value={view.subGroupBy ?? ''}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => {
                    const { subGroupBy: _old, ...rest } = current;
                    return event.target.value ? { ...rest, subGroupBy: event.target.value } : rest;
                  })
                }
              >
                <option value="">{t('database.none')}</option>
                {database.properties
                  .filter(
                    (prop) => prop.id !== view.groupBy && (hasOptions(prop.type) || prop.type === 'checkbox'),
                  )
                  .map((prop) => (
                    <option key={prop.id} value={prop.id}>
                      {prop.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {view.type !== 'calendar' &&
            view.type !== 'timeline' &&
            database.properties.some((prop) => prop.id === view.groupBy && prop.type === 'number') && (
              <NumberGroups dbId={dbId} view={view} />
            )}
          {view.type !== 'calendar' && view.type !== 'timeline' && view.groupBy && (
            <GroupSettings dbId={dbId} database={database} view={view} rows={rows} />
          )}
          {view.type === 'table' && (
            <label className="field">
              <span>{t('database.frozenColumns')}</span>
              <select
                className="text-input small"
                value={String(view.frozen ?? 0)}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => {
                    const { frozen: _old, ...rest } = current;
                    const frozen = Number(event.target.value);
                    return frozen > 0 ? { ...rest, frozen } : rest;
                  })
                }
              >
                <option value="0">{t('database.frozenNone')}</option>
                {[1, 2, 3, 4].map((count) => (
                  <option key={count} value={count}>
                    {count === 1 ? t('database.frozenFirst') : t('database.frozenCount', { count })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {view.type === 'table' && (
            <label className="field">
              <span>{t('database.frozenRows')}</span>
              <select
                className="text-input small"
                value={String(view.frozenRows ?? 0)}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => {
                    const { frozenRows: _old, ...rest } = current;
                    const frozenRows = Number(event.target.value);
                    return frozenRows > 0 ? { ...rest, frozenRows } : rest;
                  })
                }
              >
                <option value="0">{t('database.frozenNone')}</option>
                {[1, 2, 3, 4].map((count) => (
                  <option key={count} value={count}>
                    {count === 1
                      ? t('database.frozenHeader')
                      : count === 2
                        ? t('database.frozenHeaderAndFirst')
                        : t('database.frozenHeaderAndCount', { count: count - 1 })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {view.type !== 'calendar' && view.type !== 'board' && view.type !== 'timeline' && (
            <label className="field">
              <span>{t('database.loadLimit')}</span>
              <select
                className="text-input small"
                value={view.limit === undefined ? 'default' : String(view.limit)}
                onChange={(event) =>
                  updateView(dbId, view.id, (current) => {
                    const { limit: _old, ...rest } = current;
                    return event.target.value === 'default'
                      ? rest
                      : { ...rest, limit: Number(event.target.value) };
                  })
                }
              >
                <option value="default">{t('database.limitDefault')}</option>
                {[10, 25, 50, 100, 200, 500].map((count) => (
                  <option key={count} value={count}>
                    {t('database.limitRows', { count })}
                  </option>
                ))}
                <option value="0">{t('database.limitAll')}</option>
              </select>
            </label>
          )}
          <LinkedRowsSettings dbId={dbId} database={database} view={view} />
        </Popover>
      )}
      {panel?.kind === 'settings' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.settings')}
          className="db-panel"
        >
          <DatabaseSettings dbId={dbId} database={database} />
        </Popover>
      )}
      {panel?.kind === 'properties' && (
        <Popover
          anchor={panel.anchor}
          onClose={() => setPanel(null)}
          label={t('database.properties')}
          className="db-panel"
        >
          <ViewProperties dbId={dbId} database={database} view={view} editable={editable} />
          {editable && <NewProperty dbId={dbId} database={database} />}
          {editable && unclaimed.length > 0 && (
            <>
              <p className="db-panel-heading">{t('database.inYourPages')}</p>
              <ul className="db-prop-list">
                {unclaimed.map((key) => (
                  <li key={key}>
                    <span className="db-prop-name">{key}</span>
                    <button
                      type="button"
                      className="icon-button tiny"
                      aria-label={t('database.addColumnAria', { key })}
                      title={t('database.addAsAColumn')}
                      onClick={() => addColumnsFromPages(dbId, [key])}
                    >
                      <Plus size={13} />
                    </button>
                  </li>
                ))}
              </ul>
              {unclaimed.length > 1 && (
                <button
                  type="button"
                  className="button small"
                  onClick={() => addColumnsFromPages(dbId, unclaimed)}
                >
                  {t('database.addAllAsColumns')}
                </button>
              )}
            </>
          )}
        </Popover>
      )}
    </div>
  );
}

// the properties a view shows, in the order it shows them: each can be hidden or dragged to another place,
// all at once shown or hidden, and a table, list, board or gallery can wrap long values over more lines
function ViewProperties({
  dbId,
  database,
  view,
  editable,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  editable: boolean;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const listed = viewColumns(view, database.properties).filter(
    (column): column is PropDef => column !== TITLE_PROP,
  );
  const move = (key: string, index: number) =>
    index >= 0 &&
    index < listed.length &&
    updateView(dbId, view.id, (current) => ({
      ...current,
      columns: placeColumn(current, database.properties, key, index),
    }));
  const allShown = listed.every((prop) => !view.hidden.includes(prop.id));
  const allHidden = listed.every((prop) => view.hidden.includes(prop.id));
  // only these show the properties of their rows in order, the others place rows by a date or ask for values
  const laidOut =
    view.type === 'table' || view.type === 'list' || view.type === 'board' || view.type === 'gallery';
  const wrapLabel =
    view.type === 'table' || view.type === 'list'
      ? t('database.wrapAllColumns')
      : t('database.wrapAllProperties');
  return (
    <>
      {editable && listed.length > 1 && (
        <div className="db-prop-all">
          <button
            type="button"
            className="link-button small"
            disabled={allShown}
            onClick={() => updateView(dbId, view.id, (current) => ({ ...current, hidden: [] }))}
          >
            {t('database.showAllProps')}
          </button>
          <button
            type="button"
            className="link-button small"
            disabled={allHidden}
            onClick={() =>
              updateView(dbId, view.id, (current) => ({
                ...current,
                hidden: database.properties.map((prop) => prop.id),
              }))
            }
          >
            {t('database.hideAllProps')}
          </button>
        </div>
      )}
      <ul className="db-prop-list db-option-list">
        {listed.map((prop, index) => {
          const hidden = view.hidden.includes(prop.id);
          return (
            <li
              key={prop.id}
              className={`${dragging === prop.id ? 'is-dragging' : ''}${over === prop.id && dragging !== prop.id ? ' is-over' : ''}${hidden ? ' is-hidden' : ''}`}
              onDragOver={(event) => {
                if (!dragging) return;
                event.preventDefault();
                setOver(prop.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging) move(dragging, index);
                setDragging(null);
                setOver(null);
              }}
            >
              {editable && laidOut && (
                <button
                  type="button"
                  className="icon-button tiny drag-grip"
                  draggable
                  aria-label={t('database.moveOptionAria', { name: prop.name })}
                  title={t('database.moveOptionHint')}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', prop.id);
                    setDragging(prop.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    move(prop.id, index + (event.key === 'ArrowUp' ? -1 : 1));
                  }}
                >
                  <GripVertical size={13} />
                </button>
              )}
              <span className="db-prop-name">{prop.name}</span>
              <span className="muted small">{propLabel(prop.type)}</span>
              <button
                type="button"
                className="icon-button tiny"
                aria-label={
                  hidden
                    ? t('database.showProp', { name: prop.name })
                    : t('database.hideProp', { name: prop.name })
                }
                disabled={!editable}
                onClick={() =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    hidden: hidden
                      ? current.hidden.filter((id) => id !== prop.id)
                      : [...current.hidden, prop.id],
                  }))
                }
              >
                {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </li>
          );
        })}
      </ul>
      {laidOut && (
        <label className="field-inline">
          <span>{wrapLabel}</span>
          <Switch
            label={wrapLabel}
            checked={wrapsValues(view)}
            disabled={!editable}
            onChange={(wrap) =>
              updateView(dbId, view.id, (current) => {
                const { wrap: _old, ...rest } = current;
                // the layout's own way is not written down, so the file only says so when it differs
                return wrap === wrapsValues(rest) ? rest : { ...rest, wrap };
              })
            }
          />
        </label>
      )}
    </>
  );
}

// the groups of a grouped view: each can be left out or moved up or down, and empty ones hidden
// whether numbers are grouped in ranges, and how far each goes, or one by one
function NumberGroups({ dbId, view }: { dbId: PageId; view: ViewDef }) {
  const change = (step: number | undefined) =>
    updateView(dbId, view.id, (current) => {
      const { groupStep: _old, ...rest } = current;
      return step === undefined ? rest : { ...rest, groupStep: step };
    });
  return (
    <>
      <label className="field">
        <span>{t('database.numberGroups')}</span>
        <select
          className="text-input small"
          value={view.groupStep === 0 ? 'unique' : 'range'}
          onChange={(event) => change(event.target.value === 'unique' ? 0 : undefined)}
        >
          <option value="range">{t('database.numberRanges')}</option>
          <option value="unique">{t('database.numberUnique')}</option>
        </select>
      </label>
      {view.groupStep !== 0 && (
        <label className="field">
          <span>{t('database.rangeSize')}</span>
          <DraftInput
            type="text"
            label={t('database.rangeSize')}
            className="text-input small"
            value={view.groupStep ? String(view.groupStep) : ''}
            placeholder={t('database.rangeAuto')}
            editable
            onCommit={(text) => {
              const step = Number(text.replace(',', '.'));
              change(step > 0 && Number.isFinite(step) ? step : undefined);
            }}
          />
        </label>
      )}
    </>
  );
}

function GroupSettings({
  dbId,
  database,
  view,
  rows,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
}) {
  // the rows the view shows, ranges of numbers are cut by them
  const groups = namedGroups(
    groupRows(visibleRows(rows, view, database), view.groupBy, database, view.groupStep),
    database.properties.find((prop) => prop.id === view.groupBy),
  );
  const ordered = arrangeGroups(groups, { ...view, hiddenGroups: [], hideEmptyGroups: false });
  const hidden = view.hiddenGroups ?? [];
  return (
    <>
      <p className="db-panel-heading">{t('database.groups')}</p>
      <ul className="db-prop-list db-group-list">
        {ordered.map((group, index) => {
          const key = groupKey(group);
          const off = hidden.includes(key);
          return (
            <li key={key}>
              <span className={`chip color-${group.color}`}>{group.label}</span>
              <span className="muted small">{group.rows.length}</span>
              <button
                type="button"
                className="icon-button tiny"
                aria-label={t('database.moveGroupUp', { name: group.label })}
                disabled={index === 0}
                onClick={() =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    groupOrder: moveGroup(groups, current, key, -1),
                  }))
                }
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="icon-button tiny"
                aria-label={t('database.moveGroupDown', { name: group.label })}
                disabled={index === ordered.length - 1}
                onClick={() =>
                  updateView(dbId, view.id, (current) => ({
                    ...current,
                    groupOrder: moveGroup(groups, current, key, 1),
                  }))
                }
              >
                <ArrowDown size={13} />
              </button>
              <button
                type="button"
                className="icon-button tiny"
                aria-label={
                  off
                    ? t('database.showGroup', { name: group.label })
                    : t('database.hideGroup', { name: group.label })
                }
                onClick={() =>
                  updateView(dbId, view.id, (current) => {
                    const list = current.hiddenGroups ?? [];
                    return {
                      ...current,
                      hiddenGroups: off ? list.filter((item) => item !== key) : [...list, key],
                    };
                  })
                }
              >
                {off ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </li>
          );
        })}
      </ul>
      <label className="field-inline">
        <span>{t('database.hideEmptyGroups')}</span>
        <Switch
          label={t('database.hideEmptyGroups')}
          checked={view.hideEmptyGroups === true}
          onChange={(hideEmptyGroups) =>
            updateView(dbId, view.id, (current) => {
              const { hideEmptyGroups: _old, ...rest } = current;
              return hideEmptyGroups ? { ...rest, hideEmptyGroups: true } : rest;
            })
          }
        />
      </label>
    </>
  );
}

// rename a property, change its type or options, or delete it
interface ViewProps {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
  props: PropDef[];
  editable: boolean;
}

function RowTitle({
  row,
  editable,
  autoFocus,
  wrap = false,
  nest,
}: {
  row: PageMeta;
  editable: boolean;
  autoFocus?: boolean;
  wrap?: boolean;
  // where the row sits among its database's sub-items, when the database has them
  nest?: { entry: TreeEntry | undefined; open: boolean; onToggle: () => void; onAdd?: () => void };
}) {
  const rename = (title: string) => run({ type: 'page.rename', id: row.id, title, now: Date.now() });
  return (
    <div
      className={`db-title${nest ? ' is-nested' : ''}`}
      style={nest ? { paddingLeft: 2 + nestIndent(nest.entry?.depth ?? 0) } : undefined}
    >
      {nest && (
        <NestToggle
          row={row}
          childCount={nest.entry?.childCount ?? 0}
          open={nest.open}
          onToggle={nest.onToggle}
        />
      )}
      <span className="tree-icon">
        <PageIcon page={row} />
      </span>
      {wrap ? (
        <WrappedText
          label={t('database.name')}
          className="db-title-input db-title-wrap"
          value={row.title}
          placeholder={t('page.untitled')}
          editable={editable}
          singleLine
          onCommit={rename}
        />
      ) : (
        <DraftInput
          type="text"
          label={t('database.name')}
          className="db-title-input"
          value={row.title}
          placeholder={t('page.untitled')}
          editable={editable}
          onCommit={rename}
        />
      )}
      {autoFocus && <FocusRow id={row.id} />}
      {nest?.onAdd && (
        <button
          type="button"
          className="icon-button tiny db-open db-add-sub"
          aria-label={t('database.addSubItem', { title: displayTitle(row) })}
          title={t('database.addSubItem', { title: displayTitle(row) })}
          onClick={nest.onAdd}
        >
          <Plus size={13} />
        </button>
      )}
      <button
        type="button"
        className="icon-button tiny db-open"
        data-page-id={row.id}
        aria-label={t('database.openTitle', { title: displayTitle(row) })}
        title={t('common.open')}
        onClick={() => openRow(row.id)}
      >
        <Maximize2 size={13} />
      </button>
    </div>
  );
}

// moves focus into the title of a row just added to a table, which a sub-item is not always the last of
function FocusRow({ id }: { id: PageId }) {
  useEffect(() => {
    const own = document.querySelector<HTMLInputElement>(
      `.db-table tr[data-row-id="${CSS.escape(id)}"] .db-title-input`,
    );
    const inputs = document.querySelectorAll<HTMLInputElement>('.db-table .db-title-input');
    (own ?? inputs[inputs.length - 1])?.focus();
  }, [id]);
  return null;
}

const TITLE_WIDTH = 260;
const COLUMN_WIDTH = 180;
const SELECT_WIDTH = 34;

function SelectAllCheckbox({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="prop-checkbox db-row-checkbox"
      aria-label={t('database.selectAllRows')}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

// drag a column's right edge to size it, a double click goes back to the usual width
function ColumnResizer({
  width,
  onResize,
  onDone,
  onReset,
}: {
  width: number;
  onResize: (width: number) => void;
  onDone: (width: number) => void;
  onReset: () => void;
}) {
  return (
    <span
      className="db-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('database.dragToResize')}
      onDoubleClick={onReset}
      onPointerDown={(event) => {
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const start = event.clientX;
        let next = width;
        const move = (moved: PointerEvent) => {
          next = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width + moved.clientX - start));
          onResize(next);
        };
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          onDone(next);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      }}
    />
  );
}

// a share of the rows read as a percent and drawn out of all of them
const PERCENT = { format: 'percent', max: 1 } as const;

// what a table's column works out at its foot, picked from a menu. a column without one shows the word to
// pick it only while the pointer is over the table
function ColumnTotal({
  dbId,
  database,
  view,
  rows,
  propId,
  type,
  editable,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
  propId: string;
  type: PropType | 'title';
  editable: boolean;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const picked = view.totals?.[propId] as Total | undefined;
  const value = picked ? columnTotal(picked, rows, propId, database) : null;
  // counts are of rows, sums and the like read in the column's own currency or percent
  const shown = picked
    ? shownTotal(
        picked,
        value,
        type,
        database.properties.find((prop) => prop.id === propId),
      )
    : '';
  const set = (total: Total | null) =>
    updateView(dbId, view.id, (current) => {
      const totals = { ...(current.totals ?? {}) };
      if (total) totals[propId] = total;
      else delete totals[propId];
      const { totals: _old, ...rest } = current;
      return Object.keys(totals).length ? { ...rest, totals } : rest;
    });
  return (
    <>
      <button
        type="button"
        className={`db-total${picked ? ' is-set' : ''}`}
        disabled={!editable}
        onClick={(event) => setMenu(event.currentTarget)}
      >
        {picked ? (
          <>
            <span className="db-total-kind">{totalLabel(picked, type)}</span>{' '}
            {/* how much of a status is complete fills a bar, as notion shows it */}
            {picked === 'percentComplete' && value !== null ? (
              <ProgressBar prop={PERCENT} value={value} />
            ) : (
              shown
            )}
          </>
        ) : (
          <span className="db-total-pick">{t('database.calculate')}</span>
        )}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          label={t('database.calculate')}
          onClose={() => setMenu(null)}
          entries={[
            { label: t('database.totals.none'), onSelect: () => set(null) },
            ...totalsFor(type).map((total) => ({
              label: totalLabel(total, type),
              onSelect: () => set(total),
            })),
          ]}
        />
      )}
    </>
  );
}

function TableView({
  dbId,
  database,
  view,
  rows,
  props,
  editable,
  totalRows = rows,
  selectedIds,
  onToggleRow,
  onToggleAll,
  nesting,
}: ViewProps & {
  // all the rows of the table or its group, the ones not shown yet among them, for the totals at its foot
  totalRows?: PageMeta[];
  selectedIds: Set<PageId>;
  onToggleRow: (id: PageId, shiftKey: boolean) => void;
  onToggleAll: (ids: PageId[], checked: boolean) => void;
  // rows shown under their parents, set when the database has sub-items. rows come already in that order
  nesting?: {
    allRows: PageMeta[];
    expanded: ReadonlySet<PageId>;
    toggle: (id: PageId, open?: boolean) => void;
  };
}) {
  // the rows' names column renamed from its header, the database keeps what it is called
  const [renamingTitle, setRenamingTitle] = useState<HTMLElement | null>(null);
  const [header, setHeader] = useState<{ prop: PropDef; anchor: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [focusNew, setFocusNew] = useState<string | null>(null);
  const shiftKeyRef = useRef(false);
  // the width being dragged, saved to the view once the drag ends
  const [dragging, setDragging] = useState<{ key: string; width: number } | null>(null);
  // the column being dragged to another place
  const [moving, setMoving] = useState<string | null>(null);
  // where each of the rows kept in place starts, measured from the table as it is drawn
  const wrapRef = useRef<HTMLDivElement>(null);
  const [rowTops, setRowTops] = useState<number[]>([]);
  const frozenRowCount = view.frozenRows ?? 0;
  useEffect(() => {
    const table = wrapRef.current?.querySelector('table');
    if (!table || frozenRowCount === 0) return;
    const measure = () => {
      const next = Array.from(table.rows)
        .slice(0, frozenRowCount)
        .map((row) => row.offsetTop);
      setRowTops((current) => (current.join() === next.join() ? current : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, [frozenRowCount, rows.length]);
  const columns = viewColumns(view, props);
  const keyOf = (column: (typeof columns)[number]) => (column === TITLE_PROP ? TITLE_PROP : column.id);
  const wrap = wrapsValues(view);
  // each row's depth and the rows under it, worked out over all the rows so a folded row still has its arrow
  const tree = useMemo(
    () =>
      nesting
        ? new Map(rowTree(totalRows, database, nesting.allRows).map((entry) => [entry.row.id, entry]))
        : null,
    [nesting, totalRows, database],
  );
  const nestOf = (row: PageMeta) => {
    if (!nesting || !tree) return undefined;
    const parentProp = database.subItems?.parent;
    return {
      entry: tree.get(row.id),
      open: nesting.expanded.has(row.id),
      onToggle: () => nesting.toggle(row.id),
      // a row added under this one names it as its parent, and the two-way relation lists it back
      onAdd:
        editable && parentProp
          ? () => {
              const id = createRow(dbId, { [parentProp]: [displayTitle(row)] });
              if (!id) return;
              nesting.toggle(row.id, true);
              setFocusNew(id);
            }
          : undefined,
    };
  };
  const tints = useRowTints(rows, view, database);
  const moveColumn = (key: string, before: string) =>
    updateView(dbId, view.id, (current) => ({
      ...current,
      columns: moveKey(viewColumns(current, database.properties).map(keyOf), key, before),
    }));
  const widthOf = (key: string) =>
    dragging?.key === key
      ? dragging.width
      : (view.widths?.[key] ?? (key === TITLE_PROP ? TITLE_WIDTH : COLUMN_WIDTH));
  const saveWidth = (key: string, width: number | null) => {
    setDragging(null);
    updateView(dbId, view.id, (current) => {
      const widths = { ...current.widths };
      if (width === null) delete widths[key];
      else widths[key] = width;
      return { ...current, widths };
    });
  };
  const resizer = (key: string) =>
    editable && (
      <ColumnResizer
        width={widthOf(key)}
        onResize={(width) => setDragging({ key, width })}
        onDone={(width) => saveWidth(key, width)}
        onReset={() => saveWidth(key, null)}
      />
    );
  const total =
    (editable ? SELECT_WIDTH : 0) +
    widthOf(TITLE_PROP) +
    props.reduce((sum, prop) => sum + widthOf(prop.id), 0) +
    (editable ? 36 : 0);
  const selectedCount = rows.filter((row) => selectedIds.has(row.id)).length;
  const allChecked = rows.length > 0 && selectedCount === rows.length;
  const someChecked = selectedCount > 0 && selectedCount < rows.length;
  // the first columns the view keeps in place while the table scrolls sideways, each from where the ones
  // before it end. the row checkboxes stay in place with them
  const frozen = Math.min(view.frozen ?? 0, columns.length);
  const lead = editable ? SELECT_WIDTH : 0;
  const stuck = (index: number): React.CSSProperties | undefined => {
    if (index >= frozen) return undefined;
    let left = lead;
    for (let at = 0; at < index; at++) left += widthOf(keyOf(columns[at]!));
    return { position: 'sticky', left, zIndex: 2 };
  };
  const stuckClass = (index: number) =>
    index < frozen ? ` is-frozen${index === frozen - 1 ? ' is-frozen-last' : ''}` : '';
  const selectStuck: React.CSSProperties | undefined =
    frozen > 0 ? { position: 'sticky', left: 0, zIndex: 2 } : undefined;
  // the header row and the first rows the view keeps in place while the table scrolls up and down. the
  // table then scrolls in a box of its own, as a spreadsheet does, each kept row from where the ones above
  // it end
  const frozenRows = view.frozenRows ?? 0;
  const pinned = (row: number): React.CSSProperties | undefined =>
    row < frozenRows ? ({ '--pin-top': `${rowTops[row] ?? 0}px` } as React.CSSProperties) : undefined;
  return (
    <div
      className={`db-table-wrap${frozenRows > 0 ? ' has-frozen-rows' : ''}`}
      ref={wrapRef}
      data-frozen-rows={frozenRows || undefined}
    >
      <table
        className={`db-table${editable ? ' is-filled' : ''}${wrap ? ' is-wrapped' : ''}`}
        style={{ width: total }}
      >
        <colgroup>
          {editable && <col className="db-col-select" style={{ width: SELECT_WIDTH }} />}
          {columns.map((column) => (
            <col key={keyOf(column)} style={{ width: widthOf(keyOf(column)) }} />
          ))}
          {/* the add column takes whatever room is left, so the others keep the width they were given */}
          {editable && <col />}
        </colgroup>
        <thead>
          <tr
            className={frozenRows > 0 ? `is-pinned${frozenRows === 1 ? ' is-pinned-last' : ''}` : undefined}
            style={pinned(0)}
          >
            {editable && (
              <th
                scope="col"
                className={`db-col-select${frozen > 0 ? ' is-frozen' : ''}`}
                style={selectStuck}
              >
                <SelectAllCheckbox
                  checked={allChecked}
                  indeterminate={someChecked}
                  disabled={rows.length === 0}
                  onChange={(checked) =>
                    onToggleAll(
                      rows.map((row) => row.id),
                      checked,
                    )
                  }
                />
              </th>
            )}
            {columns.map((column, index) => {
              const key = keyOf(column);
              // a column is dragged by its header to another place, the name column too
              const drag = editable
                ? {
                    draggable: true,
                    onDragStart: (event: React.DragEvent) => {
                      if ((event.target as HTMLElement).closest('.db-resize')) return event.preventDefault();
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/x-morrow-column', key);
                      setMoving(key);
                    },
                    onDragEnd: () => setMoving(null),
                    onDragOver: (event: React.DragEvent) => {
                      if (moving) event.preventDefault();
                    },
                    onDrop: (event: React.DragEvent) => {
                      event.preventDefault();
                      if (moving) moveColumn(moving, key);
                      setMoving(null);
                    },
                  }
                : {};
              if (column === TITLE_PROP)
                return (
                  <th
                    key={key}
                    scope="col"
                    className={`db-col-title${moving === key ? ' is-moving' : ''}${stuckClass(index)}`}
                    style={stuck(index)}
                    {...drag}
                  >
                    <button
                      type="button"
                      className="db-header"
                      disabled={!editable}
                      onClick={(event) => setRenamingTitle(event.currentTarget)}
                    >
                      {database.titleName || t('database.name')}
                    </button>
                    {resizer(TITLE_PROP)}
                  </th>
                );
              return (
                <th
                  key={key}
                  scope="col"
                  className={`${moving === key ? 'is-moving' : ''}${stuckClass(index)}` || undefined}
                  style={stuck(index)}
                  {...drag}
                >
                  <button
                    type="button"
                    className="db-header"
                    disabled={!editable}
                    onClick={(event) => setHeader({ prop: column, anchor: event.currentTarget })}
                  >
                    {column.name}
                  </button>
                  {resizer(column.id)}
                </th>
              );
            })}
            {editable && (
              <th className="db-col-add">
                <button
                  type="button"
                  className="icon-button tiny"
                  aria-label={t('page.addAProperty')}
                  onClick={(event) => setAdding(event.currentTarget)}
                >
                  <Plus size={13} />
                </button>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const isSelected = editable && selectedIds.has(row.id);
            const isPinned = index + 1 < frozenRows;
            const tint = tints.get(row.id);
            const cellTint = (key: string) => tint?.cells[key];
            return (
              <tr
                key={row.id}
                data-row-id={row.id}
                className={
                  [
                    isSelected ? 'is-selected' : '',
                    isPinned ? 'is-pinned' : '',
                    isPinned && index + 2 === frozenRows ? 'is-pinned-last' : '',
                    tint?.row ? 'has-tint' : '',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                style={{ ...(isPinned ? pinned(index + 1) : undefined), ...tintStyle(tint?.row) }}
              >
                {editable && (
                  <td className={`db-col-select${frozen > 0 ? ' is-frozen' : ''}`} style={selectStuck}>
                    <input
                      type="checkbox"
                      className="prop-checkbox db-row-checkbox"
                      aria-label={t('database.selectRow', { title: displayTitle(row) })}
                      checked={isSelected}
                      onClick={(event) => {
                        shiftKeyRef.current = event.shiftKey;
                      }}
                      onChange={() => {
                        const shift = shiftKeyRef.current;
                        shiftKeyRef.current = false;
                        onToggleRow(row.id, shift);
                      }}
                    />
                  </td>
                )}
                {columns.map((column, index) =>
                  column === TITLE_PROP ? (
                    <td
                      key={TITLE_PROP}
                      className={`db-col-title${stuckClass(index)}${cellTint(TITLE_PROP) ? ' has-tint' : ''}`}
                      style={{ ...stuck(index), ...tintStyle(cellTint(TITLE_PROP)) }}
                    >
                      <RowTitle
                        row={row}
                        editable={editable}
                        autoFocus={focusNew === row.id}
                        wrap={wrap}
                        nest={nestOf(row)}
                      />
                    </td>
                  ) : (
                    <td
                      key={column.id}
                      className={
                        // a tick box sits in the middle of its column, against the left edge it looked cramped
                        `${column.type === 'checkbox' ? 'db-col-checkbox' : ''}${stuckClass(index)}${
                          cellTint(column.id) ? ' has-tint' : ''
                        }`.trim() || undefined
                      }
                      style={{ ...stuck(index), ...tintStyle(cellTint(column.id)) }}
                    >
                      <PropertyInput dbId={dbId} prop={column} row={row} editable={editable} wrap={wrap} />
                    </td>
                  ),
                )}
                {editable && <td />}
              </tr>
            );
          })}
        </tbody>
        {(editable || Object.keys(view.totals ?? {}).length > 0) && (
          <tfoot>
            <tr className="db-totals">
              {editable && (
                <td className={`db-col-select${frozen > 0 ? ' is-frozen' : ''}`} style={selectStuck} />
              )}
              {columns.map((column, index) => {
                const id = column === TITLE_PROP ? TITLE_PROP : column.id;
                return (
                  <td key={id} className={stuckClass(index).trim() || undefined} style={stuck(index)}>
                    <ColumnTotal
                      dbId={dbId}
                      database={database}
                      view={view}
                      rows={totalRows}
                      propId={id}
                      type={
                        column === TITLE_PROP
                          ? 'title'
                          : // a rollup that works out a number is added up as one
                            column.type === 'rollup' && numericProp(column)
                            ? 'number'
                            : column.type
                      }
                      editable={editable}
                    />
                  </td>
                );
              })}
              {editable && <td />}
            </tr>
          </tfoot>
        )}
      </table>
      {editable && (
        <span className="db-new-rows">
          <NewRowButton
            dbId={dbId}
            onClick={() => {
              const id = newRow(dbId);
              if (id) setFocusNew(id);
            }}
          />
          <FromTemplate dbId={dbId} />
        </span>
      )}
      {renamingTitle && (
        <Popover
          anchor={renamingTitle}
          onClose={() => setRenamingTitle(null)}
          label={t('database.renameTitle')}
        >
          <label className="field">
            <span>{t('database.name')}</span>
            <DraftInput
              type="text"
              label={t('database.renameTitle')}
              className="text-input small"
              value={database.titleName ?? ''}
              placeholder={t('database.name')}
              editable
              onCommit={(name) =>
                updateDatabase(dbId, (current) => {
                  const { titleName: _old, ...rest } = current;
                  return name.trim() ? { ...rest, titleName: name.trim().slice(0, 200) } : rest;
                })
              }
            />
          </label>
        </Popover>
      )}
      {header && (
        <PropertySettings
          dbId={dbId}
          database={database}
          prop={header.prop}
          view={view}
          anchor={header.anchor}
          onClose={() => setHeader(null)}
        />
      )}
      {adding && (
        <Popover
          anchor={adding}
          onClose={() => setAdding(null)}
          label={t('database.newProperty')}
          className="db-panel"
        >
          <NewProperty dbId={dbId} database={database} onDone={() => setAdding(null)} />
        </Popover>
      )}
    </div>
  );
}

function Card({
  row,
  props,
  database,
  gallery,
  wrap = true,
  tint,
}: {
  row: PageMeta;
  props: PropDef[];
  database: DatabaseDef;
  // the gallery it is in, which has pictures on its cards
  gallery?: ViewDef;
  wrap?: boolean;
  // the colours the view's rules give the card and its values
  tint?: RowTint;
}) {
  const state = useWorkspace();
  const doc = state.docs[row.id];
  const picture = useMemo(
    () => (gallery ? cardPicture(gallery.cards, row, doc, database) : null),
    [gallery, row, doc, database],
  );
  const { className: gradient, image } = useCover(picture);
  const progress = useMemo(() => taskProgress(doc), [doc]);
  return (
    <button
      type="button"
      className={`db-card${wrap ? '' : ' is-clipped'}${tint?.row ? ' has-tint' : ''}`}
      style={tintStyle(tint?.row)}
      data-page-id={row.id}
      onClick={() => openRow(row.id)}
    >
      {gallery && gallery.cards?.image !== 'none' && (
        <span className={`db-cover${picture && !image ? ` ${gradient}` : ''}`}>
          {image && <img src={image} alt="" loading="lazy" draggable={false} />}
        </span>
      )}
      <span className="db-card-words">
        <span className="db-card-title">
          {row.icon && <Emoji emoji={row.icon} className="db-card-icon" />}
          <TintedValue color={tint?.cells[TITLE_PROP]}>{displayTitle(row)}</TintedValue>
        </span>
        <span className="db-card-props">
          {props.map((prop) => (
            <TintedValue key={prop.id} color={tint?.cells[prop.id]}>
              <PropertyDisplay
                prop={prop}
                value={valueOf(row, prop.id, database)}
                database={database}
                row={row}
              />
            </TintedValue>
          ))}
        </span>
        {progress.total > 0 && (
          <span
            className="db-progress"
            title={t('database.tasksDone', { done: progress.done, total: progress.total })}
          >
            <span className="db-progress-bar">
              <span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
            </span>
            <span className="db-progress-label">
              {progress.done}/{progress.total}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}

// how many of the checklist items in a page are ticked
function taskProgress(doc: DocNode | undefined): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const visit = (node: DocNode) => {
    if (node.type === 'taskItem') {
      total++;
      if (node.attrs?.checked === true) done++;
    }
    for (const child of node.content ?? []) visit(child);
  };
  if (doc) visit(doc);
  return { done, total };
}

const DRAG = 'application/x-morrow-row';

function BoardView({ dbId, database, view, rows, props, editable }: ViewProps) {
  const prop = database.properties.find((candidate) => candidate.id === view.groupBy);
  // an empty column for rows without a value only adds noise. the view's order and hidden groups count too
  const groups = arrangeGroups(
    namedGroups(groupRows(rows, view.groupBy, database, view.groupStep), prop),
    view,
  ).filter((group) => group.key !== null || group.rows.length > 0);
  const [over, setOver] = useState<string | null>(null);
  const [folded, setFolded] = useState<string[] | null>(null);
  const tints = useRowTints(rows, view, database);
  if (!prop) return <p className="muted db-hint">{t('database.boardHint')}</p>;
  const lane = subGroupProp(view, database);
  const shown = props.filter((item) => item.id !== prop.id && item.id !== lane?.id);
  const collapsed = folded ?? view.collapsedGroups ?? [];
  const toggle = (key: string) => {
    const next = collapsed.includes(key) ? collapsed.filter((item) => item !== key) : [...collapsed, key];
    if (editable) {
      setFolded(null);
      updateView(dbId, view.id, (current) => ({ ...current, collapsedGroups: next }));
    } else setFolded(next);
  };
  // the columns of the board, or of one lane of it, where a card dropped or made also takes the lane's value
  const columns = (laneRows: PageMeta[] | null, laneKey: string | null, extra: Record<string, PropValue>) => (
    <div className="db-board">
      {groups.map((group) => {
        const key = group.key ?? '__none';
        const spot = laneKey === null ? key : `${laneKey}/${key}`;
        const cards = laneRows ? group.rows.filter((row) => laneRows.includes(row)) : group.rows;
        return (
          <section
            key={key}
            className={`db-column color-${group.color ?? 'gray'}${over === spot ? ' is-over' : ''}`}
            aria-label={group.label}
            onDragOver={(event) => {
              if (!editable || !event.dataTransfer.types.includes(DRAG)) return;
              event.preventDefault();
              setOver(spot);
            }}
            onDragLeave={() => setOver((current) => (current === spot ? null : current))}
            onDrop={(event) => {
              setOver(null);
              const id = event.dataTransfer.getData(DRAG);
              if (!id) return;
              // a number that is in the range already stays the number it is
              if (prop.type !== 'number' || !group.rows.some((row) => row.id === id))
                setValue(id, prop.id, groupValue(prop, group.key));
              for (const [propId, value] of Object.entries(extra)) setValue(id, propId, value);
            }}
          >
            <header className="db-column-head">
              <span className="db-column-dot" aria-hidden="true" />
              <Chip option={{ name: group.label, color: group.color }} />
              <GroupCalcButton dbId={dbId} database={database} view={view} rows={cards} editable={editable} />
            </header>
            {cards.map((row) => (
              <div
                key={row.id}
                draggable={editable}
                onDragStart={(event) => {
                  event.dataTransfer.setData(DRAG, row.id);
                  event.dataTransfer.effectAllowed = 'move';
                }}
              >
                <Card
                  row={row}
                  props={shown}
                  database={database}
                  wrap={wrapsValues(view)}
                  tint={tints.get(row.id)}
                />
              </div>
            ))}
            {editable && (
              <button
                type="button"
                className="db-new-row"
                onClick={() => newRowAndOpen(dbId, { [prop.id]: groupValue(prop, group.key), ...extra })}
              >
                <Plus size={13} /> {t('database.new')}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
  if (!lane) return columns(null, null, {});
  // with a sub-group the board is split into lanes, one for each of its values, with the same columns in each
  return (
    <div className="db-lanes">
      {namedGroups(subGroups(rows, view, database), lane).map((sub) => {
        const key = `lane:${groupKey(sub)}`;
        const open = !collapsed.includes(key);
        return (
          <section key={key} className="db-lane" aria-label={sub.label}>
            <div className="db-group-head">
              <button
                type="button"
                className="db-group-toggle"
                aria-expanded={open}
                onClick={() => toggle(key)}
              >
                <ChevronRight size={14} className={`db-group-chevron${open ? ' is-open' : ''}`} />
                <Chip option={{ name: sub.label, color: sub.color }} />
              </button>
              <GroupCalcButton
                dbId={dbId}
                database={database}
                view={view}
                rows={sub.rows}
                editable={editable}
              />
            </div>
            {open && columns(sub.rows, key, { [lane.id]: groupValue(lane, sub.key) })}
          </section>
        );
      })}
    </div>
  );
}

function CalendarView({ dbId, database, view, rows, editable }: Omit<ViewProps, 'props'>) {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [over, setOver] = useState<string | null>(null);
  // the day a row was picked up from, so one that runs for days moves by as many days as it was dragged
  const draggedFrom = useRef<string | null>(null);
  const { weekStart } = usePreferences();
  const tints = useRowTints(rows, view, database);
  const prop = database.properties.find((candidate) => candidate.id === view.dateProp);
  if (!prop) return <p className="muted db-hint">{t('database.calendarHint')}</p>;
  const start = new Date(month);
  start.setDate(1 - ((month.getDay() - weekStart + 7) % 7));
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
  const byDay = new Map<string, PageMeta[]>();
  // a row shows on each day its date covers, the start, the end and the days between, by its time on each.
  // the days are counted from the first one shown, so a range begun months ago still shows on this month's
  const firstShown = dateKey(days[0]!);
  for (const row of rows) {
    for (const day of dateDays(row.properties[prop.id], days.length, firstShown))
      byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  for (const [day, list] of byDay)
    byDay.set(
      day,
      [...list].sort((a, b) =>
        (parseDateValue(a.properties[prop.id])?.startTime ?? '').localeCompare(
          parseDateValue(b.properties[prop.id])?.startTime ?? '',
        ),
      ),
    );
  const today = dateKey(new Date());
  const shift = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));
  return (
    <div className="db-calendar">
      <header className="db-calendar-head">
        <h3>{month.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' })}</h3>
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.previousMonth')}
          onClick={() => shift(-1)}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          className="button small"
          onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
        >
          {t('sidebar.today')}
        </button>
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.nextMonth')}
          onClick={() => shift(1)}
        >
          <ChevronRight size={15} />
        </button>
        <span className="db-calendar-files">
          <button
            type="button"
            className="button small"
            title={t('database.exportIcsHint')}
            onClick={() => exportIcs(dbId, prop.id, rows)}
          >
            <Download size={14} /> .ics
          </button>
          {editable && (
            <button
              type="button"
              className="button small"
              title={t('database.importIcsHint')}
              onClick={() => void importIcs(dbId, prop.id)}
            >
              <Upload size={14} /> .ics
            </button>
          )}
        </span>
      </header>
      <div className="db-calendar-grid" role="grid">
        {days.slice(0, 7).map((day) => (
          <div key={day.toISOString()} className="db-weekday" role="columnheader">
            {day.toLocaleDateString(dateLocale(), { weekday: 'short' })}
          </div>
        ))}
        {days.map((day) => {
          const key = dateKey(day);
          const inMonth = day.getMonth() === month.getMonth();
          return (
            <div
              key={key}
              role="gridcell"
              className={`db-day${inMonth ? '' : ' is-outside'}${key === today ? ' is-today' : ''}${over === key ? ' is-over' : ''}`}
              onDragOver={(event) => {
                if (!editable || !event.dataTransfer.types.includes(DRAG)) return;
                event.preventDefault();
                setOver(key);
              }}
              onDragLeave={() => setOver((current) => (current === key ? null : current))}
              onDrop={(event) => {
                setOver(null);
                const id = event.dataTransfer.getData(DRAG);
                const from = draggedFrom.current;
                draggedFrom.current = null;
                // a row dragged to another day keeps its time and how many days it runs for
                if (id)
                  setValue(id, prop.id, moveDateValue(getState().pages[id]?.properties[prop.id], key, from));
              }}
            >
              <span className="db-day-number">{day.getDate()}</span>
              {(byDay.get(key) ?? []).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`db-event${titleTint(tints.get(row.id)) ? ' has-tint' : ''}`}
                  style={tintStyle(titleTint(tints.get(row.id)))}
                  draggable={editable}
                  onDragStart={(event) => {
                    draggedFrom.current = key;
                    event.dataTransfer.setData(DRAG, row.id);
                  }}
                  // a drag let go outside the calendar leaves no day behind for the next one
                  onDragEnd={() => (draggedFrom.current = null)}
                  data-page-id={row.id}
                  onClick={() => openRow(row.id)}
                >
                  {(() => {
                    // the time it starts, on the day it starts
                    const date = parseDateValue(row.properties[prop.id]);
                    return date?.startTime && date.start === key ? (
                      <span className="db-event-time">{describeClock(date.startTime, prop.timeStyle)} </span>
                    ) : null;
                  })()}
                  {displayTitle(row)}
                </button>
              ))}
              {editable && (
                <button
                  type="button"
                  className="db-day-add"
                  aria-label={t('database.newRowOn', { date: day.toLocaleDateString(dateLocale()) })}
                  onClick={() => newRowAndOpen(dbId, { [prop.id]: key })}
                >
                  <Plus size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ListView({
  rows,
  props,
  database,
  view,
  wrap,
}: {
  rows: PageMeta[];
  props: PropDef[];
  database: DatabaseDef;
  view: ViewDef;
  wrap: boolean;
}) {
  const tints = useRowTints(rows, view, database);
  return (
    <ul className={`link-list db-list${wrap ? ' is-wrapped' : ''}`}>
      {rows.map((row) => {
        const tint = tints.get(row.id);
        return (
          <li key={row.id}>
            <button
              type="button"
              className={`link-row${tint?.row ? ' has-tint' : ''}`}
              style={tintStyle(tint?.row)}
              data-page-id={row.id}
              onClick={() => openRow(row.id)}
            >
              <span className="tree-icon">
                <PageIcon page={row} />
              </span>
              <span className="link-row-title">
                <TintedValue color={tint?.cells[TITLE_PROP]}>{displayTitle(row)}</TintedValue>
              </span>
              <span className="db-card-props">
                {props.map((prop) => (
                  <TintedValue key={prop.id} color={tint?.cells[prop.id]}>
                    <PropertyDisplay
                      prop={prop}
                      value={valueOf(row, prop.id, database)}
                      database={database}
                      row={row}
                    />
                  </TintedValue>
                ))}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function GalleryView({
  rows,
  props,
  database,
  view,
  wrap,
}: {
  rows: PageMeta[];
  props: PropDef[];
  database: DatabaseDef;
  view: ViewDef;
  wrap: boolean;
}) {
  const tints = useRowTints(rows, view, database);
  const { size, ratio, fit, beside } = view.cards ?? {};
  return (
    <div
      className={`db-gallery${ratio ? ' has-shape' : ''}${fit ? ' is-whole' : ''}${beside ? ' is-beside' : ''}`}
      style={
        {
          ...(size ? { '--card': `${size}px` } : {}),
          ...(ratio ? { '--shape': String(1 / ratio) } : {}),
        } as React.CSSProperties
      }
    >
      {rows.map((row) => (
        <Card
          key={row.id}
          row={row}
          props={props}
          database={database}
          gallery={view}
          wrap={wrap}
          tint={tints.get(row.id)}
        />
      ))}
    </div>
  );
}
