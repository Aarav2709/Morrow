import { X } from 'lucide-react';
import { filterNeedsValue, filterOpsFor, propType, TITLE_PROP } from '../../../core/database';
import type { DatabaseDef, FilterOp, FilterRule } from '../../../core/model';
import { hasOptions, isRowTime, STATUS_GROUPS } from '../../../core/model';
import { groupValueOf, orderedOptions } from '../../../core/status';
import { t } from '../../i18n';
import { filterLabel, statusGroupLabel } from '../../i18n/labels';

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
    <div className="db-rule">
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
        onChange={(event) => onChange({ op: event.target.value as FilterOp })}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {filterLabel(op, type)}
          </option>
        ))}
      </select>
      {filterNeedsValue(rule.op) &&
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
