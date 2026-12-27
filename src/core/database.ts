// databases are pages whose subpages are rows, each row keeps its values in its frontmatter
import { contactType } from './contact';
import {
  dateEnd,
  dateSortKey,
  dateStart,
  formatDateValue,
  parseDateValue,
  parseLooseDate,
  parseRelativeDays,
  relativeRange,
  readDateText,
} from './dates';
import { looksLikePlaces, placeText } from './place';
import {
  AUTO_COLORS,
  displayTitle,
  hasOptions,
  isFilterGroup,
  isRowTime,
  isSourceOf,
  ROLLUP_CALCS,
  TOTALS,
} from './model';
export { TOTALS } from './model';
import type {
  ChartDef,
  ColorName,
  ColorRule,
  NumberFormat,
  DatabaseDef,
  Total,
  FilterNode,
  FilterOp,
  FilterRule,
  PageId,
  PageMeta,
  PropDef,
  PropType,
  PropValue,
  RollupCalc,
  SelectOption,
  SortRule,
  ViewDef,
  ViewType,
  Widget,
  WorkspaceState,
} from './model';
import { computeFormula, FormulaText } from './formula';
import type { FormulaAnswer, FormulaInput, FormulaRun, FormulaValue } from './formula';
import { dateKey } from './daily';
import { resolveLinkTarget } from './search';
import { childrenOf } from './tree';
import { formatUniqueId, parseUniqueId } from './uniqueId';
import { orderedOptions, statusGroupFromValue, statusGroupOf, statusOptions } from './status';

// pseudo properties every row has
export const TITLE_PROP = 'title';
export const CREATED_PROP = 'created';
export const UPDATED_PROP = 'updated';

export const VIEW_LABELS: Record<ViewType, string> = {
  table: 'Table',
  board: 'Board',
  calendar: 'Calendar',
  list: 'List',
  gallery: 'Gallery',
  dashboard: 'Dashboard',
  timeline: 'Timeline',
  form: 'Form',
  chart: 'Chart',
};

export function filterOpsFor(type: PropType | 'title'): FilterOp[] {
  switch (type) {
    case 'number':
      return ['is', 'isNot', 'gt', 'lt', 'empty', 'notEmpty'];
    case 'date':
    case 'createdTime':
    case 'editedTime':
      return ['is', 'isNot', 'lt', 'gt', 'lte', 'gte', 'between', 'relative', 'empty', 'notEmpty'];
    // a unique id is found by its number or by the text it shows, such as TASK-12
    case 'uniqueId':
      return ['is', 'isNot', 'gt', 'lt', 'contains', 'notContains', 'empty', 'notEmpty'];
    case 'checkbox':
      return ['checked', 'unchecked'];
    case 'select':
    case 'multiSelect':
    case 'status':
      return ['is', 'isNot', 'empty', 'notEmpty'];
    // a formula can give words, a number or a tick, so it can be filtered as text or as a tick box
    case 'formula':
      return ['contains', 'notContains', 'is', 'isNot', 'checked', 'unchecked', 'empty', 'notEmpty'];
    default:
      return ['contains', 'notContains', 'is', 'isNot', 'empty', 'notEmpty'];
  }
}

// conditions that test a row alone, the others compare it with a value
const VALUELESS_OPS: ReadonlySet<FilterOp> = new Set<FilterOp>(['empty', 'notEmpty', 'checked', 'unchecked']);
export function filterNeedsValue(op: FilterOp): boolean {
  return !VALUELESS_OPS.has(op);
}

// a time a row came with, from the date it had before its column was made a created or an edited time. it
// stays as it is, morrow only fills in the rows without one
export function lockedTime(value: PropValue | undefined): number | null {
  const date = parseDateValue(value);
  if (!date) return null;
  const time = new Date(`${date.start}T${date.startTime ?? '00:00'}`).getTime();
  return Number.isNaN(time) ? null : time;
}

export function newOption(name: string, index: number, newId: () => string): SelectOption {
  return { id: newId(), name, color: AUTO_COLORS[index % AUTO_COLORS.length]! };
}

// the property a board groups by and a chart counts by when nothing says: a status, else a select
function choiceProp(database: DatabaseDef): PropDef | undefined {
  return (
    database.properties.find((prop) => prop.type === 'status') ??
    database.properties.find((prop) => prop.type === 'select')
  );
}

export function newView(type: ViewType, database: DatabaseDef, newId: () => string): ViewDef {
  const select = choiceProp(database);
  const date = database.properties.find((prop) => prop.type === 'date');
  return {
    id: newId(),
    name: VIEW_LABELS[type],
    type,
    filters: [],
    sorts: [],
    groupBy: type === 'board' ? (select?.id ?? null) : null,
    dateProp: type === 'calendar' || type === 'timeline' ? (date?.id ?? null) : null,
    // a timeline ends its bars at a second date when the database has one
    ...(type === 'timeline'
      ? { endProp: database.properties.filter((prop) => prop.type === 'date')[1]?.id ?? null }
      : {}),
    hidden: [],
    // a dashboard starts with the number of rows and charts of what the database already has
    ...(type === 'dashboard' ? { widgets: defaultWidgets(database, newId) } : {}),
    ...(type === 'chart' ? { chart: defaultChart(database) } : {}),
  };
}

// a new chart counts the rows by the first choice the database has, or by a date when it has none
export function defaultChart(database: DatabaseDef): ChartDef {
  const by =
    database.properties.find((prop) => prop.type === 'select') ??
    database.properties.find((prop) => prop.type === 'multiSelect' || prop.type === 'checkbox') ??
    database.properties.find((prop) => prop.type === 'date');
  return { kind: 'bar', x: by?.id ?? null, y: 'count' };
}

function defaultWidgets(database: DatabaseDef, newId: () => string): Widget[] {
  const select = choiceProp(database);
  const number = database.properties.find((prop) => prop.type === 'number');
  const date = database.properties.find((prop) => prop.type === 'date');
  return [
    { id: newId(), kind: 'count', prop: null },
    ...(number ? [{ id: newId(), kind: 'sum' as const, prop: number.id }] : []),
    ...(select ? [{ id: newId(), kind: 'donut' as const, prop: select.id }] : []),
    ...(select ? [{ id: newId(), kind: 'bar' as const, prop: select.id, wide: true }] : []),
    { id: newId(), kind: 'line', prop: date?.id ?? null, wide: true },
  ];
}

// what a number tile shows for the rows, null when there is nothing to work it out from
// a formula is worked out for each row, so a tile can add up what a formula gives as well as a number
export function widgetNumber(widget: Widget, rows: PageMeta[], database?: DatabaseDef): number | null {
  if (widget.kind === 'count') return rows.length;
  const values = rows
    .map((row) => (widget.prop ? valueOf(row, widget.prop, database) : null))
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (values.length === 0) return widget.kind === 'sum' ? 0 : null;
  switch (widget.kind) {
    case 'sum':
      return values.reduce((sum, value) => sum + value, 0);
    case 'average':
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
    default:
      return null;
  }
}

// what can be worked out at the foot of a table's column or the head of a group: how many rows, how many
// have a value or don't and what part of all of them that is, for numbers and formulas that give them
// their sum, average, median, smallest and largest, and how far apart those two are, and for a status how
// many rows are complete and what share of them, shown as a bar
export const NUMBER_TOTALS: readonly Total[] = ['sum', 'average', 'median', 'min', 'max', 'range'];
export const PERCENT_TOTALS: readonly Total[] = ['percentFilled', 'percentEmpty'];
export const STATUS_TOTALS: readonly Total[] = ['complete', 'percentComplete'];

// what a date can work out besides counting: its earliest and latest day and how many days lie between them
export const DATE_TOTALS: readonly Total[] = ['min', 'max', 'range'];

// a date, or the time a row was made or last edited, which is worked out by its day like a date
export const isDayType = (type: PropType | 'title' | null): boolean =>
  type === 'date' || (type !== null && type !== 'title' && isRowTime(type));

// what a property, or the name column, can work out: counts for any, the rest for numbers and dates, and
// how much is complete for a status
export function totalsFor(type: PropType | 'title'): Total[] {
  return TOTALS.filter((total) =>
    STATUS_TOTALS.includes(total)
      ? type === 'status'
      : !NUMBER_TOTALS.includes(total) ||
        type === 'number' ||
        type === 'formula' ||
        (isDayType(type) && DATE_TOTALS.includes(total)),
  );
}

// the day a date starts on as days since 1970, so dates can be compared and counted apart. a time or an end
// after the day is left out
export function dayNumber(value: PropValue): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const day = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000;
  return Number.isFinite(day) ? day : null;
}

// the date of a day worked out by dayNumber, as a date value is written
export function dayKey(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

// the day on this computer's calendar a row was made or last edited, null for anything that is not a time
function timeDayKey(value: PropValue): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : dateKey(time);
}

// an unticked box counts as empty, as it is in a filter
const filledValue = (value: PropValue): boolean =>
  value !== null &&
  value !== undefined &&
  value !== '' &&
  value !== false &&
  !(Array.isArray(value) && value.length === 0);

export function aggregate(
  total: Total,
  rows: PageMeta[],
  propId: string,
  database: DatabaseDef,
): number | null {
  if (total === 'count') return rows.length;
  const values = rows.map((row) => valueOf(row, propId, database));
  const filled = values.filter(filledValue).length;
  if (total === 'filled') return filled;
  if (total === 'empty') return rows.length - filled;
  // no rows have no part to show, rather than a part of nothing
  if (total === 'percentFilled') return rows.length ? (filled / rows.length) * 100 : null;
  if (total === 'percentEmpty') return rows.length ? ((rows.length - filled) / rows.length) * 100 : null;
  // how many rows are in a status's complete stage, and what share of them from 0 to 1, drawn as a bar
  if (total === 'complete' || total === 'percentComplete') {
    const prop = database.properties.find((candidate) => candidate.id === propId);
    const complete = values.filter((value) => statusGroupOf(prop, value) === 'done').length;
    if (total === 'complete') return complete;
    return rows.length ? complete / rows.length : null;
  }
  // the earliest and latest day of a date as a dayNumber, its range in days. a row's time goes by the day it
  // falls on here, as its filters do
  const dayType = database.properties.find((prop) => prop.id === propId)?.type ?? null;
  if (DATE_TOTALS.includes(total) && isDayType(dayType)) {
    const days = values
      .map((value) => (dayType === 'date' ? value : timeDayKey(value)))
      .map(dayNumber)
      .filter((day): day is number => day !== null);
    if (days.length === 0) return null;
    const first = Math.min(...days);
    const last = Math.max(...days);
    return total === 'min' ? first : total === 'max' ? last : last - first;
  }
  if (total === 'median' || total === 'range') {
    const numbers = values
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      .sort((a, b) => a - b);
    if (numbers.length === 0) return null;
    if (total === 'range') return numbers[numbers.length - 1]! - numbers[0]!;
    const middle = Math.floor(numbers.length / 2);
    return numbers.length % 2 ? numbers[middle]! : (numbers[middle - 1]! + numbers[middle]!) / 2;
  }
  return widgetNumber({ id: '', kind: total, prop: propId }, rows, database);
}

export const columnTotal = aggregate;

// a worked out number as the foot of a column or the head of a group shows it, a part of the rows with %,
// sums and the like in the column's own currency or percent and counts as plain numbers
export function formatAggregate(total: Total, value: number | null, prop?: PropDef, locale?: string): string {
  if (value === null) return '—';
  if (PERCENT_TOTALS.includes(total)) return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
  // the share of a status that is complete is worked out from 0 to 1
  if (total === 'percentComplete')
    return `${(value * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
  return formatTotal(value, NUMBER_TOTALS.includes(total) ? prop : undefined, locale);
}

// what the head of each group of a view works out and over which property. a count of the rows when the view
// sets nothing, or what it sets no longer fits because the property was deleted or changed to a type it can't
// be worked out from
export function groupCalcOf(
  view: ViewDef,
  database: DatabaseDef,
): { total: Total | 'none'; prop: string | null } {
  const calc = view.groupCalc;
  if (!calc || calc.total === 'count' || calc.total === 'none')
    return { total: calc?.total ?? 'count', prop: null };
  const prop =
    calc.prop === TITLE_PROP
      ? TITLE_PROP
      : database.properties.find((candidate) => candidate.id === calc.prop);
  if (!prop || !totalsFor(prop === TITLE_PROP ? 'title' : prop.type).includes(calc.total))
    return { total: 'count', prop: null };
  return { total: calc.total, prop: calc.prop! };
}

// what the head of a group shows for its rows, null when the view shows nothing there
export function groupSummary(
  rows: PageMeta[],
  view: ViewDef,
  database: DatabaseDef,
): { total: Total; prop: string | null; value: number | null } | null {
  const { total, prop } = groupCalcOf(view, database);
  if (total === 'none') return null;
  return { total, prop, value: aggregate(total, rows, prop ?? TITLE_PROP, database) };
}

// rows counted by month of a date, the created date when none is given, for the last twelve months
export function rowsByMonth(
  rows: PageMeta[],
  prop: string | null,
  today = new Date(),
  database?: DatabaseDef,
): Array<{ month: string; count: number }> {
  const timed = isRowTime(database?.properties.find((candidate) => candidate.id === prop)?.type);
  const months: Array<{ month: string; count: number }> = [];
  for (let back = 11; back >= 0; back--) {
    const at = new Date(today.getFullYear(), today.getMonth() - back, 1);
    months.push({ month: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`, count: 0 });
  }
  for (const row of rows) {
    const value = !prop ? row.createdAt : timed ? valueOf(row, prop, database) : row.properties[prop];
    const key =
      typeof value === 'string' && /^\d{4}-\d{2}/.test(value)
        ? value.slice(0, 7)
        : typeof value === 'number' && (!prop || timed)
          ? dateKey(new Date(value)).slice(0, 7)
          : null;
    const month = months.find((item) => item.month === key);
    if (month) month.count++;
  }
  return months;
}

export function defaultDatabase(newId: () => string): DatabaseDef {
  const status: PropDef = {
    id: newId(),
    name: 'Status',
    type: 'status',
    options: statusOptions(newId, ['To do', 'Doing', 'Done']),
  };
  const date: PropDef = { id: newId(), name: 'Date', type: 'date', options: [] };
  const database: DatabaseDef = { properties: [status, date], views: [] };
  database.views = [
    newView('table', database, newId),
    newView('board', database, newId),
    newView('calendar', database, newId),
  ];
  return database;
}

export function rowsOf(state: WorkspaceState, databaseId: PageId): PageMeta[] {
  const children = childrenOf(state.pages, databaseId);
  const database = state.pages[databaseId]?.database;
  return database?.views?.some((view) => view.source)
    ? children.filter((page) => !isSourceOf(database, page.id))
    : children;
}

export function findDatabaseOf(state: WorkspaceState, page: PageMeta): PageMeta | null {
  const parent = page.parentId ? state.pages[page.parentId] : undefined;
  return parent?.kind === 'database' && parent.database && !isSourceOf(parent.database, page.id)
    ? parent
    : null;
}

export function valueOf(page: PageMeta, propId: string, database?: DatabaseDef): PropValue {
  if (propId === TITLE_PROP) return displayTitle(page);
  if (propId === CREATED_PROP) return page.createdAt;
  if (propId === UPDATED_PROP) return page.updatedAt;
  const prop = database?.properties.find((candidate) => candidate.id === propId);
  if (prop?.type === 'formula') return formulaResult(page, prop, database!).value;
  // kept for every page, so they always have a value and change by themselves, unless the row came with one
  if (prop && isRowTime(prop.type))
    return (
      lockedTime(page.properties[propId]) ?? (prop.type === 'createdTime' ? page.createdAt : page.updatedAt)
    );
  if (prop?.type === 'rollup') return rollupResult(page, prop, database!).value;
  // a button does something when clicked, it holds no value
  if (prop?.type === 'button') return null;
  return page.properties[propId] ?? null;
}

// the pages titles in a relation stand for, and the database each is a row of. the app gives this the
// workspace it has open, core has no workspace of its own
export type RelatedLookup = (
  titles: string[],
  database: string | undefined,
) => Array<{
  page: PageMeta;
  database: DatabaseDef | null;
}>;
let relatedLookup: RelatedLookup | null = null;
export function setRelatedLookup(lookup: RelatedLookup | null): void {
  relatedLookup = lookup;
}

// the pages a relation's names stand for, one for each name as its cell shows it: among a database's rows when
// it links to one, a name written by hand as a file name or a path still finding its page. rollups look up
// every row's links on each sort and filter, so the names are indexed once for each state
const titleIndexes = new WeakMap<WorkspaceState['pages'], Map<string, Map<string, PageMeta>>>();
export function relatedPages(
  state: WorkspaceState,
  titles: string[],
  databaseId: string | undefined,
): ReturnType<RelatedLookup> {
  let indexes = titleIndexes.get(state.pages);
  if (!indexes) {
    indexes = new Map();
    titleIndexes.set(state.pages, indexes);
  }
  const scope = databaseId ?? '';
  let index = indexes.get(scope);
  if (!index) {
    index = new Map();
    const candidates = databaseId
      ? rowsOf(state, databaseId)
      : Object.values(state.pages).filter((page) => page.trashedAt === null);
    for (const page of candidates) {
      const key = displayTitle(page).toLowerCase();
      if (!index.has(key)) index.set(key, page);
    }
    indexes.set(scope, index);
  }
  const found: ReturnType<RelatedLookup> = [];
  const seen = new Set<string>();
  for (const title of titles) {
    const key = title.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let page = index.get(key);
    if (!page) {
      const linked = state.pages[resolveLinkTarget(state, title) ?? ''];
      if (linked && linked.trashedAt === null && (!databaseId || linked.parentId === databaseId))
        page = linked;
    }
    if (!page) continue;
    const parent = page.parentId ? state.pages[page.parentId] : undefined;
    found.push({ page, database: parent?.kind === 'database' ? (parent.database ?? null) : null });
  }
  return found;
}

// what a rollup calculation gives: the values as a list, a number, a share out of 100, a day, or days between
export type RollupShape = 'list' | 'number' | 'percent' | 'date' | 'days';
export function rollupShape(calc: RollupCalc): RollupShape {
  if (calc === 'showOriginal' || calc === 'showUnique') return 'list';
  if (calc.startsWith('percent')) return 'percent';
  if (calc === 'earliest' || calc === 'latest') return 'date';
  if (calc === 'dateRange') return 'days';
  return 'number';
}

// whether a property gives numbers to add up, average or show as a bar: a number, a formula, or a rollup that
// counts or works out a number
export function numericProp(prop: PropDef): boolean {
  if (prop.type === 'number' || prop.type === 'formula') return true;
  if (prop.type !== 'rollup' || !prop.rollup) return false;
  const shape = rollupShape(prop.rollup.calc);
  return shape !== 'list' && shape !== 'date';
}

const COUNT_CALCS: readonly RollupCalc[] = [
  'countAll',
  'countValues',
  'countUnique',
  'countEmpty',
  'countNotEmpty',
  'percentEmpty',
  'percentNotEmpty',
];
const NUMBER_CALCS: readonly RollupCalc[] = ['sum', 'average', 'median', 'min', 'max', 'range'];
const DATE_CALCS: readonly RollupCalc[] = ['earliest', 'latest', 'dateRange'];

// the calculations that make sense for a property of the linked pages: a checkbox is counted ticked or not,
// numbers are added up and dates spanned. a formula or a rollup may give either, so it is offered both
export function rollupCalcsFor(type: PropType | 'title' | null): RollupCalc[] {
  if (type === 'checkbox')
    return ['showOriginal', 'countAll', 'checked', 'unchecked', 'percentChecked', 'percentUnchecked'];
  return [
    'showOriginal',
    'showUnique',
    ...COUNT_CALCS,
    ...(type === 'number' || type === 'formula' || type === 'rollup' ? NUMBER_CALCS : []),
    ...(isDayType(type) || type === 'formula' || type === 'rollup' ? DATE_CALCS : []),
  ];
}

const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 10_000) / 100 : 0);
const itemText = (value: string | number | boolean) =>
  typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);

// one value from each linked page, a list where a page has several, such as the options of a multi-select.
// counts of all, empty and not empty go by page, values and unique values by each value in the lists
export function rollupCalc(items: PropValue[], calc: RollupCalc): PropValue {
  const values = items.flatMap((item) => (Array.isArray(item) ? item : [item]));
  const filled = values.filter((value): value is string | number | true => !isEmpty(value));
  const numbers = items.filter((item): item is number => typeof item === 'number' && Number.isFinite(item));
  const days = filled
    .filter((value): value is string => typeof value === 'string' && DAY.test(value))
    .sort((a, b) => a.localeCompare(b));
  const empty = items.filter(isEmpty).length;
  const checked = items.filter((item) => item === true).length;
  switch (calc) {
    case 'showOriginal': {
      // a checkbox shows each page's, ticked or not
      const shown = values.filter((value) => typeof value === 'boolean' || !isEmpty(value));
      return shown.length ? shown.map((value) => itemText(value as string | number | boolean)) : null;
    }
    case 'showUnique': {
      const unique = [...new Set(filled.map(itemText))];
      return unique.length ? unique : null;
    }
    case 'countAll':
      return items.length;
    case 'countValues':
      return filled.length;
    case 'countUnique':
      return new Set(filled.map(itemText)).size;
    case 'countEmpty':
      return empty;
    case 'countNotEmpty':
      return items.length - empty;
    case 'percentEmpty':
      return share(empty, items.length);
    case 'percentNotEmpty':
      return share(items.length - empty, items.length);
    case 'checked':
      return checked;
    case 'unchecked':
      return items.length - checked;
    case 'percentChecked':
      return share(checked, items.length);
    case 'percentUnchecked':
      return share(items.length - checked, items.length);
    case 'sum':
      return numbers.reduce((total, value) => total + value, 0);
    case 'average':
      return numbers.length ? numbers.reduce((total, value) => total + value, 0) / numbers.length : null;
    case 'median': {
      if (!numbers.length) return null;
      const sorted = [...numbers].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
    }
    case 'min':
      return numbers.length ? Math.min(...numbers) : null;
    case 'max':
      return numbers.length ? Math.max(...numbers) : null;
    case 'range':
      return numbers.length ? Math.max(...numbers) - Math.min(...numbers) : null;
    case 'earliest':
      return days[0] ?? null;
    case 'latest':
      return days[days.length - 1] ?? null;
    case 'dateRange':
      return days.length ? dayNumber(days[days.length - 1]!)! - dayNumber(days[0]!)! : null;
  }
}

// the names rollup() takes in a formula: every calculation of a rollup property, any case, and the older
// count, filled, complete, percentComplete and list
const ROLLUP_NAMES = new Map<string, RollupCalc>([
  ...ROLLUP_CALCS.map((calc) => [calc.toLowerCase(), calc] as const),
  ['count', 'countAll'],
  ['filled', 'countNotEmpty'],
  // a status in its complete stage counts as ticked, see formulaResult
  ['complete', 'checked'],
  ['percentcomplete', 'percentChecked'],
]);

// what rollup() in a formula gives for the values of the rows a relation points at
export function rollupOf(values: PropValue[], how: string): PropValue {
  const kind = how.trim().toLowerCase();
  if (kind === 'list') {
    const shown = rollupCalc(values, 'showOriginal');
    return Array.isArray(shown) ? shown.join(', ') : '';
  }
  const calc = ROLLUP_NAMES.get(kind);
  if (!calc)
    throw new Error(
      `rollup() can work out ${[...ROLLUP_CALCS, 'complete', 'percentComplete', 'list'].join(', ')}, not ${how}`,
    );
  return rollupCalc(values, calc);
}

// the value a rollup takes from one linked page: its name, or a property of it. a list where it holds several,
// names rather than ids for options, and a formula or rollup of it worked out one step deeper
function rolledValue(page: PageMeta, propId: string, database: DatabaseDef | null, depth: number): PropValue {
  if (propId === TITLE_PROP) return displayTitle(page);
  const target = database?.properties.find((candidate) => candidate.id === propId);
  if (!target || !database) return null;
  const value = page.properties[target.id] ?? null;
  switch (target.type) {
    case 'formula': {
      const result = formulaResult(page, target, database, depth + 1);
      if (result.error) throw new Error(result.error);
      return result.value;
    }
    case 'rollup': {
      const result = rollupResult(page, target, database, depth + 1);
      if (result.error) throw new Error(result.error);
      return result.value;
    }
    case 'checkbox':
      return value === true;
    case 'number':
      return typeof value === 'number' ? value : null;
    // kept for the row rather than in its file, rolled up as the day it falls on, the way a date is
    case 'createdTime':
    case 'editedTime':
      return timeDayKey(valueOf(page, target.id, database));
    // a unique id without a prefix is a plain number, so it can be added up
    case 'uniqueId':
      if (!target.prefix && typeof value === 'number') return value;
      return formatValue(target, value) || null;
    case 'multiSelect':
      return (Array.isArray(value) ? value : [])
        .map((id) => target.options.find((option) => option.id === id)?.name ?? '')
        .filter(Boolean);
    case 'relation':
      return (Array.isArray(value) ? value : value ? [value] : []).map(String);
    case 'files':
      return (Array.isArray(value) ? value : value ? [String(value)] : []).map(fileName);
    default: {
      const text = formatValue(target, valueOf(page, target.id, database));
      return text === '' ? null : text;
    }
  }
}

// the pages a relation property of a row links to, each with the database it is a row of
function linkedPages(page: PageMeta, relation: PropDef): ReturnType<RelatedLookup> {
  const raw = page.properties[relation.id];
  const titles = (Array.isArray(raw) ? raw : raw ? [String(raw)] : []).map(String);
  return relatedLookup && titles.length ? relatedLookup(titles, relation.relation) : [];
}

// the relation a rollup property rolls up, when it is still one of the database's relations
export function rollupRelation(prop: PropDef, database: DatabaseDef): PropDef | null {
  const id = prop.rollup?.relation;
  return (
    database.properties.find((candidate) => candidate.id === id && candidate.type === 'relation') ?? null
  );
}

const ROLLUP_LOOP = 'Rollups and formulas refer to each other in a loop';
const FORMULA_LOOP = 'Formulas refer to each other in a loop';

// a rollup property's value for one row, worked out from the pages its relation links to. nothing until it
// has a relation, and a message instead when rollups and formulas go round in a loop
export function rollupResult(
  page: PageMeta,
  prop: PropDef,
  database: DatabaseDef,
  depth = 0,
): { value: PropValue; error: string | null } {
  if (depth > 8) return { value: null, error: ROLLUP_LOOP };
  const relation = rollupRelation(prop, database);
  if (!prop.rollup || !relation) return { value: null, error: null };
  const { property, calc } = prop.rollup;
  try {
    const items = linkedPages(page, relation).map(({ page: other, database: otherDatabase }) =>
      rolledValue(other, property, otherDatabase, depth),
    );
    return { value: rollupCalc(items, calc), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

// another row of the same database with this row's name, any case, for a database that wants each name once
export function duplicateRow(state: WorkspaceState, rowId: PageId): PageMeta | null {
  const row = state.pages[rowId];
  const parent = row?.parentId ? state.pages[row.parentId] : undefined;
  if (!row || row.trashedAt !== null || parent?.kind !== 'database' || !parent.database?.uniqueNames)
    return null;
  const name = row.title.trim().toLowerCase();
  if (!name) return null;
  return (
    rowsOf(state, parent.id).find(
      (other) => other.id !== row.id && other.trashedAt === null && other.title.trim().toLowerCase() === name,
    ) ?? null
  );
}

// a formula's value for one row, other properties are found by name with prop("Name")
export function formulaResult(
  page: PageMeta,
  prop: PropDef,
  database: DatabaseDef,
  depth = 0,
): FormulaAnswer & { error: string | null } {
  if (depth > 8) return { value: null, error: FORMULA_LOOP };
  const rollup = (relationName: string, targetName: string, how: string): PropValue => {
    const relation = database.properties.find(
      (candidate) =>
        candidate.type === 'relation' && candidate.name.toLowerCase() === relationName.trim().toLowerCase(),
    );
    if (!relation) throw new Error(`There is no relation called ${relationName}`);
    const wanted = targetName.trim().toLowerCase();
    // counting what is done of a status asks whether each row is in its complete stage, whatever it is called
    const stages = ['checked', 'percentchecked', 'complete', 'percentcomplete'].includes(
      how.trim().toLowerCase(),
    );
    const values = linkedPages(page, relation).map(({ page: other, database: otherDatabase }) => {
      if (!wanted || ['title', 'name'].includes(wanted)) return displayTitle(other);
      const target = otherDatabase?.properties.find((candidate) => candidate.name.toLowerCase() === wanted);
      if (!target) return null;
      if (target.type === 'status' && stages)
        return statusGroupOf(target, other.properties[target.id]) === 'done';
      return rolledValue(other, target.id, otherDatabase, depth);
    });
    return rollupOf(values, how);
  };
  return computeFormula(
    prop.formula ?? '',
    (name) => formulaProp(page, database, name, depth),
    new Date(),
    rollup,
    page.id,
  );
}

// what prop("Name") gives in a formula for a page, a row of the database it is given with when it is one
function formulaProp(
  page: PageMeta,
  database: DatabaseDef | null,
  name: string,
  depth: number,
): FormulaInput {
  const wanted = name.trim().toLowerCase();
  const other = database?.properties.find((candidate) => candidate.name.toLowerCase() === wanted);
  if (!other || !database) {
    if (['title', 'name'].includes(wanted)) return displayTitle(page);
    if (wanted === 'created') return page.createdAt;
    if (wanted === 'updated' || wanted === 'edited') return page.updatedAt;
    return null;
  }
  // a loop stops the whole formula at once, or a rollup in it would work out every linked row's rows again
  // at each step round the loop
  if (other.type === 'formula') {
    const result = formulaResult(page, other, database, depth + 1);
    if (result.error === FORMULA_LOOP || result.error === ROLLUP_LOOP) throw new Error(result.error);
    return result.runs ? new FormulaText(result.runs) : result.value;
  }
  if (other.type === 'rollup') {
    const result = rollupResult(page, other, database, depth + 1);
    if (result.error) throw new Error(result.error);
    return result.value;
  }
  // a created or edited time reads as yyyy-mm-dd hh:mm below, which the date functions take
  const value = valueOf(page, other.id, database);
  if (other.type === 'checkbox') return value === true;
  // a property holding several things is a list, as in notion, so prop("Tags").length() counts them
  if (other.type === 'multiSelect')
    return (Array.isArray(value) ? value : [])
      .map((id) => other.options.find((option) => option.id === id)?.name ?? '')
      .filter(Boolean);
  // the names of the pages, each with its page behind it, so prop("Tasks").map(current.prop("Price")) reads
  // a property of every one
  if (other.type === 'relation')
    return (Array.isArray(value) ? value : value ? [value] : []).map(String).map((title) => {
      const linked = () => relatedLookup?.([title], other.relation)[0];
      return new FormulaText([{ text: title }], {
        id: () => linked()?.page.id ?? null,
        prop: (of) => {
          const found = linked();
          return found ? formulaProp(found.page, found.database, of, depth + 1) : null;
        },
      });
    });
  if (other.type === 'number' || typeof value === 'boolean') return value as FormulaValue;
  // a unique id without a prefix is a plain number, so it can be counted with
  if (other.type === 'uniqueId' && !other.prefix && typeof value === 'number') return value;
  const text = formatValue(other, value);
  return text === '' ? null : text;
}

const STYLES_WORDS = /\b(?:style|link)\s*\(/i;

// a formula's words with the styles and links its style() and link() give them, nothing when it has none. the
// formula it reads from another property may be the one that has them
export function formulaRuns(
  page: PageMeta,
  prop: PropDef,
  database: DatabaseDef,
): readonly FormulaRun[] | null {
  if (prop.type !== 'formula' || !database.properties.some((item) => STYLES_WORDS.test(item.formula ?? '')))
    return null;
  return formulaResult(page, prop, database).runs ?? null;
}

export function propType(database: DatabaseDef, propId: string): PropType | 'title' | null {
  if (propId === TITLE_PROP) return 'title';
  if (propId === CREATED_PROP || propId === UPDATED_PROP) return 'number';
  const prop = database.properties.find((candidate) => candidate.id === propId);
  // a rollup is filtered as what it works out, a number, a day or a list of words
  if (prop?.type === 'rollup' && prop.rollup) {
    const shape = rollupShape(prop.rollup.calc);
    return shape === 'date' ? 'date' : shape === 'list' ? 'text' : 'number';
  }
  return prop?.type ?? null;
}

// the name a file in a files property shows, the last part of its path in the vault
export function fileName(path: string): string {
  return path.split('/').pop() || path;
}

const CURRENCIES: Partial<Record<NumberFormat, string>> = {
  dollar: 'USD',
  real: 'BRL',
  euro: 'EUR',
  pound: 'GBP',
  yen: 'JPY',
};

// a number as its property shows it. percent reads 0.5 as 50%, as notion and spreadsheets do. the locale
// decides the separators and where a currency's sign goes, the runtime's own when not given
export function formatNumber(
  value: number,
  prop?: Pick<PropDef, 'format' | 'decimals'>,
  locale?: string,
): string {
  const format = prop?.format ?? 'number';
  const decimals = prop?.decimals;
  if (!Number.isFinite(value)) return String(value);
  if (format === 'number')
    return decimals === undefined ? String(Math.round(value * 1e6) / 1e6) : value.toFixed(decimals);
  const currency = CURRENCIES[format];
  const options: Intl.NumberFormatOptions = currency
    ? { style: 'currency', currency }
    : format === 'percent'
      ? { style: 'percent', maximumFractionDigits: 2 }
      : { maximumFractionDigits: 6 };
  if (decimals !== undefined) {
    options.minimumFractionDigits = decimals;
    options.maximumFractionDigits = decimals;
  }
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

// a sum, average, smallest or largest of a column, read the way the column's own numbers are
export function formatTotal(value: number, prop: PropDef | undefined, locale?: string): string {
  if (prop && (prop.format || prop.decimals !== undefined)) return formatNumber(value, prop, locale);
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  } catch {
    return String(value);
  }
}

// what a full bar or ring stands for when the property doesn't say, 1 for a percent as that is 100%
export function progressMax(prop: Pick<PropDef, 'format' | 'max'>): number {
  return prop.max ?? (prop.format === 'percent' ? 1 : 100);
}

// the files of a files property in their order, a single path written by hand counts as a list of one
export function fileList(value: PropValue | undefined): string[] {
  return (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).filter(Boolean);
}

// the files a row holds in its files properties, so they count as used and links to them follow a move
export function fileIdsInProperties(
  properties: Record<string, PropValue> | undefined,
  database: DatabaseDef | null | undefined,
): string[] {
  if (!properties || !database) return [];
  return database.properties.flatMap((prop) => (prop.type === 'files' ? fileList(properties[prop.id]) : []));
}

// a row with the files of its files properties where they are now, for writing it after a folder moved
export function withFilesAt(
  page: PageMeta,
  database: DatabaseDef | null,
  at: (path: string) => string,
): PageMeta {
  if (!database) return page;
  let properties = page.properties;
  for (const prop of database.properties) {
    const value = page.properties[prop.id];
    if (prop.type !== 'files' || !Array.isArray(value)) continue;
    const moved = value.map(at);
    if (moved.some((path, index) => path !== value[index])) properties = { ...properties, [prop.id]: moved };
  }
  return properties === page.properties ? page : { ...page, properties };
}

// plain text for searching, sorting and exporting, with numbers as their property formats them
export function formatValue(prop: PropDef | undefined, value: PropValue, locale?: string): string {
  if (value === null || value === undefined) return '';
  if (!prop) return Array.isArray(value) ? value.join(', ') : String(value);
  switch (prop.type) {
    case 'number':
      return typeof value === 'number' && (prop.format || prop.decimals !== undefined)
        ? formatNumber(value, prop, locale)
        : String(value);
    case 'select':
    case 'status':
      return prop.options.find((option) => option.id === value)?.name ?? '';
    case 'multiSelect':
      return (Array.isArray(value) ? value : [])
        .map((id) => prop.options.find((option) => option.id === id)?.name)
        .filter(Boolean)
        .join(', ');
    case 'uniqueId': {
      const number = parseUniqueId(value);
      return number === null ? '' : formatUniqueId(prop, number);
    }
    case 'createdTime':
    case 'editedTime':
      return typeof value === 'number' ? timeText(value) : String(value);
    case 'checkbox':
      return value === true ? 'Yes' : 'No';
    case 'relation':
      return (Array.isArray(value) ? value : [value]).join(', ');
    case 'files':
      return (Array.isArray(value) ? value : [String(value)]).map(fileName).join(', ');
    case 'place':
      // the address alone, the point it may carry is for the map
      return placeText(value);
    case 'rollup': {
      if (Array.isArray(value)) return value.join(', ');
      if (typeof value !== 'number') return String(value);
      const number = Math.round(value * 1e6) / 1e6;
      const shape = prop.rollup ? rollupShape(prop.rollup.calc) : 'number';
      if (shape === 'percent') return `${number}%`;
      if (shape === 'days') return number === 1 ? '1 day' : `${number} days`;
      return String(number);
    }
    case 'formula':
      return typeof value === 'number'
        ? formatNumber(value, prop, locale)
        : typeof value === 'boolean'
          ? value
            ? 'Yes'
            : 'No'
          : String(value);
    default:
      return String(value);
  }
}

// a time as local yyyy-mm-dd hh:mm, the same in every language, so it sorts, searches and reads in formulas
export function isDayAlone(time: Date): boolean {
  return time.getHours() + time.getMinutes() + time.getSeconds() + time.getMilliseconds() === 0;
}
export function timeText(time: number): string {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return '';
  if (isDayAlone(date)) return dateKey(date);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${dateKey(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function isEmpty(value: PropValue): boolean {
  return value === null || value === '' || value === false || (Array.isArray(value) && value.length === 0);
}

function compareValues(a: PropValue, b: PropValue, prop: PropDef | undefined): number {
  if (isEmpty(a) && isEmpty(b)) return 0;
  // empty values sort last whichever way the column is sorted
  if (isEmpty(a)) return 1;
  if (isEmpty(b)) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(b) - Number(a);
  if (prop?.type === 'date') return dateSortKey(a).localeCompare(dateSortKey(b));
  // options sort in their order, a status's stage by stage
  if (prop?.type === 'select' || prop?.type === 'status') {
    const options = orderedOptions(prop);
    return options.findIndex((option) => option.id === a) - options.findIndex((option) => option.id === b);
  }
  return formatValue(prop, a).localeCompare(formatValue(prop, b), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

// whether a condition is still missing what it compares with. is and is not have a meaning without it, that a
// row has no value or has one, so those are only waiting while a list of options has none picked
export function waitsForValue({ op, value }: FilterRule): boolean {
  if (!filterNeedsValue(op)) return false;
  if (op === 'relative') return !parseRelativeDays(value);
  if (op === 'between') return !Array.isArray(value) || value.length < 2 || value.includes('');
  if (Array.isArray(value)) return value.length === 0;
  return op !== 'is' && op !== 'isNot' && (value === null || value === '');
}

export function matchesFilter(page: PageMeta, rule: FilterRule, database: DatabaseDef): boolean {
  if (Array.isArray(rule.value) && (rule.op === 'is' || rule.op === 'isNot')) {
    const any = rule.value.some((value) => matchesFilter(page, { ...rule, op: 'is', value }, database));
    return any === (rule.op === 'is');
  }
  const prop = database.properties.find((candidate) => candidate.id === rule.prop);
  const value = valueOf(page, rule.prop, database);
  const text = formatValue(prop, value).toLowerCase();
  const wanted = rule.value;
  if (DAY_OPS.has(rule.op)) return matchesDays(rule, prop, value);
  const day = timeDay(rule, prop, value);
  // a created or edited time is filtered by the day it falls on, the way a date is
  if (day !== null && typeof wanted === 'string' && DAY.test(wanted)) {
    const asked = wanted.slice(0, 10);
    switch (rule.op) {
      case 'is':
        return day === asked;
      case 'isNot':
        return day !== asked;
      case 'gt':
        return day > asked;
      case 'lt':
        return day < asked;
    }
  }
  switch (rule.op) {
    case 'empty':
      return isEmpty(value);
    case 'notEmpty':
      return !isEmpty(value);
    case 'checked':
      return value === true;
    case 'unchecked':
      return value !== true;
    case 'contains':
      return text.includes(String(wanted ?? '').toLowerCase());
    case 'notContains':
      return !text.includes(String(wanted ?? '').toLowerCase());
    case 'gt':
    case 'lt': {
      if (isEmpty(value) || wanted === null || wanted === '') return false;
      // a date is before or after a day by the day it starts on, whatever time it has
      if (prop?.type === 'date') {
        const start = dateStart(value);
        const day = dateStart(String(wanted)) ?? String(wanted);
        return start !== null && (rule.op === 'gt' ? start > day : start < day);
      }
      const order =
        typeof value === 'number'
          ? value - wantedNumber(prop, wanted)
          : String(value).localeCompare(String(wanted));
      return rule.op === 'gt' ? order > 0 : order < 0;
    }
    case 'is':
    case 'isNot': {
      let same: boolean;
      const stage = prop?.type === 'status' ? statusGroupFromValue(wanted) : null;
      // a status can be filtered by a whole stage, such as every option that is complete
      if (stage) same = statusGroupOf(prop, value) === stage;
      else if (wanted === null || wanted === '') same = isEmpty(value);
      else if (Array.isArray(value)) same = value.includes(String(wanted));
      else if (typeof value === 'number') same = value === wantedNumber(prop, wanted);
      // a date is on a day when it starts on it, ends on it or runs across it
      else if (prop?.type === 'date' && parseDateValue(value)) {
        const day = dateStart(String(wanted)) ?? String(wanted);
        same = dateStart(value)! <= day && day <= dateEnd(value)!;
      } else if (
        prop?.type === 'select' ||
        prop?.type === 'status' ||
        rule.prop === TITLE_PROP ||
        prop?.type === 'date'
      )
        same = String(value ?? '').toLowerCase() === String(wanted).toLowerCase();
      else same = text === String(wanted).toLowerCase();
      return rule.op === 'is' ? same : !same;
    }
    default:
      return true;
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}/;

// the day a row's created or edited time falls on, for its own properties and the created and updated ones
// every row has, null for any other property
function timeDay(rule: FilterRule, prop: PropDef | undefined, value: PropValue): string | null {
  const timed = rule.prop === CREATED_PROP || rule.prop === UPDATED_PROP || isRowTime(prop?.type);
  return timed ? timeDayKey(value) : null;
}

const DAY_OPS: ReadonlySet<FilterOp> = new Set<FilterOp>(['gte', 'lte', 'between', 'relative']);

// the conditions only days have. a date that runs over several days is in a stretch when any of them is, and
// a condition still missing a day lets nothing through, the way before and after do
function matchesDays(rule: FilterRule, prop: PropDef | undefined, value: PropValue): boolean {
  const start = timeDay(rule, prop, value) ?? dateStart(value);
  if (!start) return false;
  const end = dateEnd(value) ?? start;
  if (rule.op === 'relative') {
    const relative = parseRelativeDays(rule.value);
    if (!relative) return false;
    const [from, to] = relativeRange(relative);
    return start <= to && end >= from;
  }
  const [first, second] = (Array.isArray(rule.value) ? rule.value : [rule.value]).map((day) =>
    dateStart(day),
  );
  if (!first) return false;
  if (rule.op === 'gte') return start >= first;
  if (rule.op === 'lte') return start <= first;
  if (!second) return false;
  // the two days work whichever way round they were picked
  const [from, to] = first <= second ? [first, second] : [second, first];
  return start <= to && end >= from;
}

// the number a filter asks for, read from TASK-12 as well as 12 for a unique id
function wantedNumber(prop: PropDef | undefined, wanted: PropValue): number {
  return prop?.type === 'uniqueId' ? (parseUniqueId(wanted) ?? NaN) : Number(wanted);
}

export function sortRows(rows: PageMeta[], sorts: SortRule[], database: DatabaseDef): PageMeta[] {
  if (sorts.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const sort of sorts) {
      const prop = database.properties.find((candidate) => candidate.id === sort.prop);
      const va = valueOf(a, sort.prop, database);
      const vb = valueOf(b, sort.prop, database);
      let order = compareValues(va, vb, prop);
      if (sort.dir === 'desc' && !isEmpty(va) && !isEmpty(vb)) order = -order;
      if (order !== 0) return order;
    }
    return a.order - b.order;
  });
}

// whether a view's filter has any say now, not while it is off or still waiting for what it compares with
export function filterApplies(node: FilterNode): boolean {
  if (node.off) return false;
  return isFilterGroup(node) ? node.rules.some(filterApplies) : !waitsForValue(node);
}

// whether a row meets filters taken together, those without a say left out. with none left it does
export function meetsFilters(
  row: PageMeta,
  filters: FilterNode[],
  match: 'all' | 'any',
  database: DatabaseDef,
): boolean {
  const used = filters.filter(filterApplies);
  const meets = (node: FilterNode): boolean =>
    isFilterGroup(node)
      ? meetsFilters(row, node.rules, node.match, database)
      : matchesFilter(row, node, database);
  return used.length === 0 || (match === 'any' ? used.some(meets) : used.every(meets));
}

export function visibleRows(rows: PageMeta[], view: ViewDef, database: DatabaseDef): PageMeta[] {
  const filtered = rows.filter((row) => meetsFilters(row, view.filters, view.filterMatch ?? 'all', database));
  return sortRows(
    filtered,
    view.sorts.filter((sort) => !sort.off),
    database,
  );
}

// the sorts of a view once it is sorted by one property alone, the others kept for later
export function sortedBy(sorts: SortRule[], prop: string, dir: SortRule['dir']): SortRule[] {
  return [
    { prop, dir },
    ...sorts.filter((sort) => sort.prop !== prop).map((sort) => ({ ...sort, off: true })),
  ];
}

// the colour a row takes as a whole and the colours of single cells of it, by column key
export interface RowTint {
  row: ColorName | null;
  cells: Record<string, ColorName>;
}

export const NO_TINT: RowTint = { row: null, cells: {} };

// whether a row meets a colour rule's conditions. a condition still waiting for its value is left out, and a
// rule with no condition left colours nothing, so a rule being made doesn't paint every row before it says
// which ones
export function matchesColorRule(row: PageMeta, rule: ColorRule, database: DatabaseDef): boolean {
  const ready = rule.conditions.filter(
    (condition) =>
      !filterNeedsValue(condition.op) ||
      (condition.value !== null && condition.value !== '' && !waitsForValue(condition)),
  );
  if (ready.length === 0) return false;
  const test = (condition: FilterRule) => matchesFilter(row, condition, database);
  return rule.match === 'any' ? ready.some(test) : ready.every(test);
}

// the colours a view's rules give a row, the first rule that matches the row or a cell of it wins
export function rowTint(row: PageMeta, rules: ColorRule[] | undefined, database: DatabaseDef): RowTint {
  if (!rules?.length) return NO_TINT;
  let tint: ColorName | null = null;
  const cells: Record<string, ColorName> = {};
  for (const rule of rules) {
    const taken = rule.cell === undefined ? tint !== null : Object.hasOwn(cells, rule.cell);
    if (taken || !matchesColorRule(row, rule, database)) continue;
    if (rule.cell === undefined) tint = rule.color;
    else cells[rule.cell] = rule.color;
  }
  return tint === null && Object.keys(cells).length === 0 ? NO_TINT : { row: tint, cells };
}

// the colour rules left when a property is deleted: the conditions on it go, and so do the rules that
// coloured its cells or have no condition left
export function colorRulesWithout(rules: ColorRule[] | undefined, propId: string): ColorRule[] | undefined {
  if (!rules) return rules;
  return rules.flatMap((rule) => {
    if (rule.cell === propId) return [];
    const conditions = rule.conditions.filter((condition) => condition.prop !== propId);
    if (conditions.length === rule.conditions.length) return [rule];
    return conditions.length ? [{ ...rule, conditions }] : [];
  });
}

export interface RowGroup {
  // the option id, or null for rows without a value
  key: string | null;
  label: string;
  color: ColorName;
  rows: PageMeta[];
  // for numbers from one to another, both as they show
  range?: [string, string];
}

// board columns: one per option in order, rows without a value come first
// the key a group goes by in a view's order, hidden and folded lists. rows without a value have one too
export const NO_VALUE_GROUP = '__none';
export const groupKey = (group: RowGroup): string => group.key ?? NO_VALUE_GROUP;

// the groups as the view sets them out: in its order, the rest after them as they come, without the ones it
// leaves out, and without empty ones when it hides those
export function arrangeGroups(groups: RowGroup[], view: ViewDef): RowGroup[] {
  const order = view.groupOrder ?? [];
  const place = (group: RowGroup) => {
    const index = order.indexOf(groupKey(group));
    return index === -1 ? order.length : index;
  };
  return groups
    .map((group, index) => ({ group, index }))
    .sort((a, b) => place(a.group) - place(b.group) || a.index - b.index)
    .map(({ group }) => group)
    .filter((group) => !(view.hiddenGroups ?? []).includes(groupKey(group)))
    .filter((group) => !view.hideEmptyGroups || group.rows.length > 0);
}

// the groups' keys with one moved up or down a place, for the view's order
export function moveGroup(groups: RowGroup[], view: ViewDef, key: string, by: -1 | 1): string[] {
  const keys = arrangeGroups(groups, { ...view, hiddenGroups: [], hideEmptyGroups: false }).map(groupKey);
  const index = keys.indexOf(key);
  const to = index + by;
  if (index < 0 || to < 0 || to >= keys.length) return keys;
  [keys[index], keys[to]] = [keys[to]!, keys[index]!];
  return keys;
}

// a view of a database made for a linked view in another page, named for that page so ![[Database#Name]]
// finds it, with a number after the name when the database has a view called that already
export function linkedView(database: DatabaseDef, pageTitle: string, newId: () => string): ViewDef {
  const base = pageTitle.trim().slice(0, 60) || 'Linked view';
  const taken = new Set(database.views.map((view) => view.name.toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return { ...newView('table', database, newId), name, linked: true };
}

// a tab for another database's rows, drawn by one of that database's own views
export function sourceTab(source: PageId, view: ViewDef, name: string, newId: () => string): ViewDef {
  return {
    id: newId(),
    name,
    type: view.type,
    filters: [],
    sorts: [],
    groupBy: null,
    dateProp: null,
    hidden: [],
    source,
    sourceView: view.id,
  };
}

// the tabs a database gets for each of the views of one merged into it, named after it so they stay apart
export function mergedTabs(
  database: DatabaseDef,
  source: { id: PageId; title: string; database: DatabaseDef },
  newId: () => string,
): ViewDef[] {
  const views = source.database.views.filter((view) => !view.linked);
  const have = new Set(database.views.map((view) => `${view.source}/${view.sourceView}`));
  return views.flatMap((view) => {
    if (view.source) return [{ ...view, id: newId() }];
    if (have.has(`${source.id}/${view.id}`)) return [];
    const own = view.name && view.name !== VIEW_LABELS[view.type] ? view.name : null;
    const name = views.length === 1 ? source.title : `${source.title}: ${own ?? VIEW_LABELS[view.type]}`;
    return [sourceTab(source.id, view, name, newId)];
  });
}

// the property a view's groups are split by again, when it has one that is not the one it groups by
export function subGroupProp(view: ViewDef, database: DatabaseDef): PropDef | null {
  if (!view.groupBy || !view.subGroupBy || view.subGroupBy === view.groupBy) return null;
  const prop = database.properties.find((candidate) => candidate.id === view.subGroupBy);
  return prop && (hasOptions(prop.type) || prop.type === 'checkbox') ? prop : null;
}

// the sub-groups of a group's rows, only the ones with rows in them
export function subGroups(rows: PageMeta[], view: ViewDef, database: DatabaseDef): RowGroup[] {
  const prop = subGroupProp(view, database);
  return prop ? groupRows(rows, prop.id, database).filter((group) => group.rows.length > 0) : [];
}

// the value a row takes to be put in a group of a property, for a card dropped on it or a row made in it
export function groupValue(prop: PropDef, key: string | null): PropValue {
  if (prop.type === 'checkbox') return key === 'true';
  if (key === null) return null;
  // a range's key starts with its first number
  if (prop.type === 'number') return Number.parseFloat(key);
  return prop.type === 'multiSelect' ? [key] : key;
}

// what a view can be grouped by
export function canGroupBy(prop: PropDef): boolean {
  return hasOptions(prop.type) || prop.type === 'checkbox' || prop.type === 'number';
}

// a round number, 1, 2 or 5 and noughts, that cuts what lies between two numbers into about five
function niceStep(from: number, to: number): number {
  const rough = (to - from) / 5;
  if (!(rough > 0)) return 1;
  const ten = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 5].find((step) => step * ten >= rough * 0.99) ?? 10) * ten;
}

const MAX_RANGES = 100;

// a group for every number, or for the numbers from one round number to the next, such as 0 to 500
function numberGroups(rows: PageMeta[], prop: PropDef, step: number | undefined): RowGroup[] {
  const none: RowGroup = {
    key: null,
    label: `No ${prop.name.toLowerCase() || 'value'}`,
    color: 'gray',
    rows: [],
  };
  const valued: Array<{ row: PageMeta; value: number }> = [];
  for (const row of rows) {
    const value = row.properties[prop.id];
    if (typeof value === 'number' && Number.isFinite(value)) valued.push({ row, value });
    else none.rows.push(row);
  }
  if (!valued.length) return [none];
  const values = valued.map((item) => item.value);
  const [min, max] = values.reduce(
    ([low, high], value) => [Math.min(low, value), Math.max(high, value)],
    [Infinity, -Infinity],
  );
  const groups = new Map<number, RowGroup>();
  if (step === 0) {
    for (const value of [...new Set(values)].sort((a, b) => a - b))
      groups.set(value, { key: String(value), label: formatValue(prop, value), color: 'gray', rows: [] });
    for (const { row, value } of valued) groups.get(value)!.rows.push(row);
    return [none, ...groups.values()];
  }
  const size = step ?? niceStep(min, max);
  // 0.1 three times is not quite 0.3
  const round = (value: number) => Number(value.toPrecision(12));
  const place = (value: number) => Math.floor(round(value / size));
  const first = place(min);
  // a highest number right at the end of a range is the end of it rather than the start of one more
  const last = Math.max(first, round(max / size) === place(max) ? place(max) - 1 : place(max));
  const at = (value: number) => Math.min(last, place(value));
  // very small ranges over a long way are only made where there are rows
  const places =
    last - first < MAX_RANGES
      ? Array.from({ length: last - first + 1 }, (_, index) => first + index)
      : [...new Set(values.map(at))].sort((a, b) => a - b);
  for (const index of places) {
    const [from, to] = [round(index * size), round((index + 1) * size)];
    const range: [string, string] = [formatValue(prop, from), formatValue(prop, to)];
    groups.set(index, { key: `${from}:${to}`, label: range.join(' to '), color: 'gray', rows: [], range });
  }
  for (const { row, value } of valued) groups.get(at(value))!.rows.push(row);
  return [none, ...groups.values()];
}

export function groupRows(
  rows: PageMeta[],
  propId: string | null,
  database: DatabaseDef,
  step?: number,
): RowGroup[] {
  const prop = database.properties.find((candidate) => candidate.id === propId);
  if (!prop) return [{ key: null, label: 'All', color: 'gray', rows }];
  if (prop.type === 'number') return numberGroups(rows, prop, step);
  if (prop.type === 'checkbox') {
    return [
      {
        key: 'false',
        label: 'Not checked',
        color: 'gray',
        rows: rows.filter((row) => row.properties[prop.id] !== true),
      },
      {
        key: 'true',
        label: 'Checked',
        color: 'green',
        rows: rows.filter((row) => row.properties[prop.id] === true),
      },
    ];
  }
  const groups: RowGroup[] = [
    { key: null, label: `No ${prop.name.toLowerCase() || 'value'}`, color: 'gray', rows: [] },
    ...orderedOptions(prop).map((option) => ({
      key: option.id,
      label: option.name,
      color: option.color,
      rows: [] as PageMeta[],
    })),
  ];
  for (const row of rows) {
    const value = row.properties[prop.id];
    const keys = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    const matched = groups.filter((group) => group.key !== null && keys.includes(group.key));
    if (matched.length === 0) groups[0]!.rows.push(row);
    else for (const group of matched) group.rows.push(row);
  }
  return groups;
}

// a number's own digits rather than its currency or percent, so a changed type keeps the number itself. a
// unique id keeps its prefix, TASK-12 is what it was
function plainText(prop: PropDef, value: PropValue): string {
  return typeof value === 'number' && prop.type !== 'uniqueId' && !isRowTime(prop.type)
    ? String(value)
    : formatValue(prop, value);
}

// keeps what still makes sense when a property changes type
export function convertValue(from: PropDef, to: PropDef, value: PropValue): PropValue {
  if (value === null || value === undefined) return null;
  const text = plainText(from, value);
  switch (to.type) {
    case 'number': {
      const match = /-?\d+(?:\.\d+)?/.exec(text.replace(/,/g, ''));
      const number = typeof value === 'number' ? value : match ? Number(match[0]) : NaN;
      return Number.isFinite(number) ? number : null;
    }
    case 'checkbox':
      return value === true || /^(yes|true|x|1)$/i.test(text.trim());
    case 'date': {
      // a time and an end are kept when the text has them, written the way morrow keeps them
      const parsed = parseDateValue(text);
      if (parsed) return formatDateValue(parsed);
      return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
    }
    case 'select':
    case 'status': {
      const first = text.split(',')[0]!.trim().toLowerCase();
      return to.options.find((option) => option.name.toLowerCase() === first)?.id ?? null;
    }
    case 'multiSelect': {
      const names = text.split(',').map((name) => name.trim().toLowerCase());
      const ids = to.options
        .filter((option) => names.includes(option.name.toLowerCase()))
        .map((option) => option.id);
      return ids.length ? ids : null;
    }
    case 'relation':
      return text
        ? text
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        : null;
    // a unique id's numbers are given out by the database itself, see core/uniqueId, and every row has its
    // own created and edited times, which are the ones a column of dates already had
    case 'createdTime':
    case 'editedTime': {
      const date = parseDateValue(parseLooseDate(text));
      return date ? formatDateValue({ ...date, end: null, endTime: null }) : null;
    }
    case 'formula':
    case 'rollup':
    case 'button':
    case 'files':
    case 'uniqueId':
      return null;
    default:
      return text || null;
  }
}

// options a converted select needs, made from the values the rows already have
export function optionsFromValues(from: PropDef, values: PropValue[], newId: () => string): SelectOption[] {
  const names = new Map<string, string>();
  for (const value of values) {
    for (const part of plainText(from, value).split(',')) {
      const name = part.trim();
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
  }
  return [...names.values()].slice(0, 200).map((name, index) => newOption(name, index, newId));
}

// picks the most fitting type for a column of text values, used when importing csv files
export function inferType(values: string[]): PropType {
  const filled = values.map((value) => value.trim()).filter(Boolean);
  if (filled.length === 0) return 'text';
  if (filled.every((value) => /^(yes|no|true|false)$/i.test(value))) return 'checkbox';
  if (filled.every((value) => /^-?\d+(\.\d+)?$/.test(value.replace(/,/g, '')))) return 'number';
  // a range, such as notion writes, has an arrow between its two dates
  const dateLike = (value: string) =>
    !Number.isNaN(Date.parse(value)) && /\d{4}|\d{1,2} \w+ \d{2,4}|\w+ \d{1,2}, \d{4}/.test(value);
  if (
    filled.every(
      (value) =>
        readDateText(value) !== null || value.split(/\s*(?:→|->)\s*/).every((side) => dateLike(side)),
    )
  )
    return 'date';
  if (filled.every((value) => /^https?:\/\/\S+$/i.test(value))) return 'url';
  const contact = contactType(filled);
  if (contact) return contact;
  if (looksLikePlaces(filled)) return 'place';
  const distinct = new Set(filled.map((value) => value.toLowerCase()));
  if (filled.some((value) => value.includes(', ')) && distinct.size < Math.max(4, filled.length)) {
    const parts = new Set(
      filled.flatMap((value) => value.split(',').map((part) => part.trim().toLowerCase())),
    );
    if (parts.size <= 30) return 'multiSelect';
  }
  // a few short values that repeat look like a status or a category
  if (
    distinct.size <= 12 &&
    distinct.size <= Math.max(2, filled.length * 0.75) &&
    filled.every((value) => value.length <= 40 && value.split(/\s+/).length <= 3)
  )
    return 'select';
  return 'text';
}

export function parseCellValue(prop: PropDef, raw: string): PropValue {
  const value = raw.trim();
  if (!value) return null;
  switch (prop.type) {
    case 'number': {
      const number = Number(value.replace(/,/g, ''));
      return Number.isFinite(number) ? number : null;
    }
    case 'checkbox':
      return CHECKED.test(value);
    case 'uniqueId':
      return parseUniqueId(value);
    case 'date': {
      // a date with a time or a range written the way morrow keeps them is kept whole
      const exact = parseDateValue(value);
      if (exact) return formatDateValue(exact);
      // a date written yyyy-mm-dd is that day wherever the computer is, Date.parse would read it as utc
      // midnight and put it a day early west of greenwich
      const written = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(value);
      if (written && !/→|->/.test(value)) {
        // a day that isn't on the calendar, such as 2024-02-30, is no date at all
        const [year, month, day] = written.slice(1).map(Number) as [number, number, number];
        const date = new Date(year, month - 1, day);
        return date.getMonth() === month - 1 && date.getDate() === day ? value.slice(0, 10) : null;
      }
      // other ways of writing a date, with a time or two of them with an arrow between, as notion does
      return parseLooseDate(value);
    }
    case 'select':
    case 'status':
      return prop.options.find((option) => option.name.toLowerCase() === value.toLowerCase())?.id ?? null;
    case 'multiSelect': {
      const names = value.split(',').map((part) => part.trim().toLowerCase());
      const ids = prop.options
        .filter((option) => names.includes(option.name.toLowerCase()))
        .map((option) => option.id);
      return ids.length ? ids : null;
    }
    case 'relation': {
      const titles = value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      return titles.length ? titles : null;
    }
    default:
      return value;
  }
}

// the words a cell of a csv says yes with, and the ones it says no with
export const CHECKED = /^(yes|true|x|1|y|✓|✔)$/i;
export const UNCHECKED = /^(no|false|0|n)$/i;

// builds a database schema for csv columns, the first column is the row title
export function databaseFromTable(header: string[], rows: string[][], newId: () => string): DatabaseDef {
  const reserved = RESERVED_COLUMNS;
  const used = new Set<string>();
  const properties: PropDef[] = [];
  header.slice(1).forEach((rawName, offset) => {
    const column = offset + 1;
    let name = rawName.trim() || `Column ${column + 1}`;
    for (let n = 2; used.has(name.toLowerCase()) || reserved.has(name); n++)
      name = `${rawName.trim() || 'Column'} ${n}`;
    used.add(name.toLowerCase());
    const values = rows.map((row) => row[column] ?? '');
    const type = inferType(values);
    const prop: PropDef = { id: newId(), name, type, options: [] };
    if (type === 'select' || type === 'multiSelect') {
      const names = new Map<string, string>();
      for (const value of values) {
        for (const part of type === 'multiSelect' ? value.split(',') : [value]) {
          const cleaned = part.trim();
          if (cleaned && !names.has(cleaned.toLowerCase())) names.set(cleaned.toLowerCase(), cleaned);
        }
      }
      prop.options = [...names.values()].map((optionName, index) => newOption(optionName, index, newId));
    }
    properties.push(prop);
  });
  const database: DatabaseDef = { properties, views: [] };
  database.views = tableViews(database, newId);
  return database;
}

// frontmatter keys are case sensitive, so Tags is a property while tags stays morrow's own
export const RESERVED_COLUMNS: ReadonlySet<string> = new Set([
  'title',
  'icon',
  'kind',
  'tags',
  'tag',
  'database',
  'aliases',
]);

// the views a database made from a table starts with: a table, a board when there is a status or select to group by
// and a calendar when there is a date
export function tableViews(database: DatabaseDef, newId: () => string): ViewDef[] {
  const views = [newView('table', database, newId)];
  if (choiceProp(database)) views.push(newView('board', database, newId));
  if (database.properties.some((prop) => prop.type === 'date'))
    views.push(newView('calendar', database, newId));
  return views;
}

// the columns of a view in the order they were dragged into: the title and the properties shown. any not
// in the saved order keep the database's order after the ones that are
export function viewColumns(view: ViewDef, props: PropDef[]): Array<typeof TITLE_PROP | PropDef> {
  const all: Array<typeof TITLE_PROP | PropDef> = [TITLE_PROP, ...props];
  const keyOf = (column: typeof TITLE_PROP | PropDef) => (column === TITLE_PROP ? TITLE_PROP : column.id);
  const order = view.columns ?? [];
  const placed = order.flatMap((key) => all.filter((column) => keyOf(column) === key));
  return [...placed, ...all.filter((column) => !order.includes(keyOf(column)))];
}

// the key a view's column order keeps for a column
export function columnKey(column: typeof TITLE_PROP | PropDef): string {
  return column === TITLE_PROP ? TITLE_PROP : column.id;
}

// the view's column order with one property moved to a place among the properties, for the properties panel
// that lists them without the name column, so the name column stays where it was
export function placeColumn(view: ViewDef, props: PropDef[], key: string, index: number): string[] {
  const keys = viewColumns(view, props).map(columnKey);
  if (key === TITLE_PROP || !keys.includes(key)) return keys;
  const rest = keys.filter((item) => item !== key);
  const listed = rest.filter((item) => item !== TITLE_PROP);
  const at = Math.max(0, Math.min(index, listed.length));
  // before the property now at that place, or just after the last one
  const spot =
    at < listed.length
      ? rest.indexOf(listed[at]!)
      : listed.length
        ? rest.indexOf(listed[listed.length - 1]!) + 1
        : rest.length;
  rest.splice(spot, 0, key);
  return rest;
}

// whether a view shows long values over as many lines as they need. cards always showed them whole, so a
// board or gallery wraps unless it is turned off, and a table or list keeps each value to one line
export function wrapsValues(view: ViewDef): boolean {
  return view.wrap ?? (view.type === 'board' || view.type === 'gallery');
}
// a key moved one place earlier or later, left where it is at either end
export function stepKey(keys: string[], key: string, by: -1 | 1): string[] {
  const at = keys.indexOf(key);
  const to = at + by;
  if (at < 0 || to < 0 || to >= keys.length) return keys;
  const next = keys.filter((item) => item !== key);
  next.splice(to, 0, key);
  return next;
}

// moves one key before another in a list of keys, for dragging columns and views
export function moveKey(keys: string[], key: string, before: string): string[] {
  if (key === before) return keys;
  const rest = keys.filter((item) => item !== key);
  const at = rest.indexOf(before);
  rest.splice(at < 0 ? rest.length : at, 0, key);
  return rest;
}
