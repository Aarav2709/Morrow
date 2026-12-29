// what the parts of a base are called, in the reader's language where the base has no name of its own for them
import { GalleryVerticalEnd, LayoutList, SquareKanban, Table2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Operator, PropertyKind } from '../../../core/bases/conditions';
import { readPropertyId } from '../../../core/bases/definition';
import type { BaseDefinition, BaseViewType, PropertyId } from '../../../core/bases/definition';
import { columnLabel } from '../../../core/bases/run';
import { isTotal } from '../../../core/bases/totals';
import type { TotalName } from '../../../core/bases/totals';
import { t } from '../../i18n';
import type { TranslationKey } from '../../i18n';

const FIELDS: Record<string, TranslationKey> = {
  name: 'database.name',
  basename: 'database.name',
  fullname: 'bases.fields.fullname',
  path: 'bases.fields.path',
  folder: 'bases.fields.folder',
  ext: 'bases.fields.ext',
  size: 'bases.fields.size',
  ctime: 'database.created',
  mtime: 'database.edited',
  tags: 'tags.title',
  links: 'bases.fields.links',
  embeds: 'bases.fields.embeds',
  backlinks: 'bases.fields.backlinks',
  properties: 'database.properties',
  file: 'bases.fields.file',
};

export function labelOf(id: PropertyId, definition: Pick<BaseDefinition, 'names'>): string {
  const { source, name } = readPropertyId(id);
  const field = source === 'file' ? FIELDS[name] : undefined;
  return field && !definition.names[id] ? t(field) : columnLabel(id, definition);
}

export const VIEW_ICONS: Record<BaseViewType, LucideIcon> = {
  table: Table2,
  cards: GalleryVerticalEnd,
  list: LayoutList,
  kanban: SquareKanban,
};

// how a property is compared, a date in words of its own
export function operatorWord(operator: Operator, kind: PropertyKind): string {
  if (kind === 'date' && Object.hasOwn(DAY_WORDS, operator)) return t(DAY_WORDS[operator]!);
  return t(OPERATOR_WORDS[operator]);
}
const DAY_WORDS: Partial<Record<Operator, TranslationKey>> = {
  gt: 'database.filterAfter',
  gte: 'database.filterOnOrAfter',
  lt: 'database.filterBefore',
  lte: 'database.filterOnOrBefore',
};
const OPERATOR_WORDS: Record<Operator, TranslationKey> = {
  contains: 'database.filterContains',
  notContains: 'database.filterNotContains',
  is: 'database.filterIs',
  isNot: 'database.filterIsNot',
  startsWith: 'bases.operators.startsWith',
  endsWith: 'bases.operators.endsWith',
  gt: 'database.filterGt',
  gte: 'bases.operators.gte',
  lt: 'database.filterLt',
  lte: 'bases.operators.lte',
  containsAny: 'bases.operators.containsAny',
  containsAll: 'bases.operators.containsAll',
  checked: 'database.filterChecked',
  unchecked: 'database.filterUnchecked',
  empty: 'database.filterEmpty',
  notEmpty: 'database.filterNotEmpty',
  inFolder: 'bases.operators.inFolder',
  notInFolder: 'bases.operators.notInFolder',
  hasTag: 'bases.operators.hasTag',
  notHasTag: 'bases.operators.notHasTag',
  linksTo: 'bases.operators.linksTo',
  notLinksTo: 'bases.operators.notLinksTo',
  hasProperty: 'bases.operators.hasProperty',
  notHasProperty: 'bases.operators.notHasProperty',
};

const VIEW_WORDS: Record<BaseViewType, TranslationKey> = {
  table: 'database.viewTable',
  cards: 'bases.viewCards',
  list: 'database.viewList',
  kanban: 'database.viewBoard',
};
export const viewWord = (type: BaseViewType): string => t(VIEW_WORDS[type]);

const TOTAL_WORDS = {
  Average: 'database.totals.average',
  Min: 'database.totals.min',
  Max: 'database.totals.max',
  Sum: 'database.totals.sum',
  Range: 'database.totals.range',
  Median: 'database.totals.median',
  Stddev: 'bases.stddev',
  Earliest: 'database.dateTotals.min',
  Latest: 'database.dateTotals.max',
  Checked: 'database.checked',
  Unchecked: 'database.unchecked',
  Empty: 'database.totals.empty',
  Filled: 'database.totals.filled',
  Unique: 'bases.unique',
} as const satisfies Record<TotalName, string>;

export const totalWord = (name: string) => (isTotal(name) ? t(TOTAL_WORDS[name]) : name);
