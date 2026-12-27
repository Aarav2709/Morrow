import { Check, EyeOff, GripVertical, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { withoutProperty } from '../../../core/properties';
import type { Command } from '../../../core/commands';
import {
  convertValue,
  formatNumber,
  formulaResult,
  numericProp,
  optionsFromValues,
  progressMax,
  rowsOf,
  sortedBy,
  valueOf,
} from '../../../core/database';
import { FORMULA_NAMES } from '../../../core/formula';
import {
  COLORS,
  displayTitle,
  hasOptions,
  isRowTime,
  MAX_DECIMALS,
  NUMBER_FORMATS,
  PROP_TYPES,
  STATUS_GROUPS,
} from '../../../core/model';
import type {
  ColorName,
  DatabaseDef,
  NumberFormat,
  PageId,
  PageMeta,
  PropDef,
  PropType,
  PropValue,
  SelectOption,
  ViewDef,
} from '../../../core/model';
import {
  dropStatusOption,
  optionGroup,
  optionsForType,
  placeStatusOption,
  stepStatusOption,
  withoutStages,
} from '../../../core/status';
import { cleanPrefix, formatUniqueId, MAX_UNIQUE_ID, nextUniqueId } from '../../../core/uniqueId';
import { reservedPropertyName } from '../../../core/vault/pageFile';
import { newId } from '../../platform/files';
import { toast } from '../../ui';
import { runAll, useWorkspace } from '../../workspace';
import { Popover } from '../Popover';
import { Select } from '../Select';
import { Switch } from '../primitives';
import { defaultStatusOptions, updateDatabase, updateProp, updateView } from './data';
import { makeTwoWay, relationTargets, stopTwoWay, unlinkBack } from './relations';
import { RelationLimit, SelfTwoWay } from './RelationOptions';
import { RollupFields } from './RollupOptions';
import { ButtonEditor } from './ButtonEditor';
import { FormulaWords, formulaText } from './FormulaWords';
import { DraftInput, FormulaCheck } from './PropertyValue';
import { DateSettings } from './DateProperty';
import { dateLocale, t, tp } from '../../i18n';
import { tr } from '../../i18n/rich';
import { colorLabel, numberFormatLabel, propLabel, statusGroupLabel } from '../../i18n/labels';

// rename a property, change its type, options or how it shows. opened from a column, or from a page's
// properties, where there is no view to sort or hide in
export function PropertySettings({
  dbId,
  database,
  prop: opened,
  view,
  anchor,
  onClose,
}: {
  dbId: PageId;
  database: DatabaseDef;
  prop: PropDef;
  view?: ViewDef;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const state = useWorkspace();
  // the panel stays open while the property changes, so it reads the latest version of it
  const prop = database.properties.find((item) => item.id === opened.id) ?? opened;
  // an option dragged by its handle, or moved with the arrow keys, to where it shows in menus and on boards
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // options ticked to be given one colour together, the ones deleted since left out
  const [picked, setPicked] = useState<string[]>([]);
  const pickedOptions = picked.filter((id) => prop.options.some((option) => option.id === id));
  const pick = (id: string) =>
    setPicked(picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id]);
  const moveOption = (id: string, to: number) =>
    updateProp(dbId, prop.id, (current) => {
      const from = current.options.findIndex((item) => item.id === id);
      if (from < 0 || to < 0 || to >= current.options.length || from === to) return current;
      const options = [...current.options];
      const [moved] = options.splice(from, 1);
      options.splice(to, 0, moved!);
      return { ...current, options };
    });
  // a status's options are moved stage by stage, see core/status
  const moveStatus = (change: (options: SelectOption[]) => SelectOption[]) =>
    updateProp(dbId, prop.id, (current) => ({ ...current, options: change(current.options) }));
  // rows that keep the time they had before the column became one of morrow's own times
  const locked = isRowTime(prop.type)
    ? rowsOf(state, dbId).filter((row) => row.properties[prop.id] !== undefined)
    : [];
  const changeType = (type: PropType) => {
    if (type === prop.type) return;
    const rows = rowsOf(state, dbId);
    // a created or edited time has no value of its own in the row, it turns into the time it shows, so a
    // created time made a date keeps the day each row was made
    // between the two only the times rows came with are handed on, the others are morrow's to fill in
    const before = (row: PageMeta): PropValue =>
      row.properties[prop.id] ??
      (isRowTime(prop.type) && !isRowTime(type) ? valueOf(row, prop.id, database) : null);
    // options carry over between the types that have them, or are made from the values the rows have. a
    // status with nothing to make them from starts with one in each stage
    const options = optionsForType(prop, type, () => {
      const made = optionsFromValues(prop, rows.map(before), newId);
      return made.length || type !== 'status' ? made : defaultStatusOptions();
    });
    const next: PropDef = { ...prop, type, options };
    const commands: Command[] = [
      {
        type: 'database.set',
        id: dbId,
        now: Date.now(),
        database: {
          ...(prop.type === 'status' ? withoutStages(database, prop.id) : database),
          properties: database.properties.map((item) => (item.id === prop.id ? next : item)),
        },
      },
      ...rows.map<Command>((row) => ({
        type: 'page.setProperties',
        id: row.id,
        now: Date.now(),
        values: { [prop.id]: convertValue(prop, next, before(row)) },
      })),
    ];
    runAll(commands);
  };
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={t('database.propertyAria', { name: prop.name })}
      className={`db-panel${prop.type === 'formula' || prop.type === 'button' ? ' is-wide' : ''}`}
    >
      <label className="field">
        <span>{t('database.name')}</span>
        <DraftInput
          type="text"
          label={t('page.propertyNamePlaceholder')}
          className="text-input small"
          value={prop.name}
          editable
          onCommit={(name) => {
            const clean = name.trim();
            if (
              !clean ||
              reservedPropertyName(clean) ||
              database.properties.some(
                (item) => item.id !== prop.id && item.name.toLowerCase() === clean.toLowerCase(),
              )
            ) {
              toast(t('toasts.propNameEmptyOrUsed'), { tone: 'error' });
              return;
            }
            updateProp(dbId, prop.id, (current) => ({ ...current, name: clean }));
          }}
        />
      </label>
      <div className="field">
        <span>{t('database.type')}</span>
        <Select<PropType>
          label={t('database.type')}
          value={prop.type}
          options={PROP_TYPES.map((item) => ({ value: item, label: propLabel(item) }))}
          onChange={changeType}
        />
      </div>
      {prop.type === 'rollup' && (
        <RollupFields
          database={database}
          rollup={prop.rollup}
          self={prop.id}
          onChange={(rollup) => updateProp(dbId, prop.id, (current) => ({ ...current, rollup }))}
        />
      )}
      {numericProp(prop) && (
        <div className="field">
          <span>{t('database.showAs')}</span>
          <div className="segmented" role="radiogroup" aria-label={t('database.showAs')}>
            {(
              [
                [undefined, t('database.typeNumber')],
                ['bar', t('database.progressBar')],
                ['ring', t('database.progressRing')],
              ] as const
            ).map(([display, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={prop.display === display}
                className={prop.display === display ? 'is-active' : ''}
                onClick={() =>
                  updateProp(dbId, prop.id, (current) => {
                    const { display: _old, ...rest } = current;
                    return display ? { ...rest, display } : rest;
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
          {prop.display && (
            <label className="field-inline">
              <span>{t('database.outOf')}</span>
              <DraftInput
                type="number"
                label={t('database.outOf')}
                className="text-input small"
                value={String(progressMax(prop))}
                editable
                onCommit={(text) => {
                  const max = Number(text);
                  if (Number.isFinite(max) && max > 0)
                    updateProp(dbId, prop.id, (current) => ({ ...current, max }));
                }}
              />
            </label>
          )}
          {prop.display && (
            <div className="field-inline">
              <span>{t('database.progressColour')}</span>
              <Select<ColorName | 'accent'>
                label={t('database.progressColour')}
                value={prop.color ?? 'accent'}
                options={[
                  { value: 'accent' as const, label: t('database.accentColour') },
                  ...COLORS.map((color) => ({ value: color, label: colorLabel(color), swatch: color })),
                ]}
                onChange={(color) =>
                  updateProp(dbId, prop.id, (current) => {
                    const { color: _old, ...rest } = current;
                    return color === 'accent' ? rest : { ...rest, color };
                  })
                }
              />
            </div>
          )}
          <div className="field-inline">
            <span>{t('database.numberFormat')}</span>
            <Select<NumberFormat>
              label={t('database.numberFormat')}
              value={prop.format ?? 'number'}
              options={NUMBER_FORMATS.map((format) => ({
                value: format,
                label: numberFormatLabel(format),
                detail: formatNumber(1234.5, { format }, dateLocale()),
              }))}
              onChange={(format) =>
                updateProp(dbId, prop.id, (current) => {
                  const { format: _old, ...rest } = current;
                  return format === 'number' ? rest : { ...rest, format };
                })
              }
            />
          </div>
          <div className="field-inline">
            <span>{t('database.decimals')}</span>
            <Select<string>
              label={t('database.decimals')}
              value={prop.decimals === undefined ? 'auto' : String(prop.decimals)}
              options={[
                { value: 'auto', label: t('database.decimalsAuto') },
                ...Array.from({ length: MAX_DECIMALS + 1 }, (_, places) => ({
                  value: String(places),
                  label: String(places),
                })),
              ]}
              onChange={(places) =>
                updateProp(dbId, prop.id, (current) => {
                  const { decimals: _old, ...rest } = current;
                  return places === 'auto' ? rest : { ...rest, decimals: Number(places) };
                })
              }
            />
          </div>
        </div>
      )}
      {prop.type === 'text' && (
        <label className="field-inline">
          <span>{t('database.wrapText')}</span>
          <Switch
            label={t('database.wrapText')}
            checked={prop.wrap === true}
            onChange={(wrap) =>
              updateProp(dbId, prop.id, (current) => {
                const { wrap: _old, ...rest } = current;
                return wrap ? { ...rest, wrap: true } : rest;
              })
            }
          />
        </label>
      )}
      {prop.type === 'uniqueId' && <UniqueIdFields dbId={dbId} prop={prop} />}
      {isRowTime(prop.type) && (
        <p className="muted small">
          {t(prop.type === 'createdTime' ? 'database.createdTimeHint' : 'database.editedTimeHint')}
        </p>
      )}
      {locked.length > 0 && (
        <p className="muted small">
          {tp('database.lockedTimes', locked.length)}{' '}
          <button
            type="button"
            className="link-button"
            onClick={() =>
              runAll(
                locked.map<Command>((row) => ({
                  type: 'page.setProperties',
                  id: row.id,
                  now: Date.now(),
                  values: { [prop.id]: null },
                })),
              )
            }
          >
            {t('database.unlockTimes')}
          </button>
        </p>
      )}
      {prop.type === 'date' && <DateSettings dbId={dbId} prop={prop} />}
      {prop.type === 'button' && (
        <div className="field">
          <span>{t('buttons.steps')}</span>
          <ButtonEditor
            key={prop.id}
            button={prop.button}
            dbId={dbId}
            database={database}
            block={false}
            labelPlaceholder={prop.name}
            onSave={(button) => {
              const saved = updateDatabase(dbId, (current) => ({
                ...current,
                properties: current.properties.map((item) =>
                  item.id === prop.id ? { ...item, button } : item,
                ),
              }));
              if (saved) toast(t('buttons.saved'));
            }}
          />
        </div>
      )}
      {prop.type === 'formula' && <FormulaField dbId={dbId} prop={prop} database={database} />}
      {prop.type === 'formula' && (
        <>
          <label className="field-inline">
            <span>{t('database.notifyMe')}</span>
            <Switch
              label={t('database.notifyMe')}
              checked={prop.notify === true}
              onChange={(notify) =>
                updateProp(dbId, prop.id, (current) => {
                  const { notify: _old, notifyWhen: _when, ...rest } = current;
                  return notify
                    ? {
                        ...rest,
                        notify: true,
                        ...(current.notifyWhen ? { notifyWhen: current.notifyWhen } : {}),
                      }
                    : rest;
                })
              }
            />
          </label>
          {prop.notify && (
            <label className="field">
              <span>{t('database.notifyWhen')}</span>
              <DraftInput
                type="text"
                label={t('database.notifyWhen')}
                value={prop.notifyWhen ?? ''}
                editable
                placeholder={t('database.notifyWhenPlaceholder')}
                onCommit={(text) =>
                  updateProp(dbId, prop.id, (current) => {
                    const { notifyWhen: _old, ...rest } = current;
                    return text.trim() ? { ...rest, notifyWhen: text.trim() } : rest;
                  })
                }
              />
            </label>
          )}
        </>
      )}
      {prop.type === 'relation' && <RelationTarget dbId={dbId} prop={prop} />}
      {prop.type === 'relation' && prop.relation && <TwoWay dbId={dbId} prop={prop} />}
      {prop.type === 'relation' && (
        <RelationLimit
          limit={prop.limit}
          onChange={(limit) =>
            updateProp(dbId, prop.id, (current) => {
              const { limit: _old, ...rest } = current;
              return limit ? { ...rest, limit } : rest;
            })
          }
        />
      )}
      {prop.type === 'relation' && prop.relation && <RelationShowProps dbId={dbId} prop={prop} />}
      {hasOptions(prop.type) && prop.options.length > 1 && (
        <div className="db-option-tools">
          <label className="checkbox-row">
            <input
              type="checkbox"
              aria-label={t('database.pickAllOptions')}
              checked={pickedOptions.length === prop.options.length}
              ref={(box) => {
                if (box)
                  box.indeterminate = pickedOptions.length > 0 && pickedOptions.length < prop.options.length;
              }}
              onChange={(event) =>
                setPicked(event.target.checked ? prop.options.map((option) => option.id) : [])
              }
            />{' '}
            {pickedOptions.length
              ? tp('database.colourOptions', pickedOptions.length)
              : t('database.pickAllOptions')}
          </label>
          {pickedOptions.length > 0 && (
            <div className="db-color-swatches" role="group" aria-label={t('editor.colour')}>
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="db-color-swatch"
                  aria-label={colorLabel(color)}
                  title={colorLabel(color)}
                  onClick={() =>
                    updateProp(dbId, prop.id, (current) => ({
                      ...current,
                      options: current.options.map((option) =>
                        pickedOptions.includes(option.id) ? { ...option, color } : option,
                      ),
                    }))
                  }
                >
                  <span className="menu-swatch" style={{ background: `var(--c-${color}-text)` }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {(prop.type === 'select' || prop.type === 'multiSelect') && (
        <ul className="db-prop-list db-option-list">
          {prop.options.map((option, index) => (
            <OptionRow
              key={option.id}
              dbId={dbId}
              propId={prop.id}
              option={option}
              dragging={dragging}
              over={over}
              setDragging={setDragging}
              setOver={setOver}
              onDrop={(id) => moveOption(id, index)}
              onStep={(by) => moveOption(option.id, index + by)}
              picked={pickedOptions.includes(option.id)}
              onPick={() => pick(option.id)}
            />
          ))}
        </ul>
      )}
      {prop.type === 'status' && (
        <ul className="db-prop-list db-option-list">
          {/* one flat list, so an option moved into another stage with the arrow keys keeps its focus */}
          {STATUS_GROUPS.flatMap((group) => {
            const options = prop.options.filter((option) => optionGroup(option) === group);
            const heading = `stage-${group}`;
            return [
              // an option dropped on a stage's name goes first in that stage
              <li
                key={heading}
                className={`option-stage${over === heading && dragging ? ' is-over' : ''}`}
                onDragOver={(event) => {
                  if (!dragging) return;
                  event.preventDefault();
                  setOver(heading);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging)
                    moveStatus((all) => placeStatusOption(all, dragging, options[0]?.id ?? null, group));
                  setDragging(null);
                  setOver(null);
                }}
              >
                {statusGroupLabel(group)}
                {options.length === 0 && <span className="muted"> · {t('database.statusEmptyStage')}</span>}
              </li>,
              ...options.map((option) => (
                <OptionRow
                  key={option.id}
                  dbId={dbId}
                  propId={prop.id}
                  option={option}
                  dragging={dragging}
                  over={over}
                  setDragging={setDragging}
                  setOver={setOver}
                  onDrop={(id) => moveStatus((all) => dropStatusOption(all, id, option.id, group))}
                  onStep={(by) => moveStatus((all) => stepStatusOption(all, option.id, by))}
                  picked={pickedOptions.includes(option.id)}
                  onPick={() => pick(option.id)}
                />
              )),
            ];
          })}
        </ul>
      )}
      <div className="popover-actions">
        {view && (
          <>
            <button
              type="button"
              className="button small"
              onClick={() => {
                updateView(dbId, view!.id, (current) => ({
                  ...current,
                  sorts: sortedBy(current.sorts, prop.id, 'asc'),
                }));
                onClose();
              }}
            >
              {prop.type === 'date' || isRowTime(prop.type)
                ? t('database.sortOldNew')
                : t('database.sortAscending')}
            </button>
            {(prop.type === 'date' || isRowTime(prop.type)) && (
              <button
                type="button"
                className="button small"
                onClick={() => {
                  updateView(dbId, view!.id, (current) => ({
                    ...current,
                    sorts: sortedBy(current.sorts, prop.id, 'desc'),
                  }));
                  onClose();
                }}
              >
                {t('database.sortNewOld')}
              </button>
            )}
            <button
              type="button"
              className="button small"
              onClick={() => {
                updateView(dbId, view!.id, (current) => ({
                  ...current,
                  hidden: [...current.hidden, prop.id],
                }));
                onClose();
              }}
            >
              <EyeOff size={13} /> {t('database.hide')}
            </button>
          </>
        )}
        <button
          type="button"
          className="button small danger"
          onClick={() => {
            // the other half of a two-way pair stays as a plain relation rather than pointing at nothing
            if (prop.type === 'relation' && prop.relation && prop.backProp && prop.backProp !== prop.id)
              unlinkBack(prop.relation, prop.backProp);
            updateDatabase(dbId, (current) => withoutProperty(current, prop.id));
            onClose();
          }}
        >
          <Trash2 size={13} /> {t('common.delete')}
        </button>
      </div>
    </Popover>
  );
}

// one option of a select or a status in its settings: a handle to drag it or move it with the arrow keys, its
// name, its colour and a way to delete it
function OptionRow({
  dbId,
  propId,
  option,
  dragging,
  over,
  setDragging,
  setOver,
  onDrop,
  onStep,
  picked,
  onPick,
}: {
  dbId: PageId;
  propId: string;
  option: SelectOption;
  dragging: string | null;
  over: string | null;
  setDragging: (id: string | null) => void;
  setOver: (id: string | null) => void;
  onDrop: (id: string) => void;
  onStep: (by: -1 | 1) => void;
  picked: boolean;
  onPick: () => void;
}) {
  return (
    <li
      className={`${dragging === option.id ? 'is-dragging' : ''}${over === option.id && dragging !== option.id ? ' is-over' : ''}`}
      onDragOver={(event) => {
        if (!dragging) return;
        event.preventDefault();
        setOver(option.id);
      }}
      onDrop={(event) => {
        event.preventDefault();
        if (dragging) onDrop(dragging);
        setDragging(null);
        setOver(null);
      }}
    >
      <button
        type="button"
        className="icon-button tiny drag-grip"
        draggable
        aria-label={t('database.moveOptionAria', { name: option.name })}
        title={t('database.moveOptionHint')}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', option.id);
          setDragging(option.id);
        }}
        onDragEnd={() => {
          setDragging(null);
          setOver(null);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          onStep(event.key === 'ArrowUp' ? -1 : 1);
        }}
      >
        <GripVertical size={13} />
      </button>
      <input
        type="checkbox"
        aria-label={t('database.pickOption', { name: option.name })}
        checked={picked}
        onChange={onPick}
      />
      <DraftInput
        type="text"
        label={t('database.optionName')}
        className="text-input small"
        value={option.name}
        editable
        onCommit={(name) =>
          name.trim() &&
          updateProp(dbId, propId, (current) => ({
            ...current,
            options: current.options.map((item) =>
              item.id === option.id ? { ...item, name: name.trim() } : item,
            ),
          }))
        }
      />
      <Select<ColorName>
        label={t('editor.colour')}
        value={option.color}
        options={COLORS.map((color) => ({ value: color, label: colorLabel(color), swatch: color }))}
        onChange={(color) =>
          updateProp(dbId, propId, (current) => ({
            ...current,
            options: current.options.map((item) => (item.id === option.id ? { ...item, color } : item)),
          }))
        }
      />
      <button
        type="button"
        className="icon-button tiny"
        aria-label={t('database.deleteOptionAria', { name: option.name })}
        onClick={() =>
          updateProp(dbId, propId, (current) => ({
            ...current,
            options: current.options.filter((item) => item.id !== option.id),
          }))
        }
      >
        <X size={13} />
      </button>
    </li>
  );
}

// the formula language's functions, by their names in formulas, which stay the same in every language
const FORMULA_FUNCTIONS = FORMULA_NAMES.join(', ');

// which pages a relation picks from: any page, or the rows of one database, this one or another
function RelationTarget({ dbId, prop }: { dbId: PageId; prop: PropDef }) {
  const state = useWorkspace();
  return (
    <label className="field">
      <span>{t('database.relationTo')}</span>
      <Select<string>
        label={t('database.relationTo')}
        value={prop.relation ?? ''}
        options={relationTargets(state, dbId)}
        onChange={(relation) => {
          // another database to link to leaves the old two-way pair behind, and the properties it showed
          if (prop.backProp && prop.relation && prop.backProp !== prop.id)
            unlinkBack(prop.relation, prop.backProp);
          updateProp(dbId, prop.id, (current) => {
            const { relation: _old, backProp: _back, showProps: _shown, ...rest } = current;
            return relation ? { ...rest, relation } : rest;
          });
        }}
      />
    </label>
  );
}

// whether a relation shows up in the database it links to as well, and for a relation of a database to itself,
// whether that is the same property both ways or a second one, like next and previous
function TwoWay({ dbId, prop }: { dbId: PageId; prop: PropDef }) {
  const state = useWorkspace();
  const target = prop.relation ? state.pages[prop.relation] : undefined;
  if (!target?.database) return null;
  const back = target.database.properties.find((item) => item.id === prop.backProp);
  const self = target.id === dbId;
  return (
    <>
      <label className="field-inline">
        <span>
          {back && !(self && back.id === prop.id)
            ? t('database.twoWayOn', { database: displayTitle(target), name: back.name })
            : t('database.twoWay', { database: displayTitle(target) })}
        </span>
        <Switch
          label={t('database.twoWay', { database: displayTitle(target) })}
          checked={!!back}
          onChange={(on) => (on ? makeTwoWay(dbId, prop.id) : stopTwoWay(dbId, prop.id))}
        />
      </label>
      {self && back && (
        <SelfTwoWay
          separate={back.id !== prop.id}
          onChange={(separate) => makeTwoWay(dbId, prop.id, separate)}
        />
      )}
    </>
  );
}

// which properties of the linked rows show in the cell next to each one's name
function RelationShowProps({ dbId, prop }: { dbId: PageId; prop: PropDef }) {
  const state = useWorkspace();
  const target = prop.relation ? state.pages[prop.relation]?.database : undefined;
  const choices = target?.properties.filter((item) => item.type !== 'button') ?? [];
  if (!choices.length) return null;
  const shown = new Set(prop.showProps ?? []);
  return (
    <div className="field">
      <span>{t('database.relationShowProps')}</span>
      <ul className="relation-list relation-show-list">
        {choices.map((item) => {
          const on = shown.has(item.id);
          return (
            <li key={item.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                className={`relation-option${on ? ' is-on' : ''}`}
                onClick={() =>
                  updateProp(dbId, prop.id, (current) => {
                    const { showProps: old = [], ...rest } = current;
                    const next = on ? old.filter((id) => id !== item.id) : [...old, item.id];
                    return next.length ? { ...rest, showProps: next } : rest;
                  })
                }
              >
                <span>{item.name}</span>
                {on && <Check size={13} />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const FORMULA_EXAMPLES = [
  'prop("Price") * prop("Count")',
  'rollup("Tasks", "Done", "percentChecked")',
  'rollup("Tasks", "Status", "percentComplete")',
  'if(prop("Done"), "✅", "⏳")',
  'dateBetween(prop("Due"), today(), "days")',
  'concat(prop("Name"), " · ", prop("Status"))',
  'prop("Tags").filter(current != "Old").length()',
  'prop("Tasks").map(current.prop("Hours")).sum()',
  'style(prop("Name"), "b", prop("Done") ? "green" : "red")',
  'link("Map", "https://www.openstreetmap.org/search?query=" + prop("City"))',
  'formatDate(prop("Due"), "ddd, MMM D")',
];

// the expression a formula property runs, checked against the first row as you type
function FormulaField({ dbId, prop, database }: { dbId: PageId; prop: PropDef; database: DatabaseDef }) {
  const [draft, setDraft] = useState(prop.formula ?? '');
  const state = useWorkspace();
  const sample = rowsOf(state, dbId)[0];
  const preview = sample ? formulaResult(sample, { ...prop, formula: draft }, database) : null;
  const save = () => {
    if (draft !== (prop.formula ?? ''))
      updateProp(dbId, prop.id, (current) => ({ ...current, formula: draft }));
  };
  return (
    <div className="field formula-field">
      <span>{propLabel('formula')}</span>
      <textarea
        className="text-input small formula-input"
        spellCheck={false}
        value={draft}
        placeholder='prop("Price") * prop("Count")'
        aria-label={propLabel('formula')}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            save();
          }
        }}
      />
      {preview?.error ? (
        <span className="formula-error">{preview.error}</span>
      ) : preview && draft.trim() ? (
        <span className="muted small">
          {tr('database.firstRow', {
            value:
              typeof preview.value === 'boolean' ? (
                <FormulaCheck checked={preview.value} label={prop.name} />
              ) : preview.runs ? (
                <span className="formula-preview">
                  <FormulaWords runs={preview.runs} />
                </span>
              ) : (
                <strong>{formulaText(prop, preview.value) || t('database.emptyValue')}</strong>
              ),
          })}
        </span>
      ) : null}
      <details className="formula-help">
        <summary>{t('database.howFormulasWork')}</summary>
        <p className="muted small">
          {tr('database.formulaHelp', {
            prop: <code>prop("Name")</code>,
            maths: <code>+ - * / ^</code>,
            compare: <code>&gt; == !=</code>,
            and: <code>and</code>,
            or: <code>or</code>,
            not: <code>not</code>,
            functions: FORMULA_FUNCTIONS,
          })}
        </p>
        <ul className="formula-examples">
          {FORMULA_EXAMPLES.map((example) => (
            <li key={example}>
              <button type="button" className="link-button" onClick={() => setDraft(example)}>
                <code>{example}</code>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// the prefix a unique id shows before its number, and the number the next row gets, which can only go up so
// no number is ever given twice
function UniqueIdFields({ dbId, prop }: { dbId: PageId; prop: PropDef }) {
  const state = useWorkspace();
  const next = nextUniqueId(state.pages, dbId, prop);
  return (
    <>
      <label className="field-inline">
        <span>{t('database.idPrefix')}</span>
        <DraftInput
          type="text"
          label={t('database.idPrefix')}
          placeholder={t('database.idPrefixPlaceholder')}
          className="text-input small"
          value={prop.prefix ?? ''}
          editable
          onCommit={(text) =>
            updateProp(dbId, prop.id, (current) => {
              const { prefix: _old, ...rest } = current;
              const prefix = cleanPrefix(text);
              return prefix ? { ...rest, prefix } : rest;
            })
          }
        />
      </label>
      <label className="field-inline">
        <span>{t('database.idNext')}</span>
        <DraftInput
          type="number"
          label={t('database.idNext')}
          className="text-input small"
          value={String(next)}
          editable
          onCommit={(text) => {
            const number = Number(text);
            if (!Number.isInteger(number) || number < next || number > MAX_UNIQUE_ID) {
              toast(t('database.idNextTooLow', { number: String(next) }), { tone: 'error' });
              return;
            }
            updateProp(dbId, prop.id, (current) => ({ ...current, nextNumber: number }));
          }}
        />
      </label>
      <p className="muted small">{t('database.idHint', { example: formatUniqueId(prop, next) })}</p>
    </>
  );
}
