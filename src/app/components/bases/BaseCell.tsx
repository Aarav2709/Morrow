// one property of one row of a table. a property of the page itself is changed right there, the way its own
// page would
import { memo } from 'react';
import { readPropertyId } from '../../../core/bases/definition';
import type { PropertyId } from '../../../core/bases/definition';
import type { BaseRow } from '../../../core/bases/run';
import type { Vault } from '../../../core/bases/vault';
import { isTagsName, rowProperty } from '../../../core/bases/write';
import { fileName } from '../../../core/database';
import { displayTitle } from '../../../core/model';
import type { PageMeta } from '../../../core/model';
import { findKey, MANAGED_KEYS } from '../../../core/vault/frontmatter';
import { t } from '../../i18n';
import { formatBytes } from '../../platform/attachments';
import { usePropertyTypes } from '../../propertyTypes';
import type { ChosenType } from '../../propertyTypes';
import { getSession, getState } from '../../workspace';
import { PropertyInput } from '../database/PropertyValue';
import { FileIcon } from '../FileViewer';
import { extraType, ExtraValue, saveExtra } from '../PageProperties';
import type { ExtraType } from '../PageProperties';
import { PageIcon } from '../Sidebar';
import { PageTags } from '../TagsView';
import { BaseValue } from './BaseValue';
import { fileProps, pageProps, useBasePlace } from './place';

export const isName = (id: PropertyId): boolean => id === 'file.name' || id === 'file.basename';

// a canvas and a base have no frontmatter to keep a property in, and what can't be read is left alone
export const holdsProperties = (page: PageMeta | undefined): page is PageMeta =>
  !!page && page.kind !== 'canvas' && page.kind !== 'base' && !getSession().unreadable.has(page.id);

const isBlankRaw = (value: unknown) => value === undefined || value === null || value === '';

// what most pages hold under a name, so that an empty cell among dates offers one too
const usual = new WeakMap<Vault, Map<string, ExtraType | null>>();
function usualType(vault: Vault, key: string, chosen: ChosenType | undefined): ExtraType | null {
  const types = usual.get(vault) ?? new Map<string, ExtraType | null>();
  usual.set(vault, types);
  const known = types.get(`${key}/${chosen}`);
  if (known !== undefined) return known;
  const counts = new Map<ExtraType, number>();
  for (const page of Object.values(vault.state.pages)) {
    const type = isBlankRaw(page.extra[key]) ? null : extraType(page.extra[key], chosen);
    if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const [most] = [...counts].sort((a, b) => b[1] - a[1]);
  const type = most?.[0] ?? null;
  types.set(`${key}/${chosen}`, type);
  return type;
}

// what an editor for each type expects while there is nothing yet
const EMPTY: Partial<Record<ExtraType, unknown>> = { checkbox: false, multiSelect: [] };

function Property({
  page,
  name,
  label,
  wrap,
}: {
  page: PageMeta;
  name: string;
  label: string;
  wrap: boolean;
}) {
  const { vault } = useBasePlace();
  const types = usePropertyTypes();
  const row = rowProperty(getState(), page.id, name);
  if (row) return <PropertyInput dbId={row.database} prop={row.prop} row={page} editable wrap={wrap} />;
  const own = findKey(page.extra, name);
  if (own === undefined && isTagsName(name)) return <PageTags page={page} editable />;
  const key = own ?? name;
  const value = page.extra[key];
  const type = isBlankRaw(value) ? usualType(vault, key, types[key]) : extraType(value, types[key]);
  const save = (next: unknown) => {
    const current = getState().pages[page.id];
    // a number typed in a cell among numbers is one as well
    const number = type === 'number' && typeof next === 'string' && next.trim() ? Number(next) : NaN;
    if (current) saveExtra(page.id, { ...current.extra, [key]: Number.isFinite(number) ? number : next });
  };
  return (
    <ExtraValue
      propKey={key}
      type={type}
      label={t('properties.valueOf', { key: label, title: displayTitle(page) })}
      value={isBlankRaw(value) && type ? (EMPTY[type] ?? '') : value}
      editable
      autoFocus={false}
      wrap={wrap}
      onChange={save}
    />
  );
}

export function RowName({ row, page }: { row: BaseRow; page: PageMeta | undefined }) {
  const place = useBasePlace();
  if (page)
    return (
      <a className="base-name" {...pageProps(page.id)}>
        <span className="tree-icon">
          <PageIcon page={page} />
        </span>
        <span className="base-name-text">{displayTitle(page)}</span>
      </a>
    );
  return (
    <button type="button" className="base-name" title={row.path} {...fileProps(row.path, place)}>
      <span className="tree-icon">
        <FileIcon path={row.path} size={15} strokeWidth={1.75} />
      </span>
      <span className="base-name-text">{fileName(row.path)}</span>
    </button>
  );
}

// a value that is only shown: in a view without fields, or one that is worked out
export function ShownValue({ row, id, label }: { row: BaseRow; id: PropertyId; label: string }) {
  const value = row.value(id);
  if (id === 'file.size' && typeof value === 'number')
    return <span className="prop-text">{formatBytes(value)}</span>;
  return <BaseValue value={value} name={label} />;
}

export const BaseCell = memo(function BaseCell({
  row,
  page,
  id,
  label,
  wrap,
}: {
  row: BaseRow;
  // the page as it is now, which has a change made in the cell before the base is worked out again
  page: PageMeta | undefined;
  id: PropertyId;
  label: string;
  wrap: boolean;
}) {
  const { editable } = useBasePlace();
  const { source, name } = readPropertyId(id);
  if (isName(id)) return <RowName row={row} page={page} />;
  if (editable && source === 'note' && holdsProperties(page)) {
    const managed = findKey(page.extra, name) === undefined && MANAGED_KEYS.has(name.toLowerCase());
    if (!managed || isTagsName(name)) return <Property page={page} name={name} label={label} wrap={wrap} />;
  }
  return (
    <span className="base-cell">
      <ShownValue row={row} id={id} label={label} />
    </span>
  );
});
