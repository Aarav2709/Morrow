import { X } from 'lucide-react';
import { filterNeedsValue, filterOpsFor, propType, TITLE_PROP } from '../../../core/database';
import {
  formatRelativeDays,
  parseRelativeDays,
  RELATIVE_UNITS,
  RELATIVE_WAYS,
  type RelativeDays,
} from '../../../core/dates';
import type { DatabaseDef, FilterOp, FilterRule, PropValue } from '../../../core/model';
import { hasOptions, isRowTime, STATUS_GROUPS } from '../../../core/model';
import { groupValueOf, orderedOptions } from '../../../core/status';
import { t } from '../../i18n';
import { filterLabel, statusGroupLabel } from '../../i18n/labels';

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

// one condition on a row, a property, how it is tested and what against, used by a view's filters and by its
// colour rules
export function FilterRuleEditor({
  database,
  rule,
  onChange,
  onRemove,
  removeLabel,
}: {
  database: DatabaseDef;
  rule: FilterRule;
  onChange: (patch: Partial<FilterRule>) => void;
  onRemove: () => void;
  removeLabel: string;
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
  return (
    <div className={`db-rule${rule.op === 'relative' || rule.op === 'between' ? ' is-long' : ''}`}>
      <select
        className="text-input small"
        aria-label={t('database.property')}
        value={rule.prop}
        onChange={(event) => {
          const nextType = propType(database, event.target.value) ?? 'text';
          onChange({
            prop: event.target.value,
            op: filterOpsFor(nextType === 'title' ? 'text' : nextType)[0]!,
            value: null,
          });
        }}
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
            ...(op === 'relative'
              ? { value: formatRelativeDays({ way: 'past', count: 1, unit: 'week' }) }
              : op === 'between'
                ? { value: [String(day ?? ''), ''] }
                : { value: day }),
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
        (prop && hasOptions(prop.type) ? (
          <select
            className="text-input small"
            aria-label={t('database.value')}
            value={String(rule.value ?? '')}
            onChange={(event) => onChange({ value: event.target.value || null })}
          >
            <option value="">{t('database.choose')}</option>
            {/* a status can be filtered by a whole stage as well as by one option */}
            {prop.type === 'status' &&
              STATUS_GROUPS.map((group) => (
                <option key={group} value={groupValueOf(group)}>
                  {t('database.statusAnyIn', { stage: statusGroupLabel(group) })}
                </option>
              ))}
            {orderedOptions(prop).map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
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
            onChange={(event) =>
              onChange({
                value:
                  valueType === 'number' && event.target.value
                    ? Number(event.target.value)
                    : event.target.value,
              })
            }
          />
        ))}
      <button type="button" className="icon-button tiny" aria-label={removeLabel} onClick={onRemove}>
        <X size={13} />
      </button>
    </div>
  );
}
