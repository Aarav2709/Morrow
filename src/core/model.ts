import type { Automation } from './automations';
import type { DateStyle, TimeStyle } from './dates';
import type { ButtonDef } from './buttons';
// workspace data model, plain json shared by storage, search, export and the editor

// bump when the persisted shape changes and add a migration in migrations.ts
export const SCHEMA_VERSION = 3;

export const MAX_TITLE_LENGTH = 500;
// an emoji, or a longer name of an icon: emoji:name for a picture of your own, icon:name:fill:colour for a
// flat one
export const MAX_ICON_LENGTH = 64;
// limits that keep hostile or corrupted documents from hanging the app
export const MAX_DOC_DEPTH = 64;
export const MAX_DOC_NODES = 200_000;
export const MAX_TREE_DEPTH = 256;

export type PageId = string;

// journal holds daily notes, templates holds reusable pages, databases and canvases have their own views
// a folder is only a place for pages, a folder in the vault with no note of its own
// a base shows pages from all over the vault and has none inside it, see core/bases
export type PageKind = 'page' | 'journal' | 'templates' | 'database' | 'canvas' | 'base' | 'folder';
export const PAGE_KINDS: readonly PageKind[] = [
  'page',
  'journal',
  'templates',
  'database',
  'canvas',
  'base',
  'folder',
];

export type PropType =
  | 'text'
  | 'number'
  | 'select'
  | 'multiSelect'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'files'
  | 'relation'
  | 'formula'
  | 'status'
  | 'uniqueId'
  | 'email'
  | 'phone'
  | 'place'
  | 'createdTime'
  | 'editedTime'
  | 'rollup'
  | 'button';
export const PROP_TYPES: readonly PropType[] = [
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'place',
  'files',
  'relation',
  'rollup',
  'formula',
  'uniqueId',
  'createdTime',
  'editedTime',
  'button',
];
// properties whose value is worked out from the row or its database rather than kept in the row's file
export const COMPUTED_TYPES: ReadonlySet<PropType> = new Set<PropType>([
  'formula',
  'rollup',
  'button',
  'createdTime',
  'editedTime',
]);
// properties whose values morrow gives itself, so nobody types one in a form, a bulk edit or an automation
export function isAutomatic(type: PropType): boolean {
  return COMPUTED_TYPES.has(type) || type === 'uniqueId';
}
// a database merged into another is kept inside it for its views to show, it is not one of the other's rows
export function isSourceOf(database: DatabaseDef | null | undefined, id: PageId): boolean {
  return database?.views?.some((view) => view.source === id) === true;
}
// the times every row has without being given them, when it was made and when it last changed
export function isRowTime(type: PropType | undefined): boolean {
  return type === 'createdTime' || type === 'editedTime';
}
// what a rollup works out from the values of a property of the pages a relation links to, as in notion: the
// values themselves, how many there are, and for numbers and dates a sum, a middle or the span of them
export const ROLLUP_CALCS = [
  'showOriginal',
  'showUnique',
  'countAll',
  'countValues',
  'countUnique',
  'countEmpty',
  'countNotEmpty',
  'percentEmpty',
  'percentNotEmpty',
  'checked',
  'unchecked',
  'percentChecked',
  'percentUnchecked',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'earliest',
  'latest',
  'dateRange',
] as const;
export type RollupCalc = (typeof ROLLUP_CALCS)[number];

export interface RollupDef {
  // the relation property of this database whose pages are rolled up, by id
  relation: string;
  // a property of the linked pages' database by id, or title for their names
  property: string;
  calc: RollupCalc;
}
export const COLORS = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
  'cyan',
  'indigo',
  'lime',
] as const;
export type ColorName = (typeof COLORS)[number];
// the colours given out by themselves, to new options and to tags. the ones added later are only picked,
// so a tag or an option keeps the colour it had before they came
export const AUTO_COLORS: readonly ColorName[] = COLORS.slice(0, 9);

// how a number reads: as typed, with its thousands set apart, as a percent of 1, or as money in a currency
export const NUMBER_FORMATS = [
  'number',
  'commas',
  'percent',
  'dollar',
  'real',
  'euro',
  'pound',
  'yen',
] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];
export const MAX_DECIMALS = 8;

// the stages every option of a status property falls into: still to do, in progress and complete
export const STATUS_GROUPS = ['todo', 'doing', 'done'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export interface SelectOption {
  id: string;
  name: string;
  color: ColorName;
  // the stage of an option of a status property, other properties' options have none
  group?: StatusGroup;
}

// the types whose values are picked from the property's own options
export function hasOptions(type: PropType): boolean {
  return type === 'select' || type === 'multiSelect' || type === 'status';
}

export interface PropDef {
  id: string;
  name: string;
  type: PropType;
  options: SelectOption[];
  // the expression a formula property computes, see core/formula
  formula?: string;
  // a number or formula shown as a bar or a ring filled to value out of max, see progressMax for the default
  display?: 'bar' | 'ring';
  max?: number;
  // the colour the bar or ring fills with, the accent colour when not set
  color?: ColorName;
  // how a number or a formula's number reads, as typed when not set
  format?: NumberFormat;
  // how many places after the decimal point a number keeps when it is shown
  decimals?: number;
  // a text property shown in full over as many lines as it takes, rather than cut off at the cell's edge
  wrap?: boolean;
  // a relation to the rows of one database, by its id, rather than to any page
  relation?: string;
  // the relation property in that database that points back here, making the two of them one two-way relation
  backProp?: string;
  // a relation that holds one page at most, a new one taking the place of the old. no limit when not set
  limit?: 1;
  // properties of the related rows shown in the cell after each one's name, by id
  showProps?: string[];
  // what a rollup property works out, not set until a relation is picked for it
  rollup?: RollupDef;
  // what a button property says and the steps a click on it runs, see core/buttons
  button?: ButtonDef;
  // a formula notifies when a row's value comes to say notifyWhen, or is true when that is empty
  notify?: boolean;
  notifyWhen?: string;
  // a unique id shows as its prefix, a dash and its number, such as TASK-12, or the number alone without one
  prefix?: string;
  // the number the next row of a unique id gets, kept so a deleted row's number is never given out again
  nextNumber?: number;
  // how a date property's dates read, see core/dates DATE_STYLES, short when missing. a custom one is written
  // with datePattern in moment's tokens, such as ddd D MMM
  dateStyle?: DateStyle;
  datePattern?: string;
  // a time of day on twelve or twenty four hours, the computer's own way when missing
  timeStyle?: TimeStyle;
  // the time zone a date property's times are in, such as Europe/Lisbon, the one in settings when missing
  timeZone?: string;
  // a date property reminds on this computer this many minutes before each row's date
  remind?: number[];
}

export type FilterOp =
  | 'contains'
  | 'notContains'
  | 'is'
  | 'isNot'
  | 'empty'
  | 'notEmpty'
  | 'gt'
  | 'lt'
  // only for days: on or after, on or before, between two of them, and counted from today, see core/dates
  | 'gte'
  | 'lte'
  | 'between'
  | 'relative'
  | 'checked'
  | 'unchecked';
export const FILTER_OPS: ReadonlySet<FilterOp> = new Set<FilterOp>([
  'contains',
  'notContains',
  'is',
  'isNot',
  'empty',
  'notEmpty',
  'gt',
  'lt',
  'gte',
  'lte',
  'between',
  'relative',
  'checked',
  'unchecked',
]);

export interface FilterRule {
  id: string;
  // a property id, or title
  prop: string;
  op: FilterOp;
  // is and is not can have several options, any of which will do
  value: PropValue;
  // a view's own filter that is kept for later but not used
  off?: boolean;
}

// conditions tested together, all of them or any one, with groups of others among them
export interface FilterGroup {
  id: string;
  match: 'all' | 'any';
  rules: FilterNode[];
  // what it is called, how many conditions it has when missing
  name?: string;
  off?: boolean;
}
export type FilterNode = FilterRule | FilterGroup;
export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return 'rules' in node;
}

// colours a row, or one of its cells, while it matches every condition, or any one of them when match is any.
// the first rule that matches a row or a cell gives it its colour
export interface ColorRule {
  id: string;
  color: ColorName;
  // the column whose cells it colours, a property id or title, missing for the whole row
  cell?: string;
  match: 'all' | 'any';
  conditions: FilterRule[];
}

export interface SortRule {
  // a property id, or title, created or updated
  prop: string;
  dir: 'asc' | 'desc';
  // kept for later but not used
  off?: boolean;
}

export type ViewType =
  'table' | 'board' | 'calendar' | 'list' | 'gallery' | 'dashboard' | 'timeline' | 'form' | 'chart';

// a tile of a dashboard view: a number worked out from the rows, or a chart of them by a property
export type WidgetKind = 'count' | 'sum' | 'average' | 'min' | 'max' | 'bar' | 'hbar' | 'donut' | 'line';
export interface Widget {
  id: string;
  kind: WidgetKind;
  // the number property summed or averaged, the select a chart counts by, the date a line follows
  prop: string | null;
  title?: string;
  // across two of the grid's columns rather than one
  wide?: boolean;
}
export const VIEW_TYPES: readonly ViewType[] = [
  'table',
  'board',
  'calendar',
  'list',
  'gallery',
  'dashboard',
  'timeline',
  'form',
  'chart',
];
export const WIDGET_KINDS: readonly WidgetKind[] = [
  'count',
  'sum',
  'average',
  'min',
  'max',
  'bar',
  'hbar',
  'donut',
  'line',
];

// what the foot of a table's column or the head of a group can work out, see core/database aggregate
export const TOTALS = [
  'count',
  'filled',
  'empty',
  'percentFilled',
  'percentEmpty',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'complete',
  'percentComplete',
] as const;
export type Total = (typeof TOTALS)[number];

// what the head of each group of a view works out over its rows: how many there are when missing, none
// shows nothing. prop is the property it works out over, a property id or title, not needed for a count
export interface GroupCalc {
  total: Total | 'none';
  prop?: string;
}

// a chart view's chart: bars up or across, a line or a donut, see core/charts
export const CHART_KINDS = ['bar', 'hbar', 'line', 'donut'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
// how a chart over a date puts its rows together
export const DATE_UNITS = ['day', 'week', 'month', 'year'] as const;
export type DateUnit = (typeof DATE_UNITS)[number];
// auto takes the colours of a select's options, colourful goes round every colour, colourless is grey and a
// colour gives every bar or line a shade of that one
export const CHART_PALETTES = ['auto', 'colorful', 'colorless', ...COLORS] as const;
export type ChartPalette = (typeof CHART_PALETTES)[number];

export interface ChartDef {
  kind: ChartKind;
  // what each bar, point or slice stands for: a property id, title, created or updated, null until picked
  x: string | null;
  // what is worked out over the rows of each, a count of them or a total over yProp
  y: Total;
  yProp?: string;
  // a select, multi-select or checkbox that splits each bar or point into one for each of its values
  series?: string;
  // how dates on the x axis are put together, by month when missing
  dateUnit?: DateUnit;
  // bars in order of their value, highest or lowest first, missing keeps the order of the x axis
  sort?: 'high' | 'low';
  palette?: ChartPalette;
  // series on top of each other in one bar rather than side by side
  stacked?: boolean;
  // leaves out the bars and slices that come to nothing
  omitEmpty?: boolean;
}

export interface ViewDef {
  id: string;
  name: string;
  type: ViewType;
  // the rows shown match all of these, or any one of them when filterMatch is any
  filters: FilterNode[];
  filterMatch?: 'any';
  sorts: SortRule[];
  groupBy: string | null;
  // a second property each group is split by again, as lanes across a board
  subGroupBy?: string | null;
  // made for a linked view in another page, shown there alone and not among the database's own tabs
  linked?: boolean;
  // shows the rows of another database, by its page's id, through one of that database's own views
  source?: PageId;
  sourceView?: string;
  dateProp: string | null;
  // where a timeline's bars end, a second date, missing for bars one day long
  endProp?: string | null;
  hidden: string[];
  // table column widths in pixels, by property id or title, missing means the default width
  widths?: Record<string, number>;
  // the order of the table's columns by property id, title among them, missing keeps the database's order
  columns?: string[];
  // the groups rows are split into by groupBy: their order, the ones left out and the ones folded, by key,
  // and whether groups with no rows show
  groupOrder?: string[];
  hiddenGroups?: string[];
  collapsedGroups?: string[];
  hideEmptyGroups?: boolean;
  // how far each group of numbers goes, 0 for a group for every number, missing to work it out from the rows
  groupStep?: number;
  // what each column of a table works out at its foot, by property id, see core/database TOTALS
  totals?: Record<string, string>;
  // how many rows the view shows before more are asked for, 0 for all, missing for the default
  limit?: number;
  // how many of a table's first columns stay in place while it scrolls sideways
  frozen?: number;
  // how many of a table's top rows stay in place while it scrolls up and down, the header row first
  frozenRows?: number;
  // the tiles of a dashboard view, in order
  widgets?: Widget[];
  // whether long values show over as many lines as they need, missing for the layout's own way, see
  // core/database wrapsValues
  wrap?: boolean;
  // what the head of each group works out, see core/database groupSummary
  groupCalc?: GroupCalc;
  // the colours rows, or single cells of them, take when they match conditions, see core/database rowTint
  colorRules?: ColorRule[];
  // what a chart view draws, see core/charts
  chart?: ChartDef;
  // how the cards of a gallery look, see core/cards
  cards?: CardsDef;
}

// where the picture on a card comes from: the page's cover, the first picture in its words, a files property
export const CARD_IMAGES = ['cover', 'content', 'property', 'none'] as const;

// how the cards of a gallery look, whatever is missing is the way they start
export interface CardsDef {
  // the least each is wide, in pixels
  size?: number;
  // missing takes the first picture there is
  image?: (typeof CARD_IMAGES)[number];
  // the files property it comes from, by id
  imageProp?: string;
  // the whole picture in its frame rather than filling it
  fit?: 'contain';
  // how high the picture is for its width
  ratio?: number;
  // the picture beside the words rather than above them
  beside?: boolean;
}

// where a row opens when it is clicked: beside its database, or in a window over it
export const OPEN_ROWS_IN = ['side', 'center'] as const;
export type OpenRowsIn = (typeof OPEN_ROWS_IN)[number];

// a property on a row's page: right under the title, beside the text, only with a value, or folded away
export const ROW_PLACES = ['top', 'side', 'filled', 'hidden'] as const;
export type RowPlace = (typeof ROW_PLACES)[number];

export interface DatabaseDef {
  properties: PropDef[];
  views: ViewDef[];
  // properties set by themselves when another comes to have a value, see core/automations
  automations?: Automation[];
  // warns when a row is given a name another row of the database already has
  uniqueNames?: boolean;
  // in the database's place, as any other page, when missing
  openIn?: OpenRowsIn;
  // what the rows' names are called in its header, Name when missing
  titleName?: string;
  // the template a new row starts from, one of the templates for this database
  defaultTemplate?: PageId;
  // a few words under the title saying what the database is for, kept when they are hidden
  description?: string;
  hideDescription?: boolean;
  // where properties show on a row's page, by property id, the ones missing are in the list under the title
  layout?: Record<string, RowPlace>;
  // rows nested under other rows, see core/hierarchy
  subItems?: SubItemsDef;
  // rows that wait for others to finish, see core/dependencies
  dependencies?: DependenciesDef;
}

// two relation properties of a database to its own rows that point at each other: a row's parent in one and
// the rows under it in the other
export interface SubItemsDef {
  parent: string;
  children: string;
}

// how the rows that wait for a row move when its dates move later: only when they would start before it ends,
// always by as much so the gap between them stays, or never
export const DATE_SHIFTS = ['overlap', 'keep', 'none'] as const;
export type DateShift = (typeof DATE_SHIFTS)[number];

// two relation properties of a database to its own rows that point at each other: the rows a row waits for
// in one and the rows that wait for it in the other
export interface DependenciesDef {
  blockedBy: string;
  blocking: string;
  // overlap when missing
  shift?: DateShift;
}

// option ids for selects, yyyy mm dd for dates with a time and an end after them when they have one, see
// core/dates
export type PropValue = string | number | boolean | string[] | null;

export interface PageMeta {
  id: PageId;
  parentId: PageId | null;
  title: string;
  icon: string | null;
  kind: PageKind;
  order: number;
  createdAt: number;
  updatedAt: number;
  // set only on the page that was trashed, its subpages are hidden with it
  trashedAt: number | null;
  // archived pages leave the sidebar but stay searchable and linkable
  archivedAt: number | null;
  // its checklists, and those of the pages inside it, stay out of Tasks, like a recipe's ingredients
  hideTasks: boolean;
  favorite: boolean;
  dailyDate: string | null;
  lastOpenedAt: number | null;
  tags: string[];
  // values for the properties of the database this page is a row of, keyed by property id
  properties: Record<string, PropValue>;
  // frontmatter keys morrow gives no meaning to, such as obsidian properties, shown and edited as they are
  extra: Record<string, unknown>;
  database: DatabaseDef | null;
  // a gradient such as gradient-3, or the path of an image in the vault
  cover: string | null;
  // the page file is encrypted with a password, its content is only in memory while it is unlocked
  encrypted: boolean;
}

export const COVER_GRADIENTS = 12;

export function validCover(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cover = value.trim();
  if (/^gradient-([1-9]|1[0-2])$/.test(cover)) return cover;
  // images are vault paths, never web addresses, so a cover never loads anything from elsewhere
  if (cover.length <= 500 && !/^[a-z][a-z0-9+.-]*:/i.test(cover) && !cover.includes('..')) return cover;
  return null;
}

export interface DocMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: DocMark[];
  text?: string;
}

export interface WorkspaceState {
  pages: Readonly<Record<PageId, PageMeta>>;
  docs: Readonly<Record<PageId, DocNode>>;
}

// anything outside these sets is preserved but opened read only, so a type belongs here only
// once the editor registers it, otherwise the editor would drop it on load and the next save loses it
export const KNOWN_NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'text',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'hardBreak',
  'softBreak',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'pageLink',
  'image',
  'fileAttachment',
  'callout',
  'details',
  'detailsSummary',
  'detailsContent',
  'inlineMath',
  'blockMath',
  'rawBlock',
  'columns',
  'column',
  'tabs',
  'tab',
  'tableOfContents',
  'dateMention',
  'webEmbed',
  'bookmark',
  'linkMention',
]);

export const KNOWN_MARK_TYPES = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'link',
  'highlight',
  'textColor',
  'comment',
]);

// the colours text and highlights are written with in files, readable by any markdown app that shows html
export const TEXT_HEX: Record<ColorName, string> = {
  gray: '#787774',
  brown: '#9f6b53',
  orange: '#d9730d',
  yellow: '#cb912f',
  green: '#448361',
  blue: '#337ea9',
  purple: '#9065b0',
  pink: '#c14c8a',
  red: '#d44c47',
  cyan: '#1f8a9c',
  indigo: '#4f55c2',
  lime: '#6b8e1a',
};
export const BACKGROUND_HEX: Record<ColorName, string> = {
  gray: '#f1f1ef',
  brown: '#f4eeee',
  orange: '#fbecdd',
  yellow: '#fbf3db',
  green: '#edf3ec',
  blue: '#e7f3f8',
  purple: '#f6f3f9',
  pink: '#faf1f5',
  red: '#fdebec',
  cyan: '#e3f4f7',
  indigo: '#ecedfa',
  lime: '#f0f6e1',
};

// the palette colour closest to any css colour written as #rgb or #rrggbb
export function nearestColor(hex: string, palette: Record<ColorName, string>): ColorName | null {
  const parse = (value: string) => {
    const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
    if (!match) return null;
    const digits = match[1]!.length === 3 ? [...match[1]!].map((d) => d + d).join('') : match[1]!;
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
  };
  const wanted = parse(hex);
  if (!wanted) return null;
  let best: ColorName | null = null;
  let distance = Infinity;
  for (const [name, value] of Object.entries(palette) as Array<[ColorName, string]>) {
    const rgb = parse(value)!;
    const d = rgb.reduce((sum, channel, i) => sum + (channel - wanted[i]!) ** 2, 0);
    if (d < distance) {
      distance = d;
      best = name;
    }
  }
  return best;
}

export type FileId = string;

// metadata of a stored image or attachment, the bytes live next to it in storage
export interface FileMeta {
  id: FileId;
  name: string;
  type: string;
  size: number;
  createdAt: number;
}

export interface Snapshot {
  id: string;
  pageId: PageId;
  title: string;
  doc: DocNode;
  createdAt: number;
  // a name given to the version in page history. named versions are kept however many come after
  name?: string;
  // the page's database values and other frontmatter, missing from versions kept before they were
  properties?: Record<string, PropValue>;
  extra?: Record<string, unknown>;
}

export const CALLOUT_TONES = ['note', 'tip', 'warning', 'danger'] as const;
export type CalloutTone = (typeof CALLOUT_TONES)[number];

// obsidian and github callout types, each drawn in one of the four tones
const CALLOUT_KIND_TONES: Record<string, CalloutTone> = {
  tip: 'tip',
  hint: 'tip',
  important: 'tip',
  success: 'tip',
  check: 'tip',
  done: 'tip',
  warning: 'warning',
  caution: 'warning',
  attention: 'warning',
  question: 'warning',
  help: 'warning',
  faq: 'warning',
  danger: 'danger',
  error: 'danger',
  failure: 'danger',
  fail: 'danger',
  missing: 'danger',
  bug: 'danger',
};

export function calloutTone(kind: string): CalloutTone {
  return CALLOUT_KIND_TONES[kind.toLowerCase()] ?? 'note';
}

// the emoji each obsidian callout type is shown with
const KIND_EMOJI: Record<string, string> = {
  note: '📝',
  info: 'ℹ️',
  abstract: '📄',
  summary: '📄',
  tldr: '📄',
  todo: '☑️',
  tip: '💡',
  hint: '💡',
  important: '❗',
  success: '✅',
  check: '✅',
  done: '✅',
  question: '❓',
  help: '❓',
  faq: '❓',
  warning: '⚠️',
  caution: '⚠️',
  attention: '⚠️',
  failure: '❌',
  fail: '❌',
  missing: '❌',
  danger: '🔥',
  error: '🛑',
  bug: '🐞',
  example: '🧪',
  quote: '💬',
  cite: '💬',
};

// the emoji a callout shows: its own obsidian type's while that still matches the colour, else the colour's
export function calloutEmoji(kind: string, tone: CalloutTone): string {
  const own = KIND_EMOJI[kind.toLowerCase()];

  return own && calloutTone(kind) === tone ? own : KIND_EMOJI[tone]!;
}

export function emptyDoc(): DocNode {
  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

export function emptyWorkspace(): WorkspaceState {
  return { pages: {}, docs: {} };
}

export const UNTITLED = 'Untitled';

export function displayTitle(page: Pick<PageMeta, 'title'> | undefined): string {
  const title = page?.title.trim();
  return title ? title : UNTITLED;
}

// every new page record goes through here so added fields always get safe defaults
export function newPageMeta(fields: Pick<PageMeta, 'id' | 'parentId'> & Partial<PageMeta>): PageMeta {
  const now = fields.createdAt ?? 0;
  return {
    title: '',
    icon: null,
    kind: 'page',
    order: 0,
    createdAt: now,
    updatedAt: fields.updatedAt ?? now,
    trashedAt: null,
    archivedAt: null,
    hideTasks: false,
    favorite: false,
    dailyDate: null,
    lastOpenedAt: null,
    tags: [],
    properties: {},
    extra: {},
    database: null,
    cover: null,
    encrypted: false,
    ...fields,
  };
}
