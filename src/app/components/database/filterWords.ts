// what a view's filter or sort says on its button, such as Stage: Doing or Done
import {
  CREATED_PROP,
  filterNeedsValue,
  formatValue,
  propType,
  TITLE_PROP,
  UPDATED_PROP,
  waitsForValue,
} from '../../../core/database';
import { parseRelativeDays } from '../../../core/dates';
import { hasOptions, isFilterGroup, isRowTime } from '../../../core/model';
import type {
  DatabaseDef,
  FilterNode,
  FilterOp,
  FilterRule,
  PropDef,
  PropType,
  PropValue,
} from '../../../core/model';
import { statusGroupFromValue } from '../../../core/status';
import { describeDateValue } from '../../dateValues';
import { dateLocale, t } from '../../i18n';
import { filterLabel, statusGroupLabel } from '../../i18n/labels';

export function propName(database: DatabaseDef, id: string): string {
  if (id === TITLE_PROP) return database.titleName || t('database.name');
  if (id === CREATED_PROP) return t('database.created');
  if (id === UPDATED_PROP) return t('database.edited');
  return database.properties.find((prop) => prop.id === id)?.name ?? '';
}

function valueWords(prop: PropDef | undefined, type: PropType | 'title' | null, value: PropValue): string {
  if (prop && hasOptions(prop.type)) {
    const names = [value].flat().flatMap((id) => {
      const stage = statusGroupFromValue(id);
      if (stage) return [statusGroupLabel(stage)];
      const option = prop.options.find((item) => item.id === id);
      return option ? [option.name] : [];
    });
    return new Intl.ListFormat(dateLocale(), { type: 'disjunction' }).format(names);
  }
  // a day is written the way its property writes one
  if (typeof value === 'string' && prop && (type === 'date' || isRowTime(prop.type)))
    return describeDateValue(prop, value);
  return formatValue(prop, value, dateLocale());
}

// a stretch counted from today, 2 weeks ago to today, in the words of the language
function relativeWords(value: PropValue): string {
  const days = parseRelativeDays(value);
  if (!days) return '';
  const { way, count, unit } = days;
  const near = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' });
  if (way === 'this') return near.format(0, unit);
  const far = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'always' }).format(
    way === 'past' ? -count : count,
    unit,
  );
  const today = near.format(0, 'day');
  return way === 'past' ? `${far} – ${today}` : `${today} – ${far}`;
}

// what a filter asks for after its property's name, nothing while that is still to be picked
export function describeFilter(rule: FilterRule, database: DatabaseDef): string {
  if (waitsForValue(rule)) return '';
  const prop = database.properties.find((item) => item.id === rule.prop);
  const type = propType(database, rule.prop);
  const { op, value } = rule;
  const says = (condition: FilterOp) => filterLabel(condition, type ?? undefined);
  if (!filterNeedsValue(op)) return says(op);
  if (op === 'relative') return relativeWords(value);
  if (op === 'between')
    return [value]
      .flat()
      .map((day) => valueWords(prop, type, day))
      .join(' – ');
  // with nothing to compare with it goes by whether the row has a value
  if (value === null || value === '') return says(op === 'is' ? 'empty' : 'notEmpty');
  const words = valueWords(prop, type, value);
  return op === 'is' ? words : `${says(op)} ${words}`;
}

// the conditions of a group in one line, the groups in it in brackets
export function describeFilters(filters: FilterNode[], match: 'all' | 'any', database: DatabaseDef): string {
  const joint = t(match === 'any' ? 'database.filterOr' : 'database.filterAnd').toLowerCase();
  return filters
    .map((node) =>
      isFilterGroup(node)
        ? `(${describeFilters(node.rules, node.match, database)})`
        : [propName(database, node.prop), describeFilter(node, database)].filter(Boolean).join(': '),
    )
    .join(` ${joint} `);
}
