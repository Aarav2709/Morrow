// what the parts of a base are called, in the reader's language where the base has no name of its own for them
import { GalleryVerticalEnd, LayoutList, SquareKanban, Table2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { readPropertyId } from '../../../core/bases/definition';
import type { BaseDefinition, BaseViewType, PropertyId } from '../../../core/bases/definition';
import { columnLabel } from '../../../core/bases/run';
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

const VIEW_WORDS: Record<BaseViewType, TranslationKey> = {
  table: 'database.viewTable',
  cards: 'bases.viewCards',
  list: 'database.viewList',
  kanban: 'database.viewBoard',
};
export const viewWord = (type: BaseViewType): string => t(VIEW_WORDS[type]);
