// how a view of a base is sorted, grouped and laid out
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { CARD_WIDTH, COLUMN_WIDTH, IMAGE_RATIO, VIEW_TYPES } from '../../../core/bases/definition';
import type { BaseSort, Direction, PropertyId, ViewDefinition } from '../../../core/bases/definition';
import type { YamlValue } from '../../../core/bases/edit';
import { FILE_PROPERTIES, propertyKind } from '../../../core/bases/properties';
import type { Base, BaseGroup } from '../../../core/bases/run';
import { display } from '../../../core/bases/values';
import { writtenValue } from '../../../core/bases/write';
import { getLocale, t } from '../../i18n';
import { Slider } from '../database/CardSettings';
import { Switch } from '../primitives';
import { Segmented } from '../SettingsRows';
import { GroupName } from './BaseGroups';
import type { BaseEdit, ViewProps } from './BaseView';
import { labelOf, viewWord } from './labels';
import { isSameProperty, PropertySelect, TypedField } from './pickers';

export type PanelProps = Pick<ViewProps, 'base' | 'view'> & { edit: BaseEdit };

function DirectionSelect({
  base,
  property,
  value,
  onChange,
}: {
  base: Base;
  property: PropertyId;
  value: Direction;
  onChange: (direction: Direction) => void;
}) {
  const dates = propertyKind(base, property) === 'date';
  return (
    <select
      className="text-input small"
      aria-label={t('database.direction')}
      value={value}
      onChange={(event) => onChange(event.target.value === 'DESC' ? 'DESC' : 'ASC')}
    >
      <option value="ASC">{t(dates ? 'database.sortOldNew' : 'database.ascending')}</option>
      <option value="DESC">{t(dates ? 'database.sortNewOld' : 'database.descending')}</option>
    </select>
  );
}

export function SortPanel({ base, view, edit }: PanelProps) {
  const { sort } = view.definition;
  const set = (next: BaseSort[]) => edit((text) => text.setSort(next));
  const change = (index: number, patch: Partial<BaseSort>) =>
    set(sort.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  // a property is sorted by once
  const free = [...view.columns.map(({ id }) => id), ...FILE_PROPERTIES].find(
    (id) => !sort.some((item) => isSameProperty(item.property, id)),
  );
  return (
    <>
      {sort.length === 0 && <p className="muted small">{t('bases.noSorts')}</p>}
      {sort.map((item, index) => (
        <div key={`${item.property}/${index}`} className="db-rule">
          <PropertySelect
            base={base}
            label={t('database.sortBy')}
            value={item.property}
            onChange={(property) => property && change(index, { property })}
          />
          <DirectionSelect
            base={base}
            property={item.property}
            value={item.direction}
            onChange={(direction) => change(index, { direction })}
          />
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.removeSort')}
            onClick={() => set(sort.filter((_, at) => at !== index))}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {free && (
        <button
          type="button"
          className="link-button"
          onClick={() => set([...sort, { property: free, direction: 'ASC' }])}
        >
          <Plus size={13} /> {t('database.addASort')}
        </button>
      )}
    </>
  );
}

// the groups in their order, those the view leaves out after the ones it shows
function Groups({ base, view, edit }: PanelProps) {
  const { groupBy, groupOrder } = view.definition;
  if (!groupBy) return null;
  const label = labelOf(groupBy.property, base.definition);
  const all = base.allGroups(view.rows, view.definition);
  const shown = groupOrder ? (view.groups ?? []) : all;
  const left = all.filter((group) => !shown.some((item) => item.key === group.key));
  const save = (groups: BaseGroup[]) =>
    edit((text) => text.setGroupOrder(groups.map(({ value }) => (writtenValue(value) ?? null) as YamlValue)));
  const move = (index: number, by: number) => {
    const next = [...shown];
    next.splice(index + by, 0, ...next.splice(index, 1));
    save(next);
  };
  const nameOf = ({ value }: BaseGroup) =>
    display(value, getLocale()) || t('database.groupNone', { name: label });
  const row = (group: BaseGroup, index: number, on: boolean): ReactNode => (
    <li key={group.key}>
      <span className="base-group-name">
        <GroupName value={group.value} label={label} />
      </span>
      <span className="muted small">{group.rows.length}</span>
      {on && (
        <>
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.moveGroupUp', { name: nameOf(group) })}
            disabled={index === 0}
            onClick={() => move(index, -1)}
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.moveGroupDown', { name: nameOf(group) })}
            disabled={index === shown.length - 1}
            onClick={() => move(index, 1)}
          >
            <ArrowDown size={13} />
          </button>
        </>
      )}
      <button
        type="button"
        className="icon-button tiny"
        aria-label={t(on ? 'database.hideGroup' : 'database.showGroup', { name: nameOf(group) })}
        onClick={() => save(on ? shown.filter((item) => item.key !== group.key) : [...shown, group])}
      >
        {on ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
    </li>
  );
  return (
    <>
      <p className="db-panel-heading">{t('database.groups')}</p>
      <ul className="db-prop-list db-group-list">
        {shown.map((group, index) => row(group, index, true))}
        {left.map((group, index) => row(group, index, false))}
      </ul>
      {groupOrder && (
        <button
          type="button"
          className="link-button small"
          onClick={() => edit((text) => text.setGroupOrder(null))}
        >
          {t('bases.everyGroup')}
        </button>
      )}
    </>
  );
}

const HEIGHTS = ['short', 'medium', 'tall', 'extra'] as const;
const MARKERS = ['bullet', 'number', 'none'] as const;

// how high the rows are, how the cards look, or how a list is written. what a view starts with isn't written down
function Look({ base, view, edit }: PanelProps) {
  const { type, rowHeight, cardSize, columnWidth, image, imageFit, imageRatio, markers, nested, separator } =
    view.definition;
  const set = (key: string, value: string | number | boolean | undefined) =>
    edit((text) => text.set(key, value));
  if (type === 'table')
    return (
      <label className="field">
        <span>{t('bases.rowHeight')}</span>
        <select
          className="text-input small"
          value={rowHeight}
          onChange={(event) =>
            set('rowHeight', event.target.value === 'short' ? undefined : event.target.value)
          }
        >
          {HEIGHTS.map((height) => (
            <option key={height} value={height}>
              {t(`bases.heights.${height}`)}
            </option>
          ))}
        </select>
      </label>
    );
  if (type === 'list')
    return (
      <>
        <div className="field">
          <span>{t('bases.markers')}</span>
          <Segmented
            label={t('bases.markers')}
            value={markers}
            options={MARKERS.map((marker) => [marker, t(`bases.markerTypes.${marker}`)])}
            onChange={(marker) => set('markers', marker === 'bullet' ? undefined : marker)}
          />
        </div>
        <label className="field-inline">
          <span>{t('bases.nested')}</span>
          <Switch
            label={t('bases.nested')}
            checked={nested}
            onChange={(on) => set('nestedProperties', on || undefined)}
          />
        </label>
        {!nested && (
          <label className="field">
            <span>{t('bases.separator')}</span>
            <TypedField
              label={t('bases.separator')}
              value={separator}
              onCommit={(text) => set('separator', text === ', ' ? undefined : text)}
            />
          </label>
        )}
      </>
    );
  return (
    <>
      {type === 'cards' ? (
        <Slider
          label={t('database.cards.size')}
          shown={String(cardSize)}
          min={CARD_WIDTH.min}
          max={CARD_WIDTH.max}
          step={10}
          value={cardSize}
          onChange={(size) => set('cardSize', size === CARD_WIDTH.start ? undefined : size)}
        />
      ) : (
        <Slider
          label={t('bases.columnWidth')}
          shown={String(columnWidth)}
          min={COLUMN_WIDTH.min}
          max={COLUMN_WIDTH.max}
          step={10}
          value={columnWidth}
          onChange={(width) => set('columnWidth', width === COLUMN_WIDTH.start ? undefined : width)}
        />
      )}
      <label className="field">
        <span>{t('database.cards.image')}</span>
        <PropertySelect
          base={base}
          file
          label={t('database.cards.image')}
          none={t('database.cards.images.none')}
          value={image}
          onChange={(id) => edit((text) => text.setImage(id))}
        />
      </label>
      {image && (
        <>
          <div className="field">
            <span>{t('database.cards.fit')}</span>
            <Segmented
              label={t('database.cards.fit')}
              value={imageFit}
              options={[
                ['cover', t('database.cards.fits.cover')],
                ['contain', t('database.cards.fits.contain')],
              ]}
              onChange={(fit) => set('imageFit', fit === 'contain' ? fit : undefined)}
            />
          </div>
          <Slider
            label={t('database.cards.ratio')}
            shown={imageRatio.toFixed(2)}
            min={IMAGE_RATIO.min}
            max={IMAGE_RATIO.max}
            step={0.05}
            value={imageRatio}
            onChange={(ratio) =>
              set('imageAspectRatio', ratio === IMAGE_RATIO.start ? undefined : Number(ratio.toFixed(2)))
            }
          />
        </>
      )}
    </>
  );
}

export function TypeSelect({
  definition: { type, asked },
  edit,
}: {
  definition: ViewDefinition;
  edit: BaseEdit;
}) {
  return (
    <label className="field">
      <span>{t('slash.sections.layout')}</span>
      <select
        className="text-input small"
        value={asked}
        onChange={(event) => edit((text) => text.set('type', event.target.value))}
      >
        {asked !== type && <option value={asked}>{asked}</option>}
        {VIEW_TYPES.map((item) => (
          <option key={item} value={item}>
            {viewWord(item)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LayoutPanel({ base, view, edit }: PanelProps) {
  const { type, groupBy, limit } = view.definition;
  return (
    <>
      <TypeSelect definition={view.definition} edit={edit} />
      <Look base={base} view={view} edit={edit} />
      <div className="field">
        <span>{t(type === 'kanban' ? 'database.groupCardsBy' : 'database.groupRowsBy')}</span>
        <div className="db-rule">
          <PropertySelect
            base={base}
            label={t(type === 'kanban' ? 'database.groupCardsBy' : 'database.groupRowsBy')}
            none={t('database.none')}
            value={groupBy?.property ?? null}
            onChange={(property) =>
              edit((text) =>
                text.setGroup(property ? { property, direction: groupBy?.direction ?? 'ASC' } : null),
              )
            }
          />
          {groupBy && (
            <DirectionSelect
              base={base}
              property={groupBy.property}
              value={groupBy.direction}
              onChange={(direction) => edit((text) => text.setGroup({ ...groupBy, direction }))}
            />
          )}
        </div>
      </div>
      <Groups base={base} view={view} edit={edit} />
      <label className="field">
        <span>{t('bases.limit')}</span>
        <TypedField
          label={t('bases.limit')}
          type="number"
          min={1}
          placeholder={t('database.limitAll')}
          value={limit === null ? '' : String(limit)}
          onCommit={(text) => {
            const count = Math.floor(Number(text));
            edit((view) => view.set('limit', count > 0 ? count : undefined));
          }}
        />
      </label>
    </>
  );
}
