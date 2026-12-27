import { ChevronsUpDown, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { filterNeedsValue, filterOpsFor, propType, TITLE_PROP } from '../../../core/database';
import {
  formatRelativeDays,
  parseRelativeDays,
  RELATIVE_UNITS,
  RELATIVE_WAYS,
  type RelativeDays,
} from '../../../core/dates';
import type { DatabaseDef, FilterOp, FilterRule, PropDef, PropValue } from '../../../core/model';
import { hasOptions, isRowTime, STATUS_GROUPS } from '../../../core/model';
import { groupValueOf, optionGroup, orderedOptions } from '../../../core/status';
import { t } from '../../i18n';
import { filterLabel, statusGroupLabel } from '../../i18n/labels';
import { Popover } from '../Popover';
import { describeFilter } from './filterWords';
import { Chip } from './PropertyValue';

// past, this or next, how many and of what
function RelativeInputs({ value, onChange }: { value: PropValue; onChange: (value: string) => void }) {
  const days = parseRelativeDays(value) ?? { way: 'past', count: 1, unit: 'week' };
  const change = (patch: Partial<RelativeDays>) => onChange(formatRelativeDays({ ...days, ...patch }));
  return (
    <>
      <select
        className="text-input small"
        aria-label={t('database.relativeWay')}
        value={days.way}
        onChange={(event) => change({ way: event.target.value as RelativeDays['way'] })}
      >
        {RELATIVE_WAYS.map((way) => (
          <option key={way} value={way}>
            {t(`database.relative.${way}`)}
          </option>
        ))}
      </select>
      {days.way !== 'this' && (
        <input
          className="text-input small db-rule-count"
          type="number"
          min={1}
          max={9999}
          aria-label={t('database.relativeCount')}
          value={days.count}
          onChange={(event) =>
            change({ count: Math.min(9999, Math.max(1, Math.round(Number(event.target.value)) || 1)) })
          }
        />
      )}
      <select
        className="text-input small"
        aria-label={t('database.relativeUnit')}
        value={days.unit}
        onChange={(event) => change({ unit: event.target.value as RelativeDays['unit'] })}
      >
        {RELATIVE_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {t(`database.relative.${unit}`)}
          </option>
        ))}
      </select>
    </>
  );
}

// a new condition on a property, which lets every row through until it has what it compares with
export function newCondition(database: DatabaseDef, prop: string): Pick<FilterRule, 'prop' | 'op' | 'value'> {
  const type = propType(database, prop) ?? 'text';
  const op = filterOpsFor(type === 'title' ? 'text' : type)[0]!;
  return { prop, op, value: filterNeedsValue(op) ? nothingFor(op) : null };
}

// what a condition compares with while that is still to be filled in. is and is not would go by whether the
// row has a value if they were left with none at all
const nothingFor = (op: FilterOp): PropValue => (op === 'is' || op === 'isNot' ? [] : '');

// the options a condition takes, any of which will do. a status can be tested for a whole stage as well
function OptionChecks({
  prop,
  picked,
  onChange,
}: {
  prop: PropDef;
  picked: string[];
  onChange: (picked: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const options = orderedOptions(prop);
  const wanted = query.trim().toLowerCase();
  const box = (id: string, name: ReactNode) => (
    <li key={id}>
      <label className="option-row">
        <input
          type="checkbox"
          checked={picked.includes(id)}
          onChange={(event) =>
            onChange(event.target.checked ? [...picked, id] : picked.filter((item) => item !== id))
          }
        />
        {name}
      </label>
    </li>
  );
  const shown = options.filter((option) => option.name.toLowerCase().includes(wanted));
  return (
    <>
      {options.length > 8 && (
        <input
          className="text-input small"
          placeholder={t('database.findOption')}
          aria-label={t('database.findOption')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <ul className="option-list">
        {prop.type === 'status'
          ? STATUS_GROUPS.flatMap((group) => [
              !wanted &&
                box(groupValueOf(group), t('database.statusAnyIn', { stage: statusGroupLabel(group) })),
              ...shown
                .filter((option) => optionGroup(option) === group)
                .map((option) => box(option.id, <Chip option={option} />)),
            ])
          : shown.map((option) => box(option.id, <Chip option={option} />))}
      </ul>
    </>
  );
}

function OptionsButton({
  database,
  rule,
  ...checks
}: {
  database: DatabaseDef;
  rule: FilterRule;
  prop: PropDef;
  picked: string[];
  onChange: (picked: string[]) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const names = checks.picked.length ? describeFilter({ ...rule, op: 'is' }, database) : '';
  return (
    <>
      <button
        type="button"
        className="select-button"
        aria-label={t('database.value')}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        <span className={names ? '' : 'select-placeholder'}>{names || t('database.choose')}</span>
        <ChevronsUpDown size={14} />
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          onClose={() => setAnchor(null)}
          label={t('database.chooseAria', { name: checks.prop.name })}
          className="option-picker"
        >
          <OptionChecks {...checks} />
        </Popover>
      )}
    </>
  );
}

// one condition on a row, a property, how it is tested and what against, used by a view's filters and by its
// colour rules
export function FilterRuleEditor({
  database,
  rule,
  onChange,
  onRemove,
  removeLabel,
  lead,
  spread,
}: {
  database: DatabaseDef;
  rule: FilterRule;
  onChange: (patch: Partial<FilterRule>) => void;
  onRemove?: () => void;
  removeLabel?: string;
  // what comes before it in its row
  lead?: ReactNode;
  // has its options listed under it rather than behind a button
  spread?: boolean;
}) {
  // a button holds no value to filter by
  const names = [
    { id: TITLE_PROP, name: database.titleName || t('database.name') },
    ...database.properties.filter((prop) => prop.type !== 'button'),
  ];
  const type = propType(database, rule.prop) ?? 'text';
  const prop = database.properties.find((candidate) => candidate.id === rule.prop);
  const ops = filterOpsFor(type === 'title' ? 'text' : type);
  // a rollup's value is typed as what it works out, a number or a day
  const valueType = prop?.type === 'rollup' && type !== 'title' ? type : prop?.type;
  const pick = prop &&
    hasOptions(prop.type) &&
    filterNeedsValue(rule.op) && {
      prop,
      picked: [rule.value ?? []].flat().map(String).filter(Boolean),
      onChange: (picked: string[]) => onChange({ value: picked }),
    };
  const row = (
    <div className={`db-rule${rule.op === 'relative' || rule.op === 'between' ? ' is-long' : ''}`}>
      {lead}
      <select
        className="text-input small"
        aria-label={t('database.property')}
        value={rule.prop}
        onChange={(event) => onChange(newCondition(database, event.target.value))}
      >
        {names.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <select
        className="text-input small"
        aria-label={t('database.condition')}
        value={rule.op}
        onChange={(event) => {
          const op = event.target.value as FilterOp;
          // a value goes along to a condition that can use it, one day to the first of two and back
          const kept = Array.isArray(rule.value) ? rule.value[0] || null : rule.value;
          const day = parseRelativeDays(kept) ? null : kept;
          onChange({
            op,
            value:
              op === 'relative'
                ? formatRelativeDays({ way: 'past', count: 1, unit: 'week' })
                : op === 'between'
                  ? [String(day ?? ''), '']
                  : prop && hasOptions(prop.type)
                    ? rule.value
                    : filterNeedsValue(op) && (day === null || day === '')
                      ? nothingFor(op)
                      : day,
          });
        }}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {filterLabel(op, type)}
          </option>
        ))}
      </select>
      {rule.op === 'relative' && (
        <RelativeInputs value={rule.value} onChange={(value) => onChange({ value })} />
      )}
      {rule.op === 'between' &&
        [0, 1].map((index) => {
          const days = Array.isArray(rule.value) ? rule.value : ['', ''];
          return (
            <input
              key={index}
              className="text-input small"
              type="date"
              aria-label={t(index === 0 ? 'database.betweenFrom' : 'database.betweenTo')}
              value={days[index] ?? ''}
              onChange={(event) =>
                onChange({
                  value:
                    index === 0 ? [event.target.value, days[1] ?? ''] : [days[0] ?? '', event.target.value],
                })
              }
            />
          );
        })}
      {filterNeedsValue(rule.op) &&
        rule.op !== 'relative' &&
        rule.op !== 'between' &&
        (pick ? (
          !spread && <OptionsButton database={database} rule={rule} {...pick} />
        ) : (
          <input
            className="text-input small"
            aria-label={t('database.value')}
            type={
              valueType === 'number'
                ? 'number'
                : valueType === 'date' || isRowTime(valueType)
                  ? 'date'
                  : 'text'
            }
            value={rule.value === null ? '' : String(rule.value)}
            onChange={({ target }) =>
              onChange({
                value:
                  target.value === ''
                    ? nothingFor(rule.op)
                    : valueType === 'number'
                      ? Number(target.value)
                      : target.value,
              })
            }
          />
        ))}
      {onRemove && (
        <button type="button" className="icon-button tiny" aria-label={removeLabel} onClick={onRemove}>
          <X size={13} />
        </button>
      )}
    </div>
  );
  if (!spread || !pick) return row;
  return (
    <>
      {row}
      <OptionChecks {...pick} />
    </>
  );
}
