import { THIS_PAGE, TODAY } from '../../../core/automations';
import type {
  Automation,
  AutomationAction,
  AutomationTrigger,
  AutomationValue,
} from '../../../core/automations';
import { TITLE_PROP } from '../../../core/database';
import { validContact } from '../../../core/contact';
import { STATUS_GROUPS } from '../../../core/model';
import type { DatabaseDef, FilterRule, PageId, PropDef, PropType } from '../../../core/model';
import { placeValue } from '../../../core/place';
import { groupValueOf, orderedOptions } from '../../../core/status';

// an automation while it is being made or changed in the automations panel, every value as the user picks or
// types it, turned into the automation itself once it is whole

// picked for a value typed in, a formula worked out from the row, and a property left empty
export const TYPED = '';
export const FORMULA = '=';
export const EMPTY = '__empty';

// the properties an automation sets, and the ones it watches for a value
export const SETTABLE: ReadonlySet<PropType> = new Set<PropType>([
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
  'relation',
  'email',
  'phone',
  'place',
]);
export const WATCHABLE: ReadonlySet<PropType> = new Set<PropType>([
  'select',
  'multiSelect',
  'status',
  'checkbox',
]);

export interface ValueDraft {
  key: string;
  // a property id, or TITLE_PROP for the title of a page added
  prop: string;
  // one of choicesFor, or TYPED when text holds the value
  choice: string;
  // the value typed, or the formula when choice is FORMULA
  text: string;
}

export interface ActionDraft {
  key: string;
  kind: AutomationAction['kind'];
  database: PageId;
  // the relation of the row whose pages an edit changes, empty for every page the filters let through
  via: string;
  filters: FilterRule[];
  values: ValueDraft[];
}

export interface AutomationDraft {
  id: string;
  trigger: AutomationTrigger['kind'];
  prop: string;
  value: string;
  actions: ActionDraft[];
}

// the values that can be picked for a property, rather than typed. none for one that is only typed. the page
// that set the automation off is offered only to a relation that can link it, one to source, the database the
// automation belongs to, or to any page
export function choicesFor(prop: PropDef | undefined, forSetting: boolean, source?: PageId): string[] {
  if (!prop) return [];
  switch (prop.type) {
    case 'select':
    case 'multiSelect':
      return [...prop.options.map((option) => option.id), ...(forSetting ? [EMPTY, FORMULA] : [])];
    // a status can be watched for, or set to, a whole stage as well as one option of it
    case 'status':
      return [
        ...STATUS_GROUPS.map(groupValueOf),
        ...orderedOptions(prop).map((option) => option.id),
        ...(forSetting ? [EMPTY, FORMULA] : []),
      ];
    case 'checkbox':
      return ['true', 'false', ...(forSetting ? [FORMULA] : [])];
    case 'date':
      return forSetting ? [TODAY, TYPED, EMPTY, FORMULA] : [];
    case 'relation': {
      if (!forSetting) return [];
      const linkable = source === undefined || !prop.relation || prop.relation === source;
      return linkable ? [THIS_PAGE, EMPTY, FORMULA] : [EMPTY, FORMULA];
    }
    default:
      return [];
  }
}

export function valueDraft(
  key: string,
  propId: string,
  prop: PropDef | undefined,
  entry?: AutomationValue,
  source?: PageId,
): ValueDraft {
  const choices = choicesFor(prop, true, source);
  const base = { key, prop: propId };
  if (!entry) return { ...base, choice: choices[0] ?? TYPED, text: '' };
  if (entry.formula)
    return choices.includes(FORMULA)
      ? { ...base, choice: FORMULA, text: entry.formula }
      : { ...base, choice: TYPED, text: `= ${entry.formula}` };
  const { value } = entry;
  if (value === null || (Array.isArray(value) && value.length === 0))
    return { ...base, choice: choices.includes(EMPTY) ? EMPTY : TYPED, text: '' };
  if (prop?.type === 'relation' && value !== THIS_PAGE) {
    // pages named in the file are kept as a formula that gives their names
    const names = Array.isArray(value) ? value.join(', ') : String(value);
    return { ...base, choice: FORMULA, text: JSON.stringify(names) };
  }
  const first = Array.isArray(value) ? value[0]! : String(value);
  return choices.includes(first) && first !== TYPED
    ? { ...base, choice: first, text: '' }
    : { ...base, choice: TYPED, text: first };
}

// the value a draft stands for, null while it is not one the property can hold
export function draftValue(prop: PropDef | undefined, draft: ValueDraft): AutomationValue | null {
  if (draft.choice === FORMULA) return draft.text.trim() ? { value: null, formula: draft.text.trim() } : null;
  if (draft.choice === EMPTY) return { value: null };
  if (draft.choice !== TYPED) {
    if (prop?.type === 'checkbox') return { value: draft.choice === 'true' };
    return { value: draft.choice };
  }
  const text = draft.text.trim();
  // = before what is typed makes it a formula
  if (text.startsWith('=')) {
    const formula = text.slice(1).trim();
    return formula ? { value: null, formula } : null;
  }
  if (prop?.type === 'number') {
    if (!text) return { value: null };
    const number = Number(text);
    return Number.isFinite(number) ? { value: number } : null;
  }
  if (prop?.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { value: text } : null;
  if (prop?.type === 'email' || prop?.type === 'phone')
    return validContact(prop.type, text) ? { value: text } : null;
  if (prop?.type === 'place') return { value: placeValue(text, null) };
  return { value: draft.text };
}

const propIn = (database: DatabaseDef | null | undefined, id: string) =>
  database?.properties.find((prop) => prop.id === id);

export function newDraft(newId: () => string): AutomationDraft {
  return {
    id: newId(),
    trigger: 'added',
    prop: '',
    value: '',
    actions: [actionDraft(newId, 'set', '')],
  };
}

export function actionDraft(newId: () => string, kind: ActionDraft['kind'], database: PageId): ActionDraft {
  return { key: newId(), kind, database, via: '', filters: [], values: [] };
}

export function toDraft(
  automation: Automation,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
  newId: () => string,
): AutomationDraft {
  const { trigger } = automation;
  return {
    id: automation.id,
    trigger: trigger.kind,
    prop: trigger.kind === 'added' ? '' : trigger.prop,
    value: trigger.kind === 'value' ? String(trigger.value) : '',
    actions: automation.actions.map((action) => toActionDraft(action, database, databaseOf, newId)),
  };
}

// one action as it is changed, by an automation or a button
export function toActionDraft(
  action: AutomationAction,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
  newId: () => string,
): ActionDraft {
  const target = action.kind === 'set' ? database : databaseOf(action.database);
  return {
    key: newId(),
    kind: action.kind,
    database: action.kind === 'set' ? '' : action.database,
    via: action.kind === 'edit' ? (action.via ?? '') : '',
    filters: action.kind === 'edit' ? (action.filters ?? []) : [],
    values: Object.entries(action.values).map(([propId, entry]) =>
      valueDraft(newId(), propId, propIn(target, propId), entry),
    ),
  };
}

// the automation a draft makes, null while a part of it is still missing or not a value its property holds
export function fromDraft(
  draft: AutomationDraft,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
): Automation | null {
  let trigger: AutomationTrigger;
  if (draft.trigger === 'added') trigger = { kind: 'added' };
  else {
    const prop = propIn(database, draft.prop);
    if (!prop) return null;
    if (draft.trigger === 'edited') trigger = { kind: 'edited', prop: prop.id };
    else {
      if (!choicesFor(prop, false).includes(draft.value)) return null;
      trigger = {
        kind: 'value',
        prop: prop.id,
        value: prop.type === 'checkbox' ? draft.value === 'true' : draft.value,
      };
    }
  }
  const actions: AutomationAction[] = [];
  for (const draftAction of draft.actions) {
    const action = fromActionDraft(draftAction, database, databaseOf);
    if (!action) return null;
    actions.push(action);
  }
  return actions.length ? { id: draft.id, trigger, actions } : null;
}

// the action a draft makes, null while a part of it is still missing
export function fromActionDraft(
  action: ActionDraft,
  database: DatabaseDef,
  databaseOf: (id: PageId) => DatabaseDef | null,
): AutomationAction | null {
  const target = action.kind === 'set' ? database : databaseOf(action.database);
  if (!target) return null;
  const values: Record<string, AutomationValue> = {};
  for (const item of action.values) {
    const prop = propIn(target, item.prop);
    if (!prop && !(item.prop === TITLE_PROP && action.kind === 'add')) return null;
    const value = draftValue(prop, item);
    if (!value) return null;
    values[item.prop] = value;
  }
  if (action.kind === 'set') return action.values.length ? { kind: 'set', values } : null;
  if (action.kind === 'add') return { kind: 'add', database: action.database, values };
  if (!action.values.length) return null;
  const filters = action.filters.filter(
    (rule) => target.properties.some((prop) => prop.id === rule.prop) || rule.prop === TITLE_PROP,
  );
  return {
    kind: 'edit',
    database: action.database,
    ...(action.via ? { via: action.via } : filters.length ? { filters } : {}),
    values,
  };
}
