// how one page maps to its markdown file: frontmatter for metadata, the body for content
import { automationToYaml } from '../automations';
import { buttonToYaml } from '../buttons';
import { dailyTitle, parseDateKey } from '../daily';
import { readDateText } from '../dates';
import { isRecord } from '../doc';
import { normalizeDatabase } from '../migrations';
import {
  AUTO_COLORS,
  COMPUTED_TYPES,
  isFilterGroup,
  isRowTime,
  displayTitle,
  MAX_ICON_LENGTH,
  MAX_TITLE_LENGTH,
  validCover,
} from '../model';
import type {
  ChartDef,
  DatabaseDef,
  FilterNode,
  PageKind,
  PageMeta,
  PropDef,
  PropValue,
  SelectOption,
} from '../model';
import { guessStatusGroup } from '../status';
import { formatUniqueId, parseUniqueId } from '../uniqueId';
import {
  findKey,
  joinFrontmatter,
  MANAGED_KEYS,
  readTags,
  splitFrontmatter,
  updateFrontmatter,
} from './frontmatter';

export { MANAGED_KEYS };
const FILE_KINDS = new Set<PageKind>(['journal', 'templates', 'database']);
// a database property can not use a name morrow already gives a meaning to
export function reservedPropertyName(name: string): boolean {
  return MANAGED_KEYS.has(name.trim()) || name.trim() === 'aliases';
}

export interface PageSource {
  // frontmatter keys in the order the file had them
  keyOrder: string[];
  // the frontmatter as it was read, and its exact text, reused when nothing in it changed
  rawData: Record<string, unknown> | null;
  rawHead: string;
  rawYaml: string;
  // the body as read from disk, kept while the page has not been edited in morrow
  body: string | null;
  // other names the page answers to in [[links]], from obsidian's aliases property
  aliases: string[];
  // what the file has under a name morrow gives a meaning to, but means otherwise there: a web address as cover,
  // a kind of film. it goes back as it was until morrow has a value of its own for that name
  unread: Record<string, unknown>;
}

export interface ReadPage {
  title: string | null;
  icon: string | null;
  cover: string | null;
  kind: PageKind | null;
  tags: string[];
  database: DatabaseDef | null;
  // every frontmatter value, property values are mapped once the parent database is known
  data: Record<string, unknown>;
  // the values morrow does not manage, database rows take theirs out of here
  extra: Record<string, unknown>;
  source: PageSource;
  body: string;
  error: string | null;
}

export function readPageText(text: string): ReadPage {
  const split = splitFrontmatter(text);
  const data = split.data ?? {};
  const title =
    typeof data.title === 'string' && data.title.trim()
      ? data.title.replace(/[\r\n\t]+/g, ' ').slice(0, MAX_TITLE_LENGTH)
      : null;
  const icon =
    typeof data.icon === 'string' && data.icon && [...data.icon].length <= MAX_ICON_LENGTH ? data.icon : null;
  const kind = FILE_KINDS.has(data.kind as PageKind) ? (data.kind as PageKind) : null;
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) if (!MANAGED_KEYS.has(key)) extra[key] = value;
  const aliases = (
    Array.isArray(data.aliases) ? data.aliases : typeof data.aliases === 'string' ? [data.aliases] : []
  )
    .filter((alias): alias is string => typeof alias === 'string' && alias.trim().length > 0)
    .map((alias) => alias.trim());
  const cover = validCover(data.cover);
  const tags = readTags(data.tags ?? data.tag);
  const database = kind === 'database' ? normalizeDatabase(data.database) : null;
  const taken: Record<string, boolean> = {
    title: title !== null,
    icon: icon !== null,
    cover: cover !== null,
    kind: kind !== null,
    tags: tags.length > 0,
    tag: tags.length > 0 && (data.tags ?? null) === null,
    database: database !== null,
  };
  return {
    title,
    icon,
    cover,
    kind,
    tags,
    database,
    data,
    extra,
    source: {
      keyOrder: Object.keys(data),
      rawData: split.data,
      rawHead: split.head,
      rawYaml: split.yaml,
      body: split.body,
      aliases,
      unread: Object.fromEntries(
        Object.entries(data).filter(([key]) => MANAGED_KEYS.has(key) && !taken[key]),
      ),
    },
    body: split.body,
    error: split.error,
  };
}

// the title a file implies on its own, so frontmatter only carries a title when it differs
export function impliedTitle(fileBase: string, dailyDate: string | null): string {
  const date = dailyDate ? parseDateKey(dailyDate) : null;
  return date ? dailyTitle(date) : fileBase;
}

export function managedFrontmatter(
  page: PageMeta,
  fileBase: string,
  parentDatabase: DatabaseDef | null,
): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const title = displayTitle(page);
  if (title !== impliedTitle(fileBase, page.dailyDate)) out.set('title', title);
  if (page.icon && page.kind !== 'canvas') out.set('icon', page.icon);
  if (page.cover && page.kind !== 'canvas') out.set('cover', page.cover);
  if (FILE_KINDS.has(page.kind)) out.set('kind', page.kind);
  if (page.tags.length > 0) out.set('tags', [...page.tags]);
  for (const prop of parentDatabase?.properties ?? []) {
    const value = writeProperty(prop, page.properties[prop.id]);
    if (value !== undefined) out.set(prop.name, value);
  }
  if (page.kind === 'database' && page.database) out.set('database', databaseToYaml(page.database));
  return out;
}

// keeps the order and unknown keys of the existing frontmatter, adds new keys at the end
export function composeFrontmatter(
  managed: Map<string, unknown>,
  extra: Record<string, unknown>,
  source: PageSource | null,
): Record<string, unknown> {
  const keyOrder = source?.keyOrder ?? [];
  // morrow's own values win over other keys of the same name
  const values = new Map<string, unknown>(managed);
  for (const [key, value] of [...Object.entries(extra), ...Object.entries(source?.unread ?? {})])
    if (!values.has(key)) values.set(key, value);
  // a key keeps the spelling its file already uses, so date stays date rather than turning into Date
  const spellings = new Map<string, string>();
  for (const key of keyOrder) if (!spellings.has(key.toLowerCase())) spellings.set(key.toLowerCase(), key);
  const named = new Map<string, unknown>();
  for (const [key, value] of values) {
    const existing = keyOrder.includes(key) ? key : spellings.get(key.toLowerCase());
    const spelling = existing && (existing === key || !values.has(existing)) ? existing : key;
    named.set(named.has(spelling) ? key : spelling, value);
  }
  // a date written with a time zone is read as the time here, and its file keeps it as written until it changes
  for (const [key, value] of named) {
    const written = source?.rawData?.[key];
    if (typeof written === 'string' && written !== value && readDateText(written) === value)
      named.set(key, written);
  }
  const out: Record<string, unknown> = {};
  for (const key of keyOrder) if (named.has(key)) out[key] = named.get(key);
  for (const [key, value] of named) if (!Object.hasOwn(out, key)) out[key] = value;
  return out;
}

export function renderPageText(
  frontmatter: Record<string, unknown>,
  source: PageSource | null,
  body: string,
): string {
  if (source?.rawData && source.rawHead && sameValue(frontmatter, source.rawData))
    return source.rawHead + body;
  if (source?.rawData && source.rawHead) {
    const updated = updateFrontmatter(source.rawYaml, source.rawData, frontmatter, body);
    if (updated !== null) return updated;
  }
  return joinFrontmatter(frontmatter, body);
}

export function writeProperty(prop: PropDef, value: PropValue | undefined): unknown {
  if (value === null || value === undefined || value === '') return undefined;
  // computed every time, never written, but for a time the row came with
  if (isRowTime(prop.type)) return readDateText(value) ?? undefined;
  if (COMPUTED_TYPES.has(prop.type)) return undefined;
  switch (prop.type) {
    case 'number':
      return typeof value === 'number' ? value : undefined;
    // as it shows, TASK-12, so the file reads well in other apps. a number alone stays a number
    case 'uniqueId': {
      const number = parseUniqueId(value);
      return number === null ? undefined : prop.prefix ? formatUniqueId(prop, number) : number;
    }
    case 'checkbox':
      return value === true ? true : undefined;
    case 'select':
    case 'status': {
      const option = prop.options.find((candidate) => candidate.id === value);
      return option?.name;
    }
    case 'relation': {
      // links in the frontmatter, the way obsidian writes them, so the related pages show up in its graph too
      const targets = (Array.isArray(value) ? value : [String(value)]).filter(Boolean);
      return targets.length ? targets.map((target) => `[[${target}]]`) : undefined;
    }
    case 'files': {
      // links to the files in the vault, the way obsidian writes a file property
      const paths = (Array.isArray(value) ? value : [String(value)]).filter(Boolean);
      return paths.length ? paths.map((path) => `[[${path}]]`) : undefined;
    }
    case 'multiSelect': {
      const names = (Array.isArray(value) ? value : [])
        .map((id) => prop.options.find((option) => option.id === id)?.name)
        .filter((name): name is string => typeof name === 'string');
      return names.length > 0 ? names : undefined;
    }
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

// reads a frontmatter value as the property's type, adding select options it has not seen yet
export function readProperty(
  prop: PropDef,
  raw: unknown,
  newOptionId: () => string,
): { value: PropValue; added: SelectOption[] } {
  const added: SelectOption[] = [];
  const optionFor = (name: string): string => {
    const known = [...prop.options, ...added].find(
      (option) => option.name.toLowerCase() === name.toLowerCase(),
    );
    if (known) return known.id;
    const option: SelectOption = {
      id: newOptionId(),
      name: name.slice(0, 200),
      color: AUTO_COLORS[(prop.options.length + added.length) % AUTO_COLORS.length]!,
      // a status written by hand in a row's file joins the stage its name sounds like
      ...(prop.type === 'status' ? { group: guessStatusGroup(name) } : {}),
    };
    added.push(option);
    return option.id;
  };
  if (isRowTime(prop.type)) return { value: readDateText(raw), added };
  if (COMPUTED_TYPES.has(prop.type)) return { value: null, added };
  switch (prop.type) {
    case 'number': {
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
      return { value: Number.isFinite(value) && raw !== '' ? value : null, added };
    }
    case 'uniqueId':
      return { value: parseUniqueId(raw), added };
    case 'checkbox':
      return {
        value: raw === true || (typeof raw === 'string' && /^(true|yes|x)$/i.test(raw.trim())),
        added,
      };
    case 'select':
    case 'status': {
      const name = scalarText(Array.isArray(raw) ? raw[0] : raw);
      return { value: name ? optionFor(name) : null, added };
    }
    case 'multiSelect': {
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
      const ids = list
        .map(scalarText)
        .filter((name): name is string => !!name)
        .map(optionFor);
      return { value: ids.length ? [...new Set(ids)] : null, added };
    }
    case 'files':
    case 'relation': {
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/,(?![^[]*\]\])/) : [];
      const targets = list
        .map(scalarText)
        .map((text) =>
          (text ?? '')
            .replace(/^\[\[|\]\]$/g, '')
            .split('|')[0]!
            .trim(),
        )
        .filter(Boolean);
      return { value: targets.length ? [...new Set(targets)].slice(0, 500) : null, added };
    }
    case 'date':
      // as written, with its time and the day it runs to, so saving the row never cuts them off
      return { value: readDateText(raw), added };
    default: {
      const text = scalarText(raw);
      return { value: text || null, added };
    }
  }
}

// moves a row's values for the database's properties out of its other frontmatter, matching names the way
// obsidian does, without caring about case. adds the select options it meets to the properties it is given
export function takeProperties(
  database: DatabaseDef,
  extra: Record<string, unknown>,
  properties: Record<string, PropValue>,
  newOptionId: () => string,
): void {
  for (const prop of database.properties) {
    if (COMPUTED_TYPES.has(prop.type) && !isRowTime(prop.type)) continue;
    const key = findKey(extra, prop.name);
    if (key === undefined) continue;
    const raw = extra[key];
    const read = readProperty(prop, raw, newOptionId);
    if (read.added.length) prop.options.push(...read.added);
    if (read.value !== null) properties[prop.id] = read.value;
    // a value the property can not hold, like a date written in words, stays so saving never drops it
    if (read.value !== null || raw === null || raw === '') delete extra[key];
  }
}

function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

// a filter, with the ones in it when it is a group, only saying it is off when it is
function filterToYaml({ off, ...filter }: FilterNode): Record<string, unknown> {
  return {
    ...filter,
    ...(isFilterGroup(filter) ? { rules: filter.rules.map(filterToYaml) } : {}),
    ...(off ? { off } : {}),
  };
}

function databaseToYaml(database: DatabaseDef): Record<string, unknown> {
  return {
    properties: database.properties.map((prop) => ({
      id: prop.id,
      name: prop.name,
      type: prop.type,
      // only a status's options have a stage
      ...(prop.options.length
        ? {
            options: prop.options.map(({ group, ...option }) =>
              prop.type === 'status' && group ? { ...option, group } : option,
            ),
          }
        : {}),
      ...(prop.type === 'formula' && prop.formula ? { formula: prop.formula } : {}),
      ...(prop.display ? { display: prop.display } : {}),
      // a total or colour chosen is kept even while the number shows plainly, and even when it matches the
      // default, so changing how it shows or its format later reads the same after a reload as before
      ...(prop.max ? { max: prop.max } : {}),
      ...(prop.color ? { color: prop.color } : {}),
      ...(prop.format && prop.format !== 'number' ? { format: prop.format } : {}),
      ...(prop.decimals !== undefined ? { decimals: prop.decimals } : {}),
      ...(prop.type === 'text' && prop.wrap ? { wrap: true } : {}),
      ...(prop.type === 'relation' && prop.relation ? { relation: prop.relation } : {}),
      ...(prop.type === 'relation' && prop.relation && prop.backProp ? { backProp: prop.backProp } : {}),
      ...(prop.type === 'relation' && prop.limit === 1 ? { limit: 1 } : {}),
      ...(prop.type === 'relation' && prop.showProps?.length ? { showProps: [...prop.showProps] } : {}),
      ...(prop.type === 'rollup' && prop.rollup ? { rollup: { ...prop.rollup } } : {}),
      ...(prop.type === 'button' && prop.button ? { button: buttonToYaml(prop.button) } : {}),
      ...(prop.type === 'formula' && prop.notify ? { notify: true } : {}),
      ...(prop.type === 'formula' && prop.notify && prop.notifyWhen ? { notifyWhen: prop.notifyWhen } : {}),
      ...(prop.type === 'uniqueId' && prop.prefix ? { prefix: prop.prefix } : {}),
      ...(prop.type === 'uniqueId' && prop.nextNumber ? { nextNumber: prop.nextNumber } : {}),
      ...(prop.type === 'date' && prop.dateStyle ? { dateStyle: prop.dateStyle } : {}),
      ...(prop.type === 'date' && prop.dateStyle === 'custom' && prop.datePattern
        ? { datePattern: prop.datePattern }
        : {}),
      ...(prop.type === 'date' && prop.timeStyle ? { timeStyle: prop.timeStyle } : {}),
      ...(prop.type === 'date' && prop.timeZone ? { timeZone: prop.timeZone } : {}),
      ...(prop.type === 'date' && prop.remind?.length ? { remind: [...prop.remind] } : {}),
    })),
    views: database.views.map((view) => ({
      id: view.id,
      name: view.name,
      type: view.type,
      ...(view.filters.length ? { filters: view.filters.map(filterToYaml) } : {}),
      ...(view.filterMatch === 'any' ? { filterMatch: 'any' } : {}),
      ...(view.sorts.length ? { sorts: view.sorts.map((sort) => ({ ...sort })) } : {}),
      ...(view.groupBy ? { groupBy: view.groupBy } : {}),
      ...(view.groupBy && view.groupStep !== undefined ? { groupStep: view.groupStep } : {}),
      ...(view.groupBy && view.subGroupBy ? { subGroupBy: view.subGroupBy } : {}),
      ...(view.linked ? { linked: true } : {}),
      ...(view.source ? { source: view.source } : {}),
      ...(view.source && view.sourceView ? { sourceView: view.sourceView } : {}),
      ...(view.totals && Object.keys(view.totals).length ? { totals: { ...view.totals } } : {}),
      ...(view.dateProp ? { dateProp: view.dateProp } : {}),
      ...(view.endProp ? { endProp: view.endProp } : {}),
      ...(view.hidden.length ? { hidden: [...view.hidden] } : {}),
      ...(view.widths && Object.keys(view.widths).length ? { widths: { ...view.widths } } : {}),
      ...(view.columns?.length ? { columns: [...view.columns] } : {}),
      ...(view.groupOrder?.length ? { groupOrder: [...view.groupOrder] } : {}),
      ...(view.hiddenGroups?.length ? { hiddenGroups: [...view.hiddenGroups] } : {}),
      ...(view.collapsedGroups?.length ? { collapsedGroups: [...view.collapsedGroups] } : {}),
      ...(view.hideEmptyGroups ? { hideEmptyGroups: true } : {}),
      ...(view.limit !== undefined ? { limit: view.limit } : {}),
      ...(view.frozen ? { frozen: view.frozen } : {}),
      ...(view.frozenRows ? { frozenRows: view.frozenRows } : {}),
      ...(view.widgets ? { widgets: view.widgets.map((widget) => ({ ...widget })) } : {}),
      ...(view.wrap !== undefined ? { wrap: view.wrap } : {}),
      ...(view.groupCalc
        ? {
            groupCalc: {
              total: view.groupCalc.total,
              ...(view.groupCalc.prop ? { prop: view.groupCalc.prop } : {}),
            },
          }
        : {}),
      ...(view.colorRules?.length
        ? {
            colorRules: view.colorRules.map((rule) => ({
              id: rule.id,
              color: rule.color,
              ...(rule.cell ? { cell: rule.cell } : {}),
              ...(rule.match === 'any' ? { match: 'any' } : {}),
              conditions: rule.conditions.map((condition) => ({ ...condition })),
            })),
          }
        : {}),
      ...(view.chart ? { chart: chartToYaml(view.chart) } : {}),
      ...(view.cards ? { cards: { ...view.cards } } : {}),
    })),
    ...(database.automations?.length
      ? {
          automations: database.automations.map(automationToYaml),
        }
      : {}),
    ...(database.uniqueNames ? { uniqueNames: true } : {}),
    ...(database.openIn ? { openIn: database.openIn } : {}),
    ...(database.titleName ? { titleName: database.titleName } : {}),
    ...(database.defaultTemplate ? { defaultTemplate: database.defaultTemplate } : {}),
    ...(database.description ? { description: database.description } : {}),
    ...(database.description && database.hideDescription ? { hideDescription: true } : {}),
    ...(database.layout && Object.keys(database.layout).length ? { layout: { ...database.layout } } : {}),
    ...(database.subItems
      ? { subItems: { parent: database.subItems.parent, children: database.subItems.children } }
      : {}),
    ...(database.dependencies
      ? {
          dependencies: {
            blockedBy: database.dependencies.blockedBy,
            blocking: database.dependencies.blocking,
            ...(database.dependencies.shift && database.dependencies.shift !== 'overlap'
              ? { shift: database.dependencies.shift }
              : {}),
          },
        }
      : {}),
  };
}

// a chart's settings, only the ones that differ from what a chart does when they are missing
function chartToYaml(chart: ChartDef): Record<string, unknown> {
  return {
    kind: chart.kind,
    ...(chart.x ? { x: chart.x } : {}),
    y: chart.y,
    ...(chart.y !== 'count' && chart.yProp ? { yProp: chart.yProp } : {}),
    ...(chart.series ? { series: chart.series } : {}),
    ...(chart.dateUnit ? { dateUnit: chart.dateUnit } : {}),
    ...(chart.sort ? { sort: chart.sort } : {}),
    ...(chart.palette && chart.palette !== 'auto' ? { palette: chart.palette } : {}),
    ...(chart.stacked ? { stacked: true } : {}),
    ...(chart.omitEmpty ? { omitEmpty: true } : {}),
  };
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
    );
  }
  return false;
}
