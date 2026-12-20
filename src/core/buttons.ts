// notion style buttons: a click runs steps one after another, from a ```button block on a page or a button
// property of a database. a step edits pages the way an automation's actions do, puts blocks under the
// button, opens a page or a website, asks before going on, notifies, sends a webhook, or works a variable out
// for the steps after it. text in a step can hold {{placeholders}}: the page, today, a property, a variable or
// {{= a formula}}. nothing runs until the button is clicked, a note can come from anywhere
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { actionEffects, actionToYaml, normalizeAction } from './automations';
import type { AutomationAction, AutomationValue } from './automations';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { dateKey } from './daily';
import { formatValue, formulaResult, valueOf } from './database';
import type { FormulaValue } from './formula';
import { COLORS, displayTitle, MAX_ICON_LENGTH } from './model';
import type { ColorName, DatabaseDef, PageId, PageMeta, PropDef, WorkspaceState } from './model';
import { fillTemplate } from './templates';

export const MAX_STEPS = 20;
export const MAX_LABEL = 200;
const MAX_TEXT = 20_000;
const MAX_MESSAGE = 1000;
const MAX_URL = 2000;
// an open step names the page the last add step made, or the page the button is on, rather than a page by id
export const ADDED_PAGE = '@added';
export const BUTTON_PAGE = '@this';

export type ButtonStep =
  // set properties of the page the button is on, add a page to a database, edit pages of a database
  | AutomationAction
  // markdown put under the button, or over it, on a page only
  | { kind: 'insert'; markdown: string; above?: boolean }
  | { kind: 'open'; page: string }
  | { kind: 'url'; url: string }
  // asks with the message, the steps after it run only when the answer is yes
  | { kind: 'confirm'; message: string }
  | { kind: 'notify'; message: string }
  // posts the body, the page and its properties as json when there is none, to a web address
  | { kind: 'webhook'; url: string; body?: string }
  // a value worked out by a formula, read by the steps after it as {{name}} or prop("name")
  | { kind: 'variable'; name: string; formula: string };

export type ButtonStepKind = ButtonStep['kind'];
export const DATA_KINDS: readonly ButtonStepKind[] = ['set', 'add', 'edit'];
export const BUTTON_KINDS: readonly ButtonStepKind[] = [
  'insert',
  'set',
  'add',
  'edit',
  'open',
  'url',
  'confirm',
  'notify',
  'webhook',
  'variable',
];

export interface ButtonDef {
  // what the button says, empty for a button property, which then says the property's name
  label: string;
  // an emoji before the label
  icon?: string;
  color?: ColorName;
  steps: ButtonStep[];
}

export const isDataStep = (step: ButtonStep): step is AutomationAction =>
  step.kind === 'set' || step.kind === 'add' || step.kind === 'edit';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.slice(0, max) : null;
const WEB = /^https?:\/\//i;
const HOST = /^[a-z]+:\/\/([^/?#]+)/i;
const hostOf = (url: string): string | null => HOST.exec(url)?.[1]?.toLowerCase() ?? null;
// where a webhook goes is written out in the step, placeholders can only fill in its path, so the website a
// button says it sends to is the one it sends to
export const webhookUrlOk = (url: string): boolean => {
  const host = hostOf(url);
  return WEB.test(url) && !!host && !host.includes('{');
};
const OPENABLE = /^(https?:\/\/|mailto:)/i;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const VARIABLE_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ ]{0,63}$/u;

function normalizeStep(raw: unknown): ButtonStep | null {
  if (!isRecord(raw)) return null;
  switch (raw.kind) {
    case 'set':
    case 'add':
    case 'edit':
      return normalizeAction(raw);
    case 'insert': {
      const markdown = text(raw.markdown, MAX_TEXT);
      return markdown?.trim()
        ? { kind: 'insert', markdown, ...(raw.above === true ? { above: true } : {}) }
        : null;
    }
    case 'open': {
      const page = text(raw.page, 64);
      return page && (ID.test(page) || page === ADDED_PAGE || page === BUTTON_PAGE)
        ? { kind: 'open', page }
        : null;
    }
    case 'url': {
      // placeholders can make the address, it is looked at again once they are filled in
      const url = text(raw.url, MAX_URL)?.trim();
      return url && (OPENABLE.test(url) || url.startsWith('{{')) ? { kind: 'url', url } : null;
    }
    case 'confirm':
      return { kind: 'confirm', message: text(raw.message, MAX_MESSAGE) ?? '' };
    case 'notify': {
      const message = text(raw.message, MAX_MESSAGE);
      return message?.trim() ? { kind: 'notify', message } : null;
    }
    case 'webhook': {
      const url = text(raw.url, MAX_URL)?.trim();
      if (!url || !webhookUrlOk(url)) return null;
      const body = text(raw.body, MAX_TEXT);
      return { kind: 'webhook', url, ...(body?.trim() ? { body } : {}) };
    }
    case 'variable': {
      const name = text(raw.name, 64)?.trim();
      const formula = text(raw.formula, 2000)?.trim();
      return name && formula && VARIABLE_NAME.test(name) ? { kind: 'variable', name, formula } : null;
    }
    default:
      return null;
  }
}

// a button as it is read from a file, its broken steps left out. null when it is not a button at all
export function normalizeButton(raw: unknown): ButtonDef | null {
  if (!isRecord(raw)) return null;
  const label = text(raw.label, MAX_LABEL) ?? '';
  const icon = text(raw.icon, MAX_ICON_LENGTH)?.trim();
  const color = COLORS.includes(raw.color as ColorName) ? (raw.color as ColorName) : null;
  const steps = Array.isArray(raw.steps)
    ? raw.steps.flatMap((step: unknown) => normalizeStep(step) ?? []).slice(0, MAX_STEPS)
    : [];
  return { label, ...(icon ? { icon } : {}), ...(color ? { color } : {}), steps };
}

function stepToYaml(step: ButtonStep): Record<string, unknown> {
  if (isDataStep(step)) return actionToYaml(step);
  return { ...step };
}

// a button as it is kept, in a database's frontmatter or a ```button block
export function buttonToYaml(button: ButtonDef): Record<string, unknown> {
  return {
    ...(button.label ? { label: button.label } : {}),
    ...(button.icon ? { icon: button.icon } : {}),
    ...(button.color ? { color: button.color } : {}),
    steps: button.steps.map(stepToYaml),
  };
}

// the button a ```button block's text makes, null when the text is not one
export function parseButtonBlock(source: string): ButtonDef | null {
  try {
    return normalizeButton(parseYaml(source.slice(0, 100_000)));
  } catch {
    return null;
  }
}

export function buttonBlockSource(button: ButtonDef): string {
  return stringifyYaml(buttonToYaml(button), { lineWidth: 0 }).trimEnd();
}

// variables are properties to a formula, ahead of the database's own, so prop("Total") finds a variable
// named Total
function withVariables(
  page: PageMeta,
  database: DatabaseDef,
  variables: Record<string, FormulaValue>,
): { page: PageMeta; database: DatabaseDef } {
  const names = Object.keys(variables);
  if (!names.length) return { page, database };
  const props: PropDef[] = names.map((name, index) => {
    const value = variables[name];
    const type = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'checkbox' : 'text';
    return { id: `__variable${index}`, name, type, options: [] };
  });
  return {
    page: {
      ...page,
      properties: {
        ...page.properties,
        ...Object.fromEntries(names.map((name, index) => [`__variable${index}`, variables[name] ?? null])),
      },
    },
    database: { ...database, properties: [...props, ...database.properties] },
  };
}

export function computeButtonFormula(
  formula: string,
  page: PageMeta,
  database: DatabaseDef,
  variables: Record<string, FormulaValue>,
): FormulaValue {
  const scope = withVariables(page, database, variables);
  const prop: PropDef = { id: '__button', name: '', type: 'formula', options: [], formula };
  return formulaResult(scope.page, prop, scope.database).value;
}

const formulaText = (value: FormulaValue): string =>
  value === null
    ? ''
    : typeof value === 'number'
      ? String(Math.round(value * 1e6) / 1e6)
      : typeof value === 'boolean'
        ? value
          ? 'Yes'
          : 'No'
        : value;

export interface ButtonScope {
  page: PageMeta;
  // the database the page is a row of, none for a page that is no row
  database: DatabaseDef;
  variables: Record<string, FormulaValue>;
  now: Date;
}

const PLACEHOLDERS = /\{\{\s*(=)?\s*([^{}]*?)\s*\}\}/g;

// a step's text with its placeholders filled in: {{title}}, {{date}} and {{time}} as in templates, {{page}}
// and {{today}} as mentions of the page and of today, a variable or a property by its name, and
// {{= formula}}. a placeholder that names nothing is left as it was
export function fillButtonText(source: string, scope: ButtonScope): string {
  const { page, database, variables, now } = scope;
  return source.replace(PLACEHOLDERS, (match: string, formula: string | undefined, inner: string) => {
    if (formula) return formulaText(computeButtonFormula(inner, page, database, variables));
    const name = inner.trim().toLowerCase();
    if (name === 'page') return `[[${displayTitle(page)}]]`;
    if (name === 'today') return `[[${dateKey(now)}]]`;
    const variable = Object.keys(variables).find((key) => key.toLowerCase() === name);
    if (variable !== undefined) return formulaText(variables[variable] ?? null);
    const [head] = name.split(':');
    if (head === 'title' || head === 'date' || head === 'time')
      return fillTemplate(match, { title: displayTitle(page), date: now });
    const prop = database.properties.find((candidate) => candidate.name.toLowerCase() === name);
    if (prop) return formatValue(prop, valueOf(page, prop.id, database));
    return match;
  });
}

// what a webhook sends when its step says nothing else: the page and its properties by name, as notion does
export function webhookPayload(scope: ButtonScope): Record<string, unknown> {
  const { page, database, now } = scope;
  return {
    page: { id: page.id, title: displayTitle(page) },
    properties: Object.fromEntries(
      database.properties
        .filter((prop) => prop.type !== 'button')
        .map((prop) => [prop.name, formatValue(prop, valueOf(page, prop.id, database))]),
    ),
    sentAt: now.toISOString(),
  };
}

// what a button needs from the app around it. core only works out what each step does
export interface ButtonHost {
  state(): WorkspaceState;
  // runs commands as one change, false when they could not be
  run(commands: Command[]): boolean;
  newId(): string;
  now(): Date;
  confirm(message: string): Promise<boolean>;
  notify(message: string, pageId: PageId): void;
  openPage(id: PageId): void;
  openUrl(url: string): void;
  // whether a webhook may send to a website, asked before anything is sent there
  maySend(site: string): Promise<boolean>;
  // throws when it was not sent
  webhook(url: string, body: string): Promise<void>;
  // blocks put next to the button, only where the button is a block on a page
  insert?(markdown: string, above: boolean): void;
}

export type ButtonOutcome =
  | { done: true }
  | { done: false; why: 'cancelled' | 'failed' | 'gone'; error?: string; step?: ButtonStepKind };

function scopeOf(state: WorkspaceState, pageId: PageId, variables: Record<string, FormulaValue>, now: Date) {
  const page = state.pages[pageId];
  if (!page || page.trashedAt !== null) return null;
  const parent = page.parentId ? state.pages[page.parentId] : undefined;
  const database = (parent?.kind === 'database' && parent.database) || { properties: [], views: [] };
  return { page, database, variables, now };
}

// a value typed into a data step has its placeholders filled in, a formula reads the variables
function fillAction(action: AutomationAction, scope: ButtonScope): AutomationAction {
  const fill = (entry: AutomationValue): AutomationValue =>
    !entry.formula && typeof entry.value === 'string' && entry.value.includes('{{')
      ? { value: fillButtonText(entry.value, scope) }
      : entry;
  return {
    ...action,
    values: Object.fromEntries(Object.entries(action.values).map(([key, entry]) => [key, fill(entry)])),
  };
}

// runs a button's steps in order for the page it is on, or the row it is a property of. the data steps and
// variables in a row are worked out one after another over the pages as the steps before left them, and run
// as one change, before anything else happens. a confirm step that is turned down stops the ones after it
export async function runButton(button: ButtonDef, pageId: PageId, host: ButtonHost): Promise<ButtonOutcome> {
  const variables: Record<string, FormulaValue> = {};
  // the workspace with the changes not run yet, and those changes
  let working: WorkspaceState | null = null;
  let pending: Command[] = [];
  let added: PageId | null = null;
  const flush = (): boolean => {
    const commands = pending;
    pending = [];
    working = null;
    return commands.length === 0 || host.run(commands);
  };
  for (const step of button.steps) {
    const now = host.now();
    if (isDataStep(step) || step.kind === 'variable') {
      working ??= host.state();
      const scope = scopeOf(working, pageId, variables, now);
      if (!scope) return { done: false, why: 'gone' };
      if (step.kind === 'variable') {
        variables[step.name] = computeButtonFormula(step.formula, scope.page, scope.database, variables);
        continue;
      }
      const { commands, added: made } = actionEffects(working, pageId, [fillAction(step, scope)], {
        today: dateKey(now),
        now: now.getTime(),
        newId: () => host.newId(),
        compute: (formula, row, database) => computeButtonFormula(formula, row, database, variables),
      });
      for (const command of commands) {
        const result = applyCommand(working, command);
        if (!result.ok) return { done: false, why: 'failed', error: result.error };
        working = result.value.state;
      }
      pending.push(...commands);
      added = made.at(-1) ?? added;
      continue;
    }
    if (!flush()) return { done: false, why: 'failed' };
    const scope = scopeOf(host.state(), pageId, variables, now);
    if (!scope) return { done: false, why: 'gone' };
    const fill = (value: string) => fillButtonText(value, scope);
    switch (step.kind) {
      case 'insert':
        host.insert?.(fill(step.markdown), step.above === true);
        break;
      case 'open': {
        const id = step.page === ADDED_PAGE ? added : step.page === BUTTON_PAGE ? pageId : step.page;
        const page = id ? host.state().pages[id] : undefined;
        if (page && page.trashedAt === null) host.openPage(page.id);
        break;
      }
      case 'url': {
        const url = fill(step.url).trim();
        if (!OPENABLE.test(url)) return { done: false, why: 'failed', step: 'url' };
        host.openUrl(url);
        break;
      }
      case 'confirm':
        if (!(await host.confirm(fill(step.message)))) return { done: false, why: 'cancelled' };
        break;
      case 'notify':
        host.notify(fill(step.message), pageId);
        break;
      case 'webhook': {
        const url = fill(step.url).trim();
        if (!webhookUrlOk(url) || hostOf(url) !== hostOf(step.url))
          return { done: false, why: 'failed', step: 'webhook' };
        if (!(await host.maySend(hostOf(url)!))) return { done: false, why: 'cancelled' };
        const body = step.body ? fill(step.body) : JSON.stringify(webhookPayload(scope));
        try {
          await host.webhook(url, body);
        } catch (error) {
          return {
            done: false,
            why: 'failed',
            step: 'webhook',
            error: String((error as Error)?.message ?? error),
          };
        }
        break;
      }
    }
  }
  return flush() ? { done: true } : { done: false, why: 'failed' };
}

// the web addresses a button sends to or opens, shown before it is clicked so a button in a note from
// elsewhere can't quietly send its pages away
export function buttonHosts(button: ButtonDef): string[] {
  const hosts = new Set<string>();
  for (const step of button.steps) {
    if (step.kind !== 'webhook' && step.kind !== 'url') continue;
    const host = hostOf(step.url);
    if (host) hosts.add(host);
  }
  return [...hosts];
}
