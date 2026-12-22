// names the core layer keeps in english, translated where they are shown
import { CREATED_PROP, propType, UPDATED_PROP, VIEW_LABELS } from '../../core/database';
import type { RowGroup } from '../../core/database';
import { isRowTime } from '../../core/model';
import type {
  ColorName,
  DatabaseDef,
  FilterOp,
  NumberFormat,
  PropDef,
  PropType,
  StatusGroup,
  ViewDef,
  ViewType,
} from '../../core/model';
import { t } from './index';
import type { TranslationKey } from './types';

const PROP: Record<PropType, TranslationKey> = {
  text: 'database.typeText',
  number: 'database.typeNumber',
  select: 'database.typeSelect',
  multiSelect: 'database.typeMultiSelect',
  date: 'database.typeDate',
  checkbox: 'database.typeCheckbox',
  url: 'database.typeUrl',
  files: 'database.typeFiles',
  relation: 'database.typeRelation',
  formula: 'database.typeFormula',
  status: 'database.typeStatus',
  uniqueId: 'database.typeUniqueId',
  email: 'database.typeEmail',
  phone: 'database.typePhone',
  place: 'database.typePlace',
  createdTime: 'database.typeCreatedTime',
  editedTime: 'database.typeEditedTime',
  rollup: 'database.typeRollup',
  button: 'database.typeButton',
};

const VIEW: Record<ViewType, TranslationKey> = {
  table: 'database.viewTable',
  board: 'database.viewBoard',
  calendar: 'database.viewCalendar',
  list: 'database.viewList',
  gallery: 'database.viewGallery',
  dashboard: 'database.viewDashboard',
  timeline: 'database.viewTimeline',
  form: 'database.viewForm',
  chart: 'database.viewChart',
};

const FILTER: Record<FilterOp, TranslationKey> = {
  contains: 'database.filterContains',
  notContains: 'database.filterNotContains',
  is: 'database.filterIs',
  isNot: 'database.filterIsNot',
  empty: 'database.filterEmpty',
  notEmpty: 'database.filterNotEmpty',
  gt: 'database.filterGt',
  lt: 'database.filterLt',
  gte: 'database.filterOnOrAfter',
  lte: 'database.filterOnOrBefore',
  between: 'database.filterBetween',
  relative: 'database.filterRelative',
  checked: 'database.filterChecked',
  unchecked: 'database.filterUnchecked',
};

const COLOR: Record<ColorName, TranslationKey> = {
  gray: 'colors.gray',
  brown: 'colors.brown',
  orange: 'colors.orange',
  yellow: 'colors.yellow',
  green: 'colors.green',
  blue: 'colors.blue',
  purple: 'colors.purple',
  pink: 'colors.pink',
  red: 'colors.red',
  cyan: 'colors.cyan',
  indigo: 'colors.indigo',
  lime: 'colors.lime',
};

const NUMBER_FORMAT: Record<NumberFormat, TranslationKey> = {
  number: 'database.formatNumber',
  commas: 'database.formatCommas',
  percent: 'database.formatPercent',
  dollar: 'database.formatDollar',
  real: 'database.formatReal',
  euro: 'database.formatEuro',
  pound: 'database.formatPound',
  yen: 'database.formatYen',
};

const STATUS_GROUP: Record<StatusGroup, TranslationKey> = {
  todo: 'database.statusTodo',
  doing: 'database.statusDoing',
  done: 'database.statusDone',
};

export const propLabel = (type: PropType): string => t(PROP[type]);
export const statusGroupLabel = (group: StatusGroup): string => t(STATUS_GROUP[group]);
export const numberFormatLabel = (format: NumberFormat): string => t(NUMBER_FORMAT[format]);
export const viewLabel = (type: ViewType): string => t(VIEW[type]);
// a date or a row's created or edited time comes after or before a day rather than being greater or less
export const filterLabel = (op: FilterOp, type?: PropType | 'title'): string =>
  (op === 'gt' || op === 'lt') && (type === 'date' || type === 'createdTime' || type === 'editedTime')
    ? t(op === 'gt' ? 'database.filterAfter' : 'database.filterBefore')
    : t(FILTER[op]);
// days are sorted by which is newer rather than up or down
export function sortLabel(database: DatabaseDef, propId: string, dir: 'asc' | 'desc'): string {
  const type = propType(database, propId);
  const day =
    propId === CREATED_PROP || propId === UPDATED_PROP || type === 'date' || isRowTime(type as PropType);
  if (day) return t(dir === 'asc' ? 'database.sortOldNew' : 'database.sortNewOld');
  return t(dir === 'asc' ? 'database.ascending' : 'database.descending');
}
export const colorLabel = (color: ColorName): string => t(COLOR[color]);

// a view still called by its english default shows that name translated, a name someone typed stays as typed
export function viewName(view: Pick<ViewDef, 'name' | 'type'>): string {
  return !view.name || view.name === VIEW_LABELS[view.type] ? viewLabel(view.type) : view.name;
}

// the groups of a view with the names core gives them in the language of the app
export function namedGroups(groups: RowGroup[], prop: PropDef | null | undefined): RowGroup[] {
  if (!prop) return groups;
  return groups.map((group) => {
    if (group.range)
      return { ...group, label: t('database.numberRange', { from: group.range[0], to: group.range[1] }) };
    if (group.key === null)
      return { ...group, label: t('database.groupNone', { name: prop.name.toLowerCase() }) };
    if (prop.type === 'checkbox')
      return {
        ...group,
        label: t(group.key === 'true' ? 'database.groupChecked' : 'database.groupUnchecked'),
      };
    return group;
  });
}
