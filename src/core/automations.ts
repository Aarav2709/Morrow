// a database's automations: something happens to a row, it is added or one of its properties comes to have a
// value or is edited, and one action after another follows: properties of the row are set, a page is added to
// a database, or pages of a database are edited. any value can be worked out by a formula from the row
import { limitRelation } from './backRelations';
import type { Command } from './commands';
import { formulaResult, matchesFilter, rowsOf, TITLE_PROP } from './database';
import { formatDateValue, parseDateValue } from './dates';
import type { FormulaValue } from './formula';
import { displayTitle, FILTER_OPS, hasOptions, isAutomatic, MAX_TITLE_LENGTH, newPageMeta } from './model';
import type {
  DatabaseDef,
  FilterOp,
  FilterRule,
  PageId,
  PageMeta,
  PropDef,
  PropValue,
  WorkspaceState,
} from './model';
import { firstOptionOf, statusGroupFromValue, statusGroupOf } from './status';

export const TODAY = 'today';
// a relation set to this links the page that set the automation off
export const THIS_PAGE = '@this';
export const MAX_AUTOMATIONS = 50;
export const MAX_ACTIONS = 10;
// pages one action edits at most, so an automation over a big database can't hang the app
export const MAX_EDITED = 500;

export type AutomationTrigger =
  // a page is made in the database
  | { kind: 'added' }
  // the property watched comes to have the value: an option of a select, true for a ticked checkbox, or a
  // whole stage of a status such as complete, whichever of its options that is
  | { kind: 'value'; prop: string; value: PropValue }
  // the property watched changes in any way
  | { kind: 'edited'; prop: string };

// a value an action gives a property, today's date for a date written as today, the first option of a stage
// for a status set to a stage. with a formula the value is worked out from the row that set the automation
// off, such as prop("Hours") * prop("Rate")
export interface AutomationValue {
  value: PropValue;
  formula?: string;
}

// values are by property id, the title of a page added under TITLE_PROP
export type AutomationAction =
  // properties of the row that set it off
  | { kind: 'set'; values: Record<string, AutomationValue> }
  // a new page in a database, this one or another
  | { kind: 'add'; database: PageId; values: Record<string, AutomationValue> }
  // the pages of a database the row links to in its relation via, or else every page there the filters let
  // through
  | {
      kind: 'edit';
      database: PageId;
      via?: string;
      filters?: FilterRule[];
      values: Record<string, AutomationValue>;
    };

export interface Automation {
  id: string;
  trigger: AutomationTrigger;
  // run in order, each one seeing what the ones before did
  actions: AutomationAction[];
}

const splitList = (value: FormulaValue): string[] =>
  String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const optionId = (prop: PropDef, name: string): string | undefined => {
  const wanted = name.trim().toLowerCase();
  return (
    prop.options.find((option) => option.name.toLowerCase() === wanted) ??
    prop.options.find((option) => option.id === name.trim())
  )?.id;
};

// what a formula gave, as the kind of value the property it sets holds, undefined when it can't be one. a
// select takes the name of one of its options, a multi-select or a relation a list of names split by commas.
// with no property it is the title of a page
export function formulaAs(prop: PropDef | undefined, value: FormulaValue): PropValue | undefined {
  if (!prop) return value === null ? '' : String(value);
  if (value === null) return null;
  switch (prop.type) {
    case 'number': {
      const number = typeof value === 'number' ? value : Number(String(value).trim());
      return Number.isFinite(number) && String(value).trim() !== '' ? number : undefined;
    }
    case 'date': {
      // a time or an end the formula gave is kept, dateAdd(now(), 2, "hours") sets a time too. midnight alone
      // is how a formula writes a whole day
      const text = String(value).trim();
      const date = parseDateValue(text);
      if (date) return date.startTime === '00:00' && !date.end ? date.start : formatDateValue(date);
      const match = /^\d{4}-\d{2}-\d{2}/.exec(text);
      return match ? match[0] : undefined;
    }
    case 'checkbox':
      return value === true || value === 'true';
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
    case 'place':
      return String(value);
    // a status takes the option with the name the formula gave
    case 'status': {
      const name = String(value).trim().toLowerCase();
      return prop.options.find((option) => option.name.toLowerCase() === name)?.id;
    }
    case 'select':
      return String(value).trim() === '' ? null : optionId(prop, String(value));
    case 'multiSelect': {
      const ids = splitList(value).map((name) => optionId(prop, name));
      return ids.some((id) => id === undefined) ? undefined : (ids as string[]);
    }
    case 'relation':
      return limitRelation(prop, splitList(value));
    default:
      return undefined;
  }
}

function matches(value: PropValue | undefined, wanted: PropValue, prop?: PropDef): boolean {
  const stage = prop?.type === 'status' ? statusGroupFromValue(wanted) : null;
  if (stage) return statusGroupOf(prop, value) === stage;
  if (value === undefined || value === null) return wanted === null || wanted === false;
  if (Array.isArray(value)) return typeof wanted === 'string' && value.includes(wanted);
  if (wanted === true) return value === true;
  return value === wanted;
}

const empty = (value: PropValue | undefined) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

function sameValue(a: PropValue | undefined, b: PropValue | undefined): boolean {
  if (empty(a) && empty(b)) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => item === b[i]);
  return a === b;
}

// whether a change to a row sets an automation off. before is null for a row just added. only a change into
// the watched value counts, so editing other properties later leaves what it set alone, and moving between two
// options of the same stage of a status is no change into it
export function automationFires(
  automation: Automation,
  before: Record<string, PropValue> | null,
  after: Record<string, PropValue>,
  database?: DatabaseDef,
): boolean {
  const { trigger } = automation;
  switch (trigger.kind) {
    case 'added':
      return before === null;
    case 'value': {
      const watched = database?.properties.find((prop) => prop.id === trigger.prop);
      return (
        matches(after[trigger.prop], trigger.value, watched) &&
        !matches(before?.[trigger.prop], trigger.value, watched)
      );
    }
    case 'edited':
      return before !== null && !sameValue(before[trigger.prop], after[trigger.prop]);
  }
}

export interface AutomationRun {
  today: string;
  now: number;
  newId: () => string;
  // automation and row pairs already run in this chain of changes, so automations that set each other off
  // stop rather than going round for ever. the ones run here are added to it
  fired?: Set<string>;
  // the automations each page was added or changed by in this chain, the ones before them included, so an
  // automation is not set off by what it did itself, such as one that adds a page to its own database when a
  // page is added there. the ones run here are added to it
  made?: Map<PageId, Set<string>>;
  // works a formula out for the row, formulaResult unless a test hands in its own
  compute?: (formula: string, row: PageMeta, database: DatabaseDef) => FormulaValue;
}

const computeWith = (formula: string, row: PageMeta, database: DatabaseDef): FormulaValue =>
  formulaResult(row, { id: '__automation', name: '', type: 'formula', options: [], formula }, database).value;

// what one value of an action comes to for a property, undefined to leave the property alone
function resolveValue(
  entry: AutomationValue,
  prop: PropDef | undefined,
  row: PageMeta,
  database: DatabaseDef,
  run: AutomationRun,
): PropValue | undefined {
  if (entry.formula) return formulaAs(prop, (run.compute ?? computeWith)(entry.formula, row, database));
  if (entry.value === TODAY && prop?.type === 'date') return run.today;
  // the page that set it off can only be linked by a relation to its own database, or to any page
  if (entry.value === THIS_PAGE && prop?.type === 'relation')
    return !prop.relation || prop.relation === row.parentId ? [displayTitle(row)] : undefined;
  const stage = prop ? statusGroupFromValue(entry.value) : null;
  if (stage && prop) {
    // a stage is no option of a select that stopped being a status, so nothing is set rather than a value no
    // option has
    if (prop.type !== 'status') return hasOptions(prop.type) ? undefined : entry.value;
    return firstOptionOf(prop, stage)?.id;
  }
  if (prop?.type === 'multiSelect' && typeof entry.value === 'string') return [entry.value];
  if (prop?.type === 'relation') return limitRelation(prop, entry.value);
  return entry.value;
}

// the values an action gives a page of a database, by property id, the title under TITLE_PROP
function resolveValues(
  values: Record<string, AutomationValue>,
  target: DatabaseDef,
  row: PageMeta,
  database: DatabaseDef,
  run: AutomationRun,
  withTitle: boolean,
): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const [propId, entry] of Object.entries(values)) {
    if (propId === TITLE_PROP) {
      const title = withTitle ? resolveValue(entry, undefined, row, database, run) : undefined;
      if (typeof title === 'string') out[TITLE_PROP] = title;
      continue;
    }
    const prop = target.properties.find((candidate) => candidate.id === propId);
    if (!prop || isAutomatic(prop.type)) continue;
    const value = resolveValue(entry, prop, row, database, run);
    if (value !== undefined) out[propId] = value;
  }
  return out;
}

// the values for one page, leaving out a status set to a stage the page is in already, so it keeps the option
// it has
function keepStages(
  values: Record<string, PropValue>,
  entries: Record<string, AutomationValue>,
  target: DatabaseDef,
  page: PageMeta,
): Record<string, PropValue> {
  let out = values;
  for (const propId of Object.keys(values)) {
    const entry = entries[propId];
    const stage = entry && !entry.formula ? statusGroupFromValue(entry.value) : null;
    if (!stage) continue;
    const prop = target.properties.find((candidate) => candidate.id === propId);
    if (statusGroupOf(prop, page.properties[propId]) !== stage) continue;
    const { [propId]: _kept, ...rest } = out;
    out = rest;
  }
  return out;
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// the pages an edit action changes, as they are after the actions before it
function editedRows(
  state: WorkspaceState,
  action: Extract<AutomationAction, { kind: 'edit' }>,
  row: PageMeta,
  database: DatabaseDef,
  target: DatabaseDef,
): PageMeta[] {
  const rows = rowsOf(state, action.database).filter((page) => page.trashedAt === null);
  if (action.via) {
    const relation = database.properties.find((prop) => prop.id === action.via && prop.type === 'relation');
    if (!relation) return [];
    const raw = row.properties[relation.id];
    const titles = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : [];
    return rows.filter((page) => titles.some((title) => sameTitle(title, displayTitle(page))));
  }
  return rows.filter((page) => (action.filters ?? []).every((rule) => matchesFilter(page, rule, target)));
}

// pages as a run of actions leaves them, over the workspace as it was, written as plain commands at the end
function changeSet(state: WorkspaceState, run: AutomationRun) {
  const changed = new Map<PageId, PageMeta>();
  const added: PageId[] = [];
  const pageOf = (id: PageId): PageMeta | undefined => changed.get(id) ?? state.pages[id];
  const working = (): WorkspaceState =>
    changed.size ? { ...state, pages: { ...state.pages, ...Object.fromEntries(changed) } } : state;
  const setValues = (page: PageMeta, values: Record<string, PropValue>) => {
    if (Object.keys(values).length === 0) return;
    const properties = { ...page.properties };
    for (const [key, value] of Object.entries(values))
      if (empty(value)) delete properties[key];
      else properties[key] = value;
    changed.set(page.id, { ...page, properties, updatedAt: run.now });
  };
  // one action for the row, database being the one the row is a row of. every action sees what the ones before
  // it did, so a formula reads a value set a step earlier and an edit finds a page added a step earlier
  const apply = (action: AutomationAction, rowId: PageId, database: DatabaseDef): void => {
    const row = pageOf(rowId);
    if (!row) return;
    if (action.kind === 'set') {
      const values = resolveValues(action.values, database, row, database, run, false);
      setValues(row, keepStages(values, action.values, database, row));
      return;
    }
    const targetPage = pageOf(action.database);
    const target =
      targetPage?.kind === 'database' && targetPage.trashedAt === null ? targetPage.database : null;
    if (!target) return;
    const values = resolveValues(action.values, target, row, database, run, action.kind === 'add');
    if (action.kind === 'add') {
      const { [TITLE_PROP]: title, ...properties } = values;
      const id = run.newId();
      added.push(id);
      changed.set(
        id,
        newPageMeta({
          id,
          parentId: action.database,
          title: typeof title === 'string' ? title.trim().slice(0, MAX_TITLE_LENGTH) : '',
          createdAt: run.now,
          properties: Object.fromEntries(Object.entries(properties).filter(([, value]) => !empty(value))),
        }),
      );
      return;
    }
    if (Object.keys(values).length === 0) return;
    for (const page of editedRows(working(), action, row, database, target).slice(0, MAX_EDITED)) {
      const current = pageOf(page.id)!;
      setValues(current, keepStages(values, action.values, target, current));
    }
  };
  // what changed as commands: the pages added with their values, then the values that differ on pages that
  // were there already
  const commands = (): Command[] => {
    const out: Command[] = added.map((id): Command => {
      const page = changed.get(id)!;
      return {
        type: 'page.create',
        id,
        parentId: page.parentId,
        now: run.now,
        title: page.title,
        properties: page.properties,
      };
    });
    for (const page of changed.values()) {
      const was = state.pages[page.id];
      if (!was) continue;
      const values: Record<string, PropValue> = {};
      for (const key of new Set([...Object.keys(was.properties), ...Object.keys(page.properties)]))
        if (!sameValue(was.properties[key], page.properties[key])) values[key] = page.properties[key] ?? null;
      if (Object.keys(values).length)
        out.push({ type: 'page.setProperties', id: page.id, values, now: run.now });
    }
    return out;
  };
  return { changed, added, apply, commands };
}

// the commands a change to a row sets off through its database's automations, in the order they run. before
// is what the row's properties were, null for a row just added
export function automationEffects(
  state: WorkspaceState,
  rowId: PageId,
  before: Record<string, PropValue> | null,
  run: AutomationRun,
): Command[] {
  const start = state.pages[rowId];
  const parent = start?.parentId ? state.pages[start.parentId] : undefined;
  const database = parent?.kind === 'database' ? parent.database : null;
  if (!start || start.trashedAt !== null || !database?.automations?.length) return [];
  const changes = changeSet(state, run);
  const madeBy = run.made?.get(rowId);
  for (const automation of database.automations) {
    if (!automationFires(automation, before, start.properties, database)) continue;
    const key = `${automation.id}:${rowId}`;
    if (run.fired?.has(key) || madeBy?.has(automation.id)) continue;
    run.fired?.add(key);
    // pages as the automations before this one left them, to tell which this one changes
    const seen = new Map(changes.changed);
    for (const action of automation.actions) changes.apply(action, rowId, database);
    // the pages this automation added or changed carry it, and what made the row, into the rest of the chain
    if (run.made)
      for (const [id, page] of changes.changed) {
        if (seen.get(id) === page) continue;
        run.made.set(id, new Set([...(run.made.get(id) ?? []), ...(madeBy ?? []), automation.id]));
      }
  }
  return changes.commands();
}

// the commands a run of actions comes to for a page, as a button runs them, and the pages it adds in order.
// the page's database is the one a set action changes it in, a page that is no row has none to set
export function actionEffects(
  state: WorkspaceState,
  pageId: PageId,
  actions: AutomationAction[],
  run: AutomationRun,
): { commands: Command[]; added: PageId[] } {
  const page = state.pages[pageId];
  if (!page || page.trashedAt !== null) return { commands: [], added: [] };
  const parent = page.parentId ? state.pages[page.parentId] : undefined;
  const database = (parent?.kind === 'database' && parent.database) || { properties: [], views: [] };
  const changes = changeSet(state, run);
  for (const action of actions) changes.apply(action, pageId, database);
  return { commands: changes.commands(), added: [...changes.added] };
}

// automations are read back from a file, broken ones left out. the first ones were written as a when and a
// then, a value trigger and one property set, and are still read that way
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function scalar(item: unknown): PropValue | undefined {
  if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
  if (typeof item === 'number') return Number.isFinite(item) ? item : undefined;
  return undefined;
}

function propValue(item: unknown): PropValue | undefined {
  if (Array.isArray(item))
    return item.every((value) => typeof value === 'string') ? (item.slice(0, 200) as string[]) : undefined;
  return scalar(item);
}

// a value is written plainly, or as a record with a formula
function automationValue(raw: unknown): AutomationValue | null {
  if (isRecord(raw)) {
    const formula = typeof raw.formula === 'string' && raw.formula.trim() ? raw.formula.slice(0, 2000) : null;
    if (formula) return { value: null, formula };
    const value = propValue(raw.value);
    return value === undefined ? null : { value };
  }
  const value = propValue(raw);
  return value === undefined ? null : { value };
}

function automationValues(raw: unknown): Record<string, AutomationValue> {
  if (!isRecord(raw)) return {};
  const out: Record<string, AutomationValue> = {};
  for (const [key, item] of Object.entries(raw).slice(0, 200)) {
    const value = ID.test(key) ? automationValue(item) : null;
    if (value) out[key] = value;
  }
  return out;
}

function normalizeTrigger(raw: unknown): AutomationTrigger | null {
  if (!isRecord(raw)) return null;
  const prop = typeof raw.prop === 'string' && raw.prop && raw.prop.length <= 64 ? raw.prop : null;
  if (raw.kind === 'added') return { kind: 'added' };
  if (raw.kind === 'edited') return prop ? { kind: 'edited', prop } : null;
  if (raw.kind !== 'value' || !prop) return null;
  const value = scalar(raw.value);
  return value === undefined ? null : { kind: 'value', prop, value };
}

function normalizeFilters(raw: unknown): FilterRule[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).flatMap((item: unknown) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !ID.test(item.id)) return [];
    if (typeof item.prop !== 'string' || item.prop.length > 64) return [];
    if (!FILTER_OPS.has(item.op as FilterOp)) return [];
    const value = propValue(item.value);
    return value === undefined ? [] : [{ id: item.id, prop: item.prop, op: item.op as FilterOp, value }];
  });
}

export function normalizeAction(raw: unknown): AutomationAction | null {
  if (!isRecord(raw)) return null;
  const values = automationValues(raw.values);
  if (raw.kind === 'set') return Object.keys(values).length ? { kind: 'set', values } : null;
  if (typeof raw.database !== 'string' || !ID.test(raw.database)) return null;
  if (raw.kind === 'add') return { kind: 'add', database: raw.database, values };
  if (raw.kind !== 'edit' || Object.keys(values).length === 0) return null;
  const via = typeof raw.via === 'string' && ID.test(raw.via) ? raw.via : null;
  const filters = normalizeFilters(raw.filters);
  return {
    kind: 'edit',
    database: raw.database,
    ...(via ? { via } : filters.length ? { filters } : {}),
    values,
  };
}

// the first automations: when.prop coming to have when.value sets then.prop to then.value or then.formula
function legacy(record: Record<string, unknown>): Pick<Automation, 'trigger' | 'actions'> | null {
  const { when, then } = record;
  if (!isRecord(when) || !isRecord(then) || typeof then.prop !== 'string' || !ID.test(then.prop)) return null;
  const trigger = normalizeTrigger({ kind: 'value', prop: when.prop, value: when.value });
  const value = automationValue(then);
  if (!trigger || !value) return null;
  return { trigger, actions: [{ kind: 'set', values: { [then.prop]: value } }] };
}

export function normalizeAutomations(raw: unknown): Automation[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_AUTOMATIONS).flatMap((item: unknown): Automation[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || item.id.length > 64) return [];
    if (item.trigger === undefined) {
      const old = legacy(item);
      return old ? [{ id: item.id, ...old }] : [];
    }
    const trigger = normalizeTrigger(item.trigger);
    const actions = Array.isArray(item.actions)
      ? item.actions.flatMap((action: unknown) => normalizeAction(action) ?? []).slice(0, MAX_ACTIONS)
      : [];
    return trigger && actions.length ? [{ id: item.id, trigger, actions }] : [];
  });
}

const valueToYaml = (entry: AutomationValue): unknown =>
  entry.formula ? { formula: entry.formula } : Array.isArray(entry.value) ? [...entry.value] : entry.value;

// an automation as it is kept in the database's frontmatter. one the first automations could say, a value
// trigger and one property set, is still written as a when and a then, so a file keeps its shape and an older
// morrow keeps reading it
export function automationToYaml(automation: Automation): Record<string, unknown> {
  const { trigger, actions } = automation;
  const only = actions.length === 1 && actions[0]!.kind === 'set' ? Object.entries(actions[0]!.values) : [];
  const [first] = only;
  if (trigger.kind === 'value' && only.length === 1 && first && !Array.isArray(first[1].value))
    return {
      id: automation.id,
      when: { prop: trigger.prop, value: trigger.value },
      then: first[1].formula
        ? { prop: first[0], value: null, formula: first[1].formula }
        : { prop: first[0], value: first[1].value },
    };
  return {
    id: automation.id,
    trigger: { ...trigger },
    actions: actions.map(actionToYaml),
  };
}

// an action as it is kept in a file, by an automation or a button
export function actionToYaml(action: AutomationAction): Record<string, unknown> {
  return {
    kind: action.kind,
    ...(action.kind === 'set' ? {} : { database: action.database }),
    ...(action.kind === 'edit' && action.via ? { via: action.via } : {}),
    ...(action.kind === 'edit' && action.filters?.length
      ? { filters: action.filters.map((filter) => ({ ...filter })) }
      : {}),
    values: Object.fromEntries(
      Object.entries(action.values).map(([key, entry]) => [key, valueToYaml(entry)]),
    ),
  };
}
