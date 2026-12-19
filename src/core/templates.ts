// templates are the subpages of the templates page, a new page starts as a copy of one
import { cloneDoc } from './doc';
import { displayTitle } from './model';
import type { DatabaseDef, DocNode, PageId, PageMeta, PropValue, WorkspaceState } from './model';
import { ancestorsOf, childrenOf, livePages } from './tree';
import { findKey } from './vault/frontmatter';
import { takeProperties } from './vault/pageFile';

export const TEMPLATES_TITLE = 'Templates';
// a template with this title is used for every new daily note
export const DAILY_TEMPLATE_TITLE = 'Daily note';

export function findTemplatesPage(state: WorkspaceState): PageMeta | null {
  return livePages(state.pages).find((page) => page.kind === 'templates' && page.parentId === null) ?? null;
}

export function listTemplates(state: WorkspaceState): PageMeta[] {
  const container = findTemplatesPage(state);
  return container ? childrenOf(state.pages, container.id) : [];
}

// a template made from a database's row says which database in its frontmatter, as a link, so it is offered
// when a new row is made there
export const TEMPLATE_FOR = 'templateFor';

// how often a template makes a page by itself, see core/recurring. they live here so the pages made from a
// template can leave them behind without the two modules importing each other
export const REPEAT_KEY = 'repeat';
export const INTO_KEY = 'repeat-into';
export const LAST_KEY = 'repeat-last';
export const ON_KEY = 'repeat-on';
export const AT_KEY = 'repeat-at';
export const RECURRENCE_KEYS = [REPEAT_KEY, INTO_KEY, LAST_KEY, ON_KEY, AT_KEY];

// what a template says about itself, never copied to the pages made from it
export const TEMPLATE_KEYS = [TEMPLATE_FOR, ...RECURRENCE_KEYS].map((key) => key.toLowerCase());

export function templateExtra(extra: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(extra).filter(([key]) => !TEMPLATE_KEYS.includes(key.toLowerCase())),
  );
}

// a page written as a path of titles, like [[Work/Meetings]], so two pages with one name are told apart
export function pagePath(state: WorkspaceState, id: PageId, titleOf: TitleOf = displayTitle): string {
  return [...ancestorsOf(state.pages, id).reverse(), state.pages[id]!].map(titleOf).join('/');
}

type TitleOf = (page: PageMeta) => string;

const linkText = (link: string) =>
  link
    .trim()
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
    .trim()
    .toLowerCase();

// the page a path names, or failing that the first page with its last name
function findAtPath(
  state: WorkspaceState,
  pages: PageMeta[],
  link: string,
  titleOf: TitleOf = displayTitle,
): PageId | null {
  const path = linkText(link);
  if (!path) return null;
  const exact = pages.find((page) => pagePath(state, page.id, titleOf).toLowerCase() === path);
  if (exact) return exact.id;
  const name = path.split('/').pop();
  return pages.find((page) => titleOf(page).toLowerCase() === name)?.id ?? null;
}

export function pageAtPath(state: WorkspaceState, link: string): PageId | null {
  return findAtPath(state, livePages(state.pages), link);
}

export function templateDatabaseName(template: PageMeta): string | null {
  const key = findKey(template.extra, TEMPLATE_FOR);
  const raw = key === undefined ? undefined : template.extra[key];
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (typeof text !== 'string') return null;
  const name = text
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
    .trim();
  return name || null;
}

// the database a template is for. it is written as the database's path, so a database is told from another
// with its name, and a template written with only the name, as older ones are, still finds it
export function templateDatabase(state: WorkspaceState, template: PageMeta): PageId | null {
  const name = templateDatabaseName(template);
  if (!name) return null;
  const databases = livePages(state.pages).filter((page) => page.kind === 'database' && page.database);
  return findAtPath(state, databases, name);
}

// a template names its database, and the page its pages go in, by a path of titles. when a page on that path
// is renamed the link is written with the new name, so the template still finds the page it found before. a
// link that still finds it is left as it was written
export function renamedTemplateLinks(
  state: WorkspaceState,
  renames: Iterable<{ id: PageId; from: string }>,
): Array<{ id: PageId; extra: Record<string, unknown> }> {
  const before = new Map([...renames].map(({ id, from }) => [id, displayTitle({ title: from })]));
  if (!before.size) return [];
  const oldTitle = (page: PageMeta) => before.get(page.id) ?? displayTitle(page);
  const live = livePages(state.pages);
  const databases = live.filter((page) => page.kind === 'database' && page.database);
  const links: Array<[string, PageMeta[]]> = [
    [TEMPLATE_FOR, databases],
    [INTO_KEY, live],
  ];
  return listTemplates(state).flatMap((template) => {
    let extra = template.extra;
    for (const [name, pages] of links) {
      const key = findKey(extra, name);
      const raw = key === undefined ? undefined : extra[key];
      const link = Array.isArray(raw) ? raw[0] : raw;
      if (key === undefined || typeof link !== 'string') continue;
      const target = findAtPath(state, pages, link, oldTitle);
      if (!target || findAtPath(state, pages, link) === target) continue;
      extra = { ...extra, [key]: `[[${pagePath(state, target)}]]` };
    }
    return extra === template.extra ? [] : [{ id: template.id, extra }];
  });
}

// the templates for a database's rows
export function databaseTemplates(state: WorkspaceState, databaseId: PageId): PageMeta[] {
  if (!state.pages[databaseId]) return [];
  return listTemplates(state).filter((template) => templateDatabase(state, template) === databaseId);
}

// the database's default template, if it still is one of its templates
export function defaultTemplate(state: WorkspaceState, databaseId: PageId): PageMeta | null {
  const id = state.pages[databaseId]?.database?.defaultTemplate;
  if (!id) return null;
  return databaseTemplates(state, databaseId).find((template) => template.id === id) ?? null;
}

export function dailyTemplate(state: WorkspaceState): PageMeta | null {
  return (
    listTemplates(state).find(
      (page) => page.title.trim().toLowerCase() === DAILY_TEMPLATE_TITLE.toLowerCase(),
    ) ?? null
  );
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

// the moment.js tokens obsidian templates use most, enough for dates like YYYY-MM-DD or dddd, D MMMM
export function formatDate(date: Date, format: string, locale?: string): string {
  const weekday = (style: 'long' | 'short') => date.toLocaleDateString(locale, { weekday: style });
  const month = (style: 'long' | 'short') => date.toLocaleDateString(locale, { month: style });
  const tokens: Record<string, () => string> = {
    YYYY: () => String(date.getFullYear()),
    YY: () => String(date.getFullYear()).slice(-2),
    MMMM: () => month('long'),
    MMM: () => month('short'),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    dddd: () => weekday('long'),
    ddd: () => weekday('short'),
    HH: () => pad(date.getHours()),
    H: () => String(date.getHours()),
    mm: () => pad(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
  };
  return format.replace(
    /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|mm|ss/g,
    (match, literal: string | undefined) => (literal !== undefined ? literal : (tokens[match]?.() ?? match)),
  );
}

export interface TemplateValues {
  title: string;
  date: Date;
}

const PLACEHOLDER = /\{\{\s*(title|date|time)(?::([^}]*))?\s*\}\}/i;

export function hasPlaceholder(text: string): boolean {
  return PLACEHOLDER.test(text);
}

// fills {{title}}, {{date}}, {{time}} and {{date:FORMAT}} in every piece of text
export function fillTemplate(text: string, values: TemplateValues): string {
  return text.replace(
    /\{\{\s*(title|date|time)(?::([^}]*))?\s*\}\}/gi,
    (_match, name: string, format?: string) => {
      const key = name.toLowerCase();
      if (key === 'title') return values.title;
      if (key === 'time') return formatDate(values.date, format?.trim() || 'HH:mm');
      return formatDate(values.date, format?.trim() || 'YYYY-MM-DD');
    },
  );
}

// a template's other frontmatter as a page made from it gets it, with its own settings left out and the
// placeholders in its text filled in
export function fillExtra(extra: Record<string, unknown>, values: TemplateValues): Record<string, unknown> {
  const fill = (value: unknown): unknown =>
    typeof value === 'string' ? fillTemplate(value, values) : Array.isArray(value) ? value.map(fill) : value;
  return Object.fromEntries(Object.entries(templateExtra(extra)).map(([key, value]) => [key, fill(value)]));
}

export interface TemplateRow {
  properties: Record<string, PropValue>;
  // the frontmatter that is not one of the database's properties
  extra: Record<string, unknown>;
  // the database with the select options the template's values name and it had not seen yet, null when
  // there are none
  database: DatabaseDef | null;
}

// what a new row of a database starts with when it is made from a template: the template keeps its values by
// the properties' names, so they are read as the database's properties the way a row's file is
export function rowFromTemplate(
  database: DatabaseDef,
  template: PageMeta,
  values: TemplateValues,
  newOptionId: () => string,
): TemplateRow {
  const extra = fillExtra(template.extra, values);
  const copy = structuredClone(database);
  const properties: Record<string, PropValue> = {};
  takeProperties(copy, extra, properties, newOptionId);
  const grown = copy.properties.some(
    (prop, index) => prop.options.length !== database.properties[index]?.options.length,
  );
  return { properties, extra, database: grown ? copy : null };
}

export function applyTemplate(doc: DocNode, values: TemplateValues): DocNode {
  const copy = cloneDoc(doc);
  const visit = (node: DocNode) => {
    if (node.type === 'text' && node.text) node.text = fillTemplate(node.text, values);
    if (node.attrs) {
      for (const key of ['latex', 'text', 'title'] as const) {
        const value: unknown = node.attrs[key];
        if (typeof value === 'string') node.attrs = { ...node.attrs, [key]: fillTemplate(value, values) };
      }
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(copy);
  return copy;
}
