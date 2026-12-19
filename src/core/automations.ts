// a database's automations: when a row's property comes to have a value, another of its properties is set,
// such as the date it was finished on when its status becomes Finished
import type { FormulaValue } from './formula';
import type { DatabaseDef, PropDef, PropValue } from './model';

export const TODAY = 'today';

export interface Automation {
  id: string;
  // the property watched, and the value that sets it off: an option of a select, true for a ticked checkbox
  when: { prop: string; value: PropValue };
  // the property set, and its new value, today's date for a date written as today. with a formula the value
  // is worked out from the row's other properties when it is set off, such as prop("Hours") * prop("Rate")
  then: { prop: string; value: PropValue; formula?: string };
}

// what a formula gave, as the kind of value the property it sets holds, undefined when it can't be one
export function formulaAs(prop: PropDef, value: FormulaValue): PropValue | undefined {
  if (value === null) return null;
  switch (prop.type) {
    case 'number': {
      const number = typeof value === 'number' ? value : Number(String(value).trim());
      return Number.isFinite(number) && String(value).trim() !== '' ? number : undefined;
    }
    case 'date': {
      const match = /^\d{4}-\d{2}-\d{2}/.exec(String(value));
      return match ? match[0] : undefined;
    }
    case 'checkbox':
      return value === true || value === 'true';
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
      return String(value);
    default:
      return undefined;
  }
}

function matches(value: PropValue | undefined, wanted: PropValue): boolean {
  if (value === undefined || value === null) return wanted === null || wanted === false;
  if (Array.isArray(value)) return typeof wanted === 'string' && value.includes(wanted);
  if (wanted === true) return value === true;
  return value === wanted;
}

// the values a row's automations set, from what its properties were and are now. only a change into the
// watched value sets one off, so editing other properties later leaves what it set alone
export function automationValues(
  database: DatabaseDef,
  before: Record<string, PropValue>,
  after: Record<string, PropValue>,
  today: string,
  // works a formula out for the row, the app hands this in since formulas need the whole workspace
  compute?: (formula: string) => FormulaValue,
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const automation of database.automations ?? []) {
    const { when, then } = automation;
    const target = database.properties.find((prop) => prop.id === then.prop);
    if (!target) continue;
    if (!matches(after[when.prop], when.value) || matches(before[when.prop], when.value)) continue;
    let value: PropValue | undefined = then.value === TODAY ? today : then.value;
    if (then.formula) {
      if (!compute) continue;
      value = formulaAs(target, compute(then.formula));
      if (value === undefined) continue;
    }
    if (after[then.prop] === value) continue;
    out[then.prop] = value;
  }
  return out;
}

export function normalizeAutomations(raw: unknown): Automation[] {
  if (!Array.isArray(raw)) return [];
  const value = (item: unknown): PropValue | undefined =>
    item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
      ? item
      : undefined;
  return raw.slice(0, 50).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    const when = record.when as Record<string, unknown> | undefined;
    const then = record.then as Record<string, unknown> | undefined;
    if (typeof record.id !== 'string' || !when || !then) return [];
    if (typeof when.prop !== 'string' || typeof then.prop !== 'string') return [];
    const whenValue = value(when.value);
    const formula =
      typeof then.formula === 'string' && then.formula.trim() ? then.formula.slice(0, 2000) : null;
    const thenValue = formula ? null : value(then.value);
    if (whenValue === undefined || thenValue === undefined) return [];
    return [
      {
        id: record.id,
        when: { prop: when.prop, value: whenValue },
        then: { prop: then.prop, value: thenValue, ...(formula ? { formula } : {}) },
      },
    ];
  });
}
