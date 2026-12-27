import { normalizeAutomations } from './automations';
import { cleanReminds, DATE_STYLES, TIME_STYLES, validZoneName } from './dates';
import { normalizeButton } from './buttons';
import type { ButtonDef } from './buttons';
import { isRecord, validateDoc } from './doc';
import { normalizeExtra } from './vault/frontmatter';
import { CARD_RATIO, CARD_SIZE } from './cards';
import {
  CARD_IMAGES,
  CHART_KINDS,
  CHART_PALETTES,
  COLORS,
  DATE_UNITS,
  FILTER_OPS,
  MAX_DECIMALS,
  MAX_ICON_LENGTH,
  NUMBER_FORMATS,
  MAX_TITLE_LENGTH,
  PAGE_KINDS,
  PROP_TYPES,
  ROLLUP_CALCS,
  ROW_PLACES,
  SCHEMA_VERSION,
  STATUS_GROUPS,
  TOTALS,
  validCover,
  VIEW_TYPES,
  WIDGET_KINDS,
  OPEN_ROWS_IN,
} from './model';
import type {
  CardsDef,
  ChartDef,
  ChartKind,
  ChartPalette,
  ColorName,
  ColorRule,
  DatabaseDef,
  DateUnit,
  DocNode,
  FilterNode,
  FilterOp,
  FilterRule,
  GroupCalc,
  NumberFormat,
  PageId,
  PageKind,
  PageMeta,
  PropDef,
  PropType,
  PropValue,
  StatusGroup,
  Total,
  RollupCalc,
  RowPlace,
  RollupDef,
  ViewDef,
  ViewType,
  Widget,
  WidgetKind,
  OpenRowsIn,
} from './model';
import { fail, ok } from './result';
import { guessStatusGroup } from './status';
import { cleanPrefix, MAX_UNIQUE_ID } from './uniqueId';
import type { Result } from './result';

export interface RawWorkspace {
  pages: unknown[];
  docs: Record<string, unknown>;
}

export interface LoadedWorkspace {
  pages: PageMeta[];
  docs: Record<PageId, DocNode>;
  // records that could not be read, reported to the user and left untouched in storage
  problems: string[];
  // pages whose stored content failed validation, opened read only so nothing overwrites it
  unreadable: PageId[];
}

// each entry upgrades data from version n to n + 1
const MIGRATIONS: Record<number, (data: RawWorkspace) => RawWorkspace> = {
  // version 2 added stored files and page history, pages and documents kept their shape
  1: (data) => data,
  // version 3 added tags, database properties and new page kinds, normalizePage fills their defaults
  2: (data) => data,
};

export function migrate(version: number, data: RawWorkspace): Result<RawWorkspace> {
  if (!Number.isInteger(version) || version < 1) return fail('The data has an unknown format version.');
  if (version > SCHEMA_VERSION) {
    return fail(
      `This data was written by a newer version of Morrow (format ${version}). Please update Morrow.`,
    );
  }
  let current = data;
  for (let v = version; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) return fail(`No migration from format ${v}.`);
    current = step(current);
  }
  return ok(current);
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// fills safe defaults for missing optional fields, rejects records without a usable id
export function normalizePage(raw: unknown): PageMeta | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return null;
  const num = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const updatedAt = num(raw.updatedAt, num(raw.createdAt, 0));
  const icon =
    typeof raw.icon === 'string' && raw.icon && [...raw.icon].length <= MAX_ICON_LENGTH ? raw.icon : null;
  return {
    id: raw.id,
    parentId:
      typeof raw.parentId === 'string' && ID_PATTERN.test(raw.parentId) && raw.parentId !== raw.id
        ? raw.parentId
        : null,
    title:
      typeof raw.title === 'string' ? raw.title.replace(/[\r\n\t]+/g, ' ').slice(0, MAX_TITLE_LENGTH) : '',
    icon,
    kind: PAGE_KINDS.includes(raw.kind as PageKind) ? (raw.kind as PageKind) : 'page',
    order: num(raw.order, 0),
    createdAt: num(raw.createdAt, updatedAt),
    updatedAt,
    trashedAt: typeof raw.trashedAt === 'number' && Number.isFinite(raw.trashedAt) ? raw.trashedAt : null,
    archivedAt: typeof raw.archivedAt === 'number' && Number.isFinite(raw.archivedAt) ? raw.archivedAt : null,
    hideTasks: raw.hideTasks === true,
    favorite: raw.favorite === true,
    dailyDate:
      typeof raw.dailyDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dailyDate) ? raw.dailyDate : null,
    lastOpenedAt:
      typeof raw.lastOpenedAt === 'number' && Number.isFinite(raw.lastOpenedAt) ? raw.lastOpenedAt : null,
    tags: Array.isArray(raw.tags)
      ? [...new Set(raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.length > 0))]
      : [],
    properties: normalizeProperties(raw.properties),
    extra: normalizeExtra(raw.extra),
    database: normalizeDatabase(raw.database),
    cover: validCover(raw.cover),
    encrypted: raw.encrypted === true,
  };
}

const MAX_NAME_LENGTH = 200;

const nameOf = (value: unknown, fallback: string) =>
  typeof value === 'string' ? value.slice(0, MAX_NAME_LENGTH) : fallback;
const validId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value);
const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);

function normalizeValue(value: unknown): PropValue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as string[];
  return undefined;
}

function normalizeProperties(raw: unknown): Record<string, PropValue> {
  if (!isRecord(raw)) return {};
  const result: Record<string, PropValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    const normalized = normalizeValue(value);
    if (ID_PATTERN.test(key) && normalized !== undefined) result[key] = normalized;
  }
  return result;
}

function normalizeProp(raw: Record<string, unknown>): PropDef | null {
  if (!validId(raw.id) || !PROP_TYPES.includes(raw.type as PropType)) return null;
  // only numbers and formulas are shown as bars and rings or read as money and percents
  const numeric = raw.type === 'number' || raw.type === 'formula';
  return {
    id: raw.id,
    name: nameOf(raw.name, ''),
    type: raw.type as PropType,
    options: records(raw.options)
      .filter((option) => validId(option.id))
      .map((option) => ({
        id: option.id as string,
        name: nameOf(option.name, ''),
        color: COLORS.includes(option.color as ColorName) ? (option.color as ColorName) : 'gray',
        // every option of a status is in a stage, one written without one is put where its name says
        ...(raw.type === 'status'
          ? {
              group: STATUS_GROUPS.includes(option.group as StatusGroup)
                ? (option.group as StatusGroup)
                : guessStatusGroup(nameOf(option.name, '')),
            }
          : {}),
      })),
    ...(raw.type === 'formula' && typeof raw.formula === 'string'
      ? { formula: raw.formula.slice(0, 2000) }
      : {}),
    ...(numeric && (raw.display === 'bar' || raw.display === 'ring') ? { display: raw.display } : {}),
    ...(numeric && COLORS.includes(raw.color as ColorName) ? { color: raw.color as ColorName } : {}),
    ...(numeric && raw.format !== 'number' && NUMBER_FORMATS.includes(raw.format as NumberFormat)
      ? { format: raw.format as NumberFormat }
      : {}),
    ...(numeric &&
    typeof raw.decimals === 'number' &&
    Number.isInteger(raw.decimals) &&
    raw.decimals >= 0 &&
    raw.decimals <= MAX_DECIMALS
      ? { decimals: raw.decimals }
      : {}),
    ...(raw.wrap === true && raw.type === 'text' ? { wrap: true } : {}),
    ...(raw.type === 'relation' && validId(raw.relation) ? { relation: raw.relation as string } : {}),
    ...(raw.type === 'relation' && validId(raw.relation) && validId(raw.backProp)
      ? { backProp: raw.backProp as string }
      : {}),
    ...(raw.type === 'relation' && raw.limit === 1 ? { limit: 1 as const } : {}),
    ...(raw.type === 'relation' && Array.isArray(raw.showProps) && raw.showProps.some(validId)
      ? { showProps: [...new Set(raw.showProps.filter(validId))].slice(0, 20) }
      : {}),
    ...(raw.type === 'rollup' ? normalizeRollup(raw.rollup) : {}),
    ...(raw.type === 'button' ? normalizeButtonProp(raw.button) : {}),
    ...(raw.type === 'formula' && raw.notify === true ? { notify: true } : {}),
    ...(raw.type === 'formula' && typeof raw.notifyWhen === 'string' && raw.notifyWhen.trim()
      ? { notifyWhen: raw.notifyWhen.slice(0, 100) }
      : {}),
    ...(numeric && typeof raw.max === 'number' && Number.isFinite(raw.max) && raw.max > 0
      ? { max: raw.max }
      : {}),
    ...(raw.type === 'uniqueId' && cleanPrefix(raw.prefix) ? { prefix: cleanPrefix(raw.prefix) } : {}),
    ...(raw.type === 'uniqueId' &&
    typeof raw.nextNumber === 'number' &&
    Number.isInteger(raw.nextNumber) &&
    raw.nextNumber > 1 &&
    raw.nextNumber <= MAX_UNIQUE_ID + 1
      ? { nextNumber: raw.nextNumber }
      : {}),
    ...(raw.type === 'date' ? normalizeDateOptions(raw) : {}),
  };
}

// how a date property shows and reminds, each kept only when it is one morrow can use
function normalizeDateOptions(raw: Record<string, unknown>): Partial<PropDef> {
  const reminds = cleanReminds(raw.remind);
  const pattern = typeof raw.datePattern === 'string' ? raw.datePattern.trim().slice(0, 100) : '';
  return {
    ...(DATE_STYLES.includes(raw.dateStyle as never) && (raw.dateStyle !== 'custom' || pattern)
      ? { dateStyle: raw.dateStyle as PropDef['dateStyle'] }
      : {}),
    ...(raw.dateStyle === 'custom' && pattern ? { datePattern: pattern } : {}),
    ...(TIME_STYLES.includes(raw.timeStyle as never)
      ? { timeStyle: raw.timeStyle as PropDef['timeStyle'] }
      : {}),
    ...(validZoneName(raw.timeZone) ? { timeZone: raw.timeZone } : {}),
    ...(reminds.length ? { remind: reminds } : {}),
  };
}

// a property a view refers to by id, or title, created or updated
const propRef = (value: unknown) => (typeof value === 'string' && value.length <= 64 ? value : null);

// how many colour rules a view keeps, and how many conditions each one tests
export const MAX_COLOR_RULES = 50;
export const MAX_COLOR_CONDITIONS = 20;

// a button keeps what it says and its steps, the ones that make no sense dropped
function normalizeButtonProp(raw: unknown): { button?: ButtonDef } {
  const button = normalizeButton(raw);
  return button ? { button } : {};
}

// a rollup needs the relation it rolls up, the property of the linked pages falls back to their names and the
// calculation to showing the values as they are
function normalizeRollup(raw: unknown): { rollup?: RollupDef } {
  if (!isRecord(raw) || !validId(raw.relation)) return {};
  return {
    rollup: {
      relation: raw.relation,
      property: validId(raw.property) ? raw.property : 'title',
      calc: ROLLUP_CALCS.includes(raw.calc as RollupCalc) ? (raw.calc as RollupCalc) : 'showOriginal',
    },
  };
}

function normalizeView(raw: Record<string, unknown>): ViewDef | null {
  if (!validId(raw.id) || !VIEW_TYPES.includes(raw.type as ViewType)) return null;
  return {
    id: raw.id,
    name: nameOf(raw.name, ''),
    type: raw.type as ViewType,
    filters: normalizeViewFilters(raw.filters),
    ...(raw.filterMatch === 'any' ? { filterMatch: 'any' as const } : {}),
    sorts: records(raw.sorts).flatMap((sort) => {
      const prop = propRef(sort.prop);
      return prop
        ? [{ prop, dir: sort.dir === 'desc' ? ('desc' as const) : ('asc' as const), ...switchedOff(sort) }]
        : [];
    }),
    groupBy: propRef(raw.groupBy),
    ...(propRef(raw.subGroupBy) ? { subGroupBy: propRef(raw.subGroupBy) } : {}),
    ...(raw.linked === true ? { linked: true } : {}),
    ...(validId(raw.source) ? { source: raw.source } : {}),
    ...(validId(raw.source) && validId(raw.sourceView) ? { sourceView: raw.sourceView } : {}),
    ...(isRecord(raw.totals) ? normalizeTotals(raw.totals) : {}),
    dateProp: propRef(raw.dateProp),
    ...(propRef(raw.endProp) ? { endProp: propRef(raw.endProp) } : {}),
    hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((id): id is string => propRef(id) !== null) : [],
    ...(isRecord(raw.widths) ? { widths: normalizeWidths(raw.widths) } : {}),
    ...groupSettings(raw),
    ...(typeof raw.groupStep === 'number' && raw.groupStep >= 0 && Number.isFinite(raw.groupStep)
      ? { groupStep: raw.groupStep }
      : {}),
    ...(Array.isArray(raw.widgets) ? { widgets: normalizeWidgets(raw.widgets) } : {}),
    ...(typeof raw.limit === 'number' && Number.isInteger(raw.limit) && raw.limit >= 0 && raw.limit <= 10_000
      ? { limit: raw.limit }
      : {}),
    ...(typeof raw.frozen === 'number' && Number.isInteger(raw.frozen) && raw.frozen > 0 && raw.frozen <= 20
      ? { frozen: raw.frozen }
      : {}),
    ...(typeof raw.frozenRows === 'number' &&
    Number.isInteger(raw.frozenRows) &&
    raw.frozenRows > 0 &&
    raw.frozenRows <= 20
      ? { frozenRows: raw.frozenRows }
      : {}),
    ...(Array.isArray(raw.columns)
      ? {
          columns: raw.columns
            .filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 64)
            .slice(0, 200),
        }
      : {}),
    ...(typeof raw.wrap === 'boolean' ? { wrap: raw.wrap } : {}),
    ...(isRecord(raw.groupCalc) ? normalizeGroupCalc(raw.groupCalc) : {}),
    ...(Array.isArray(raw.colorRules) ? normalizeColorRules(raw.colorRules) : {}),
    ...(isRecord(raw.chart) ? { chart: normalizeChart(raw.chart) } : {}),
    ...(isRecord(raw.cards) ? normalizeCards(raw.cards) : {}),
  };
}

// how a gallery's cards look, a size or a shape out of reach is brought to the nearest there is
function normalizeCards(raw: Record<string, unknown>): { cards?: CardsDef } {
  const within = (value: unknown, { min, max }: { min: number; max: number }) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
  const size = within(raw.size, CARD_SIZE);
  const ratio = within(raw.ratio, CARD_RATIO);
  const prop = propRef(raw.imageProp);
  const image = CARD_IMAGES.find((name) => name === raw.image && (name !== 'property' || prop));
  const cards: CardsDef = {
    ...(size !== undefined ? { size } : {}),
    ...(image ? { image } : {}),
    ...(image === 'property' && prop ? { imageProp: prop } : {}),
    ...(raw.fit === 'contain' ? { fit: 'contain' } : {}),
    ...(ratio !== undefined ? { ratio } : {}),
    ...(raw.beside === true ? { beside: true } : {}),
  };
  return Object.keys(cards).length ? { cards } : {};
}

const switchedOff = (raw: Record<string, unknown>) => (raw.off === true ? { off: true } : {});

// groups inside one another past this are left out, no one could follow them
const MAX_GROUPS_READ = 12;

// a view's filters, conditions and groups of them
function normalizeViewFilters(raw: unknown, depth = 0): FilterNode[] {
  return records(raw).flatMap((filter): FilterNode[] => {
    if (!Array.isArray(filter.rules))
      return normalizeFilters([filter]).map((rule) => ({ ...rule, ...switchedOff(filter) }));
    if (!validId(filter.id) || depth === MAX_GROUPS_READ) return [];
    const name = nameOf(filter.name, '');
    return [
      {
        id: filter.id,
        match: filter.match === 'any' ? 'any' : 'all',
        rules: normalizeViewFilters(filter.rules, depth + 1),
        ...(name ? { name } : {}),
        ...switchedOff(filter),
      },
    ];
  });
}

// a chart view's chart, with what morrow doesn't know left at its default. a total other than a count needs
// the property it works out over
function normalizeChart(raw: Record<string, unknown>): ChartDef {
  const yProp = propRef(raw.yProp);
  const y = TOTALS.includes(raw.y as Total) && raw.y !== 'count' && yProp ? (raw.y as Total) : 'count';
  const series = propRef(raw.series);
  return {
    kind: CHART_KINDS.includes(raw.kind as ChartKind) ? (raw.kind as ChartKind) : 'bar',
    x: propRef(raw.x),
    y,
    ...(y !== 'count' && yProp ? { yProp } : {}),
    ...(series ? { series } : {}),
    ...(DATE_UNITS.includes(raw.dateUnit as DateUnit) ? { dateUnit: raw.dateUnit as DateUnit } : {}),
    ...(raw.sort === 'high' || raw.sort === 'low' ? { sort: raw.sort } : {}),
    ...(CHART_PALETTES.includes(raw.palette as ChartPalette) ? { palette: raw.palette as ChartPalette } : {}),
    ...(raw.stacked === true ? { stacked: true } : {}),
    ...(raw.omitEmpty === true ? { omitEmpty: true } : {}),
  };
}

// the conditions of a view's filters or of its colour rules, only the ones morrow can test
function normalizeFilters(raw: unknown): FilterRule[] {
  return records(raw).flatMap((filter) => {
    const prop = propRef(filter.prop);
    const value = normalizeValue(filter.value);
    if (!validId(filter.id) || !prop || !FILTER_OPS.has(filter.op as FilterOp) || value === undefined)
      return [];
    return [{ id: filter.id, prop, op: filter.op as FilterOp, value }];
  });
}

// the colours a view gives rows or cells by conditions, a rule with a colour morrow doesn't have is dropped
function normalizeColorRules(raw: unknown[]): { colorRules?: ColorRule[] } {
  const colorRules = records(raw)
    .slice(0, MAX_COLOR_RULES)
    .flatMap((rule): ColorRule[] => {
      if (!validId(rule.id) || !COLORS.includes(rule.color as ColorName)) return [];
      const cell = propRef(rule.cell);
      return [
        {
          id: rule.id,
          color: rule.color as ColorName,
          ...(cell ? { cell } : {}),
          match: rule.match === 'any' ? 'any' : 'all',
          conditions: normalizeFilters(rule.conditions).slice(0, MAX_COLOR_CONDITIONS),
        },
      ];
    });
  return colorRules.length ? { colorRules } : {};
}

// what the head of each group works out, only a kind morrow knows. a count is what a group shows anyway, and
// every other kind but none needs the property it works out over
function normalizeGroupCalc(raw: Record<string, unknown>): { groupCalc?: GroupCalc } {
  const total = raw.total;
  const prop = typeof raw.prop === 'string' && raw.prop.length > 0 && raw.prop.length <= 64 ? raw.prop : null;
  if (total === 'none') return { groupCalc: { total: 'none' } };
  if (total === 'count' || !TOTALS.includes(total as Total) || !prop) return {};
  return { groupCalc: { total: total as Total, prop } };
}

function normalizeWidgets(raw: unknown[]): Widget[] {
  return raw.slice(0, 40).flatMap((item) => {
    if (!isRecord(item) || !validId(item.id) || !WIDGET_KINDS.includes(item.kind as WidgetKind)) return [];
    return [
      {
        id: item.id,
        kind: item.kind as WidgetKind,
        prop: typeof item.prop === 'string' && item.prop.length <= 64 ? item.prop : null,
        ...(typeof item.title === 'string' && item.title.trim() ? { title: item.title.slice(0, 80) } : {}),
        ...(item.wide === true ? { wide: true } : {}),
      },
    ];
  });
}

function groupSettings(raw: Record<string, unknown>): Partial<ViewDef> {
  const keys = (value: unknown) =>
    Array.isArray(value)
      ? value
          .filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 64)
          .slice(0, 200)
      : [];
  const out: Partial<ViewDef> = {};
  if (keys(raw.groupOrder).length) out.groupOrder = keys(raw.groupOrder);
  if (keys(raw.hiddenGroups).length) out.hiddenGroups = keys(raw.hiddenGroups);
  if (keys(raw.collapsedGroups).length) out.collapsedGroups = keys(raw.collapsedGroups);
  if (raw.hideEmptyGroups === true) out.hideEmptyGroups = true;
  return out;
}

// the totals at the foot of a table's columns, only the kinds morrow knows and only for real property ids
function normalizeTotals(raw: Record<string, unknown>): { totals?: Record<string, string> } {
  const known = new Set<string>(TOTALS);
  const totals = Object.fromEntries(
    Object.entries(raw)
      .filter(([key, value]) => key.length <= 64 && typeof value === 'string' && known.has(value))
      .slice(0, 200),
  ) as Record<string, string>;
  return Object.keys(totals).length ? { totals } : {};
}

export const MIN_COLUMN_WIDTH = 80;
export const MAX_COLUMN_WIDTH = 1200;

function normalizeWidths(raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw).slice(0, 200)) {
    if (key.length > 64 || typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[key] = Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, value)));
  }
  return out;
}

function rowLayout(raw: unknown): Pick<DatabaseDef, 'layout'> {
  if (!isRecord(raw)) return {};
  const places = Object.entries(raw)
    .slice(0, 500)
    .filter(([id, place]) => ID_PATTERN.test(id) && ROW_PLACES.includes(place as RowPlace));
  return places.length ? { layout: Object.fromEntries(places) as Record<string, RowPlace> } : {};
}

export function normalizeDatabase(raw: unknown): DatabaseDef | null {
  if (!isRecord(raw)) return null;
  return {
    properties: records(raw.properties).flatMap((prop) => normalizeProp(prop) ?? []),
    views: records(raw.views).flatMap((view) => normalizeView(view) ?? []),
    ...(Array.isArray(raw.automations) && raw.automations.length
      ? { automations: normalizeAutomations(raw.automations) }
      : {}),
    ...(raw.uniqueNames === true ? { uniqueNames: true } : {}),
    ...(OPEN_ROWS_IN.includes(raw.openIn as OpenRowsIn) ? { openIn: raw.openIn as OpenRowsIn } : {}),
    ...(typeof raw.titleName === 'string' && raw.titleName.trim()
      ? { titleName: raw.titleName.trim().slice(0, 200) }
      : {}),
    ...(validId(raw.defaultTemplate) ? { defaultTemplate: raw.defaultTemplate } : {}),
    ...(typeof raw.description === 'string' && raw.description.trim()
      ? { description: raw.description.trim().slice(0, 5000) }
      : {}),
    ...(raw.hideDescription === true ? { hideDescription: true } : {}),
    ...rowLayout(raw.layout),
    ...linkedPairs(raw),
  };
}

// sub-items and dependencies each name two relation properties of the database, kept only while both are
// still there as different relations, so deleting either one turns the feature off
function linkedPairs(raw: Record<string, unknown>): Pick<DatabaseDef, 'subItems' | 'dependencies'> {
  const relations = new Set(
    records(raw.properties)
      .filter((prop) => prop.type === 'relation' && validId(prop.id))
      .map((prop) => prop.id as string),
  );
  const pair = (value: unknown, a: string, b: string): [string, string] | null => {
    if (!isRecord(value)) return null;
    const first = value[a];
    const second = value[b];
    return validId(first) &&
      validId(second) &&
      first !== second &&
      relations.has(first) &&
      relations.has(second)
      ? [first, second]
      : null;
  };
  const out: Pick<DatabaseDef, 'subItems' | 'dependencies'> = {};
  const subItems = pair(raw.subItems, 'parent', 'children');
  if (subItems) out.subItems = { parent: subItems[0], children: subItems[1] };
  const dependencies = pair(raw.dependencies, 'blockedBy', 'blocking');
  if (dependencies) {
    const shift = isRecord(raw.dependencies) ? raw.dependencies.shift : undefined;
    out.dependencies = {
      blockedBy: dependencies[0],
      blocking: dependencies[1],
      ...(shift === 'keep' || shift === 'none' ? { shift } : {}),
    };
  }
  return out;
}

// validates every record independently so one bad record never blocks the rest
export function readWorkspace(version: number, raw: RawWorkspace): Result<LoadedWorkspace> {
  const migrated = migrate(version, raw);
  if (!migrated.ok) return migrated;
  const problems: string[] = [];
  const pages: PageMeta[] = [];
  const docs: Record<PageId, DocNode> = {};
  const unreadable: PageId[] = [];
  const seen = new Set<PageId>();
  for (const record of migrated.value.pages) {
    const page = normalizePage(record);
    if (!page) {
      problems.push('A page record could not be read and was skipped.');
      continue;
    }
    if (seen.has(page.id)) continue;
    seen.add(page.id);
    pages.push(page);
    const doc = migrated.value.docs[page.id];
    if (doc === undefined) continue;
    const valid = validateDoc(doc);
    if (valid.ok) docs[page.id] = valid.value;
    else {
      unreadable.push(page.id);
      problems.push(`The content of "${page.title || 'Untitled'}" could not be read: ${valid.error}`);
    }
  }
  return ok({ pages, docs, problems, unreadable });
}
