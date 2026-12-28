import { desktop } from './desktop';
import { useSyncExternalStore } from 'react';
import type { SupportedLocale } from '../i18n/types';
import { COLORS } from '../../core/model';
import type { ColorName } from '../../core/model';
import { ATTACHMENT_LAYOUTS } from '../../core/vault/paths';
import type { AttachmentLayout } from '../../core/vault/paths';
import { HOME_START, homeWithoutPages, readHome } from '../homeLayout';
import type { HomeBlock } from '../homeLayout';
import {
  followOpenVault,
  OPEN_VAULT_KEY,
  openVaultStorage,
  splitSharedStorage,
  vaultKey,
} from './vaultStorage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type WritingFont = 'serif' | 'sans' | 'mono';
// standard keeps lines easy to read, wide fits tables, full uses the whole window
export type PageWidth = 'comfortable' | 'wide' | 'full';
export const PAGE_WIDTHS: readonly PageWidth[] = ['comfortable', 'wide', 'full'];
export type TrashDays = 0 | 30 | 60 | 90;
export interface Reminder {
  id: string;
  pageId: string;
  // the day written in the page, yyyy-mm-dd, and when on it to remind
  date: string;
  at: number;
  // a reminder on a repeating date sets the next one when it goes off, see core/repeat
  repeat?: string;
  // the words of the task it is for, so tasks on the same day keep their own. none for a date's own reminder
  task?: string;
}
// what morrow shows when it opens: today's note, the home page, or where you left off
export type StartPage = 'today' | 'home' | 'last' | 'page';
export type WeekStart = 0 | 1 | 6;
export type FooterSection = 'open' | 'folded' | 'hidden';
const FOOTER_SECTIONS: readonly FooterSection[] = ['open', 'folded', 'hidden'];
// how a date in a page reads: today or fri 21 nov, the date in full, short, or in numbers in one order
export const DATE_FORMATS = ['relative', 'full', 'short', 'mdy', 'dmy', 'ymd'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
// the views the sidebar lists, each one can be left out, daily notes turn off everywhere with theirs
export const SIDEBAR_MODULES = [
  'search',
  'daily',
  'tasks',
  'tags',
  'review',
  'graph',
  'files',
  'favorites',
  'custom',
  'pages',
  'templates',
  'import',
  'archive',
  'trash',
  'notifications',
] as const;
export type SidebarModule = (typeof SIDEBAR_MODULES)[number];
// everything in the sidebar in the order it is shown, in three groups: the links at the top, the sections
// that scroll, and the links at the bottom. home and settings are always there
export const SIDEBAR_GROUPS = {
  top: ['search', 'home', 'daily', 'tasks', 'templates', 'review', 'tags', 'graph', 'files', 'assistant'],
  sections: ['favorites', 'custom', 'pages'],
  bottom: ['import', 'archive', 'trash', 'notifications', 'settings'],
} as const;
export type SidebarItem =
  | (typeof SIDEBAR_GROUPS.top)[number]
  | (typeof SIDEBAR_GROUPS.sections)[number]
  | (typeof SIDEBAR_GROUPS.bottom)[number];
export type SidebarGroup = keyof typeof SIDEBAR_GROUPS;
export const sidebarGroupOf = (item: SidebarItem): SidebarGroup =>
  (SIDEBAR_GROUPS.top as readonly SidebarItem[]).includes(item)
    ? 'top'
    : (SIDEBAR_GROUPS.sections as readonly SidebarItem[]).includes(item)
      ? 'sections'
      : 'bottom';
export const SIDEBAR_FIXED: readonly SidebarItem[] = ['home', 'settings'];
// accent colours, each tuned for light and dark in features.css
export const ACCENTS = [
  'ember',
  'ocean',
  'aqua',
  'violet',
  'forest',
  'rose',
  'amber',
  'graphite',
  'custom',
] as const;
// colour themes for the page and sidebar, each with a light and a dark version
export const PALETTES = ['default', 'paper', 'sepia', 'nord', 'forest', 'midnight'] as const;
export type Palette = (typeof PALETTES)[number];
// how much of its colour a tag shows
export const TAG_STYLES = ['soft', 'filled', 'outlined'] as const;
export type TagStyle = (typeof TAG_STYLES)[number];
// how the files of the vault are shown: as cards of a size, or a line for each
export const FILES_LAYOUTS = ['large', 'medium', 'small', 'list'] as const;
export type FilesLayout = (typeof FILES_LAYOUTS)[number];
export const TEXT_SCALES = [0.9, 1, 1.1, 1.25] as const;
export type TextScale = (typeof TEXT_SCALES)[number];
export type Accent = (typeof ACCENTS)[number];
// a canvas shown inside a page, width null fills the page
export interface CanvasSize {
  width: number | null;
  height: number;
}

export interface Preferences {
  locale: SupportedLocale;
  theme: ThemePreference;
  // the colours of light mode, and the ones dark mode switches to
  palette: Palette;
  darkPalette: Palette;
  font: WritingFont;
  width: PageWidth;
  sidebarOpen: boolean;
  // a hidden sidebar slides in while the pointer is at the window's left edge
  sidebarPeek: boolean;
  // pages are shown for reading: nothing can be typed, so scrolling on a phone never brings the keyboard up
  readingMode: boolean;
  sidebarWidth: number;
  assistantWidth: number;
  expanded: string[];
  // sidebar sections folded away to their name, favorites, pages or the id of one of your own
  foldedSections: string[];
  accent: Accent;
  // a colour of your own for the accent, used while accent is custom
  accentColor: string;
  // how large the writing on pages is, 1 as designed
  textScale: TextScale;
  // colourful headings, lists, icons and tags, off by default so the accent stays on buttons and links
  colorful: boolean;
  tagStyle: TagStyle;
  // what the home page calls you, empty for no name
  name: string;
  // the size each inline canvas was dragged to
  canvasSizes: Record<string, CanvasSize>;
  // pages shown wider or narrower than the width set for every page
  pageWidths: Record<string, PageWidth>;
  // pages that leave out the On this page list of headings
  hiddenOutlines: string[];
  // whether long pages show their outline beside them unless turned off for one, off shows it only on the
  // pages it was turned on for
  outlines: boolean;
  shownOutlines: string[];
  // the lists at the bottom of a page: open, folded under their heading until clicked, or left out
  subpagesSection: FooterSection;
  backlinksSection: FooterSection;
  // the button that looks for this page's title written in other pages without a link
  mentionsButton: boolean;
  // how many words and characters are selected, in the corner of the window
  selectionCount: boolean;
  // on a phone, the tools for writing in a bar over the keyboard
  writingBar: boolean;
  // how many rows a database view shows at first once it has more, 0 for all of them
  databaseLimit: number;
  // pages in the trash longer than this many days are deleted for good, 0 keeps them until emptied
  trashDays: TrashDays;
  // where new pictures and files go: beside the note they were added to, in a folder of the note's own, or in
  // the vault's one attachments folder
  attachmentFolder: AttachmentLayout;
  // reminders from before they were kept with their vault in .morrow/reminders.json. each moves there when
  // its vault opens, the ones of other vaults wait here for theirs
  reminders: Reminder[];
  // how much of a split tab the first side takes
  splitShare: number;
  startPage: StartPage;
  // the page morrow opens on when startPage is a page
  startPageId: string | null;
  // where a page goes that was made without saying where, null for the top level
  newPagesIn: string | null;
  // the welcome steps were gone through, or morrow was in use before they existed
  onboarded: boolean;
  // the day calendars start their weeks on, 0 for sunday, 1 for monday, 6 for saturday
  weekStart: WeekStart;
  // the icon picked last for a callout, which new ones start with. none for no icon, null for their type's own
  calloutIcon: string | null;
  dateFormat: DateFormat;
  // the time zone reminders go off in, null for the one this computer is in
  timeZone: string | null;
  // today's note is made when morrow opens on it, off opens home instead until the note is made by hand
  autoDaily: boolean;
  // the optional assistant, off until turned on in settings
  assistant: boolean;
  assistantOpen: boolean;
  // changes the assistant proposes wait for approval
  assistantAsk: boolean;
  // the assistant may search the web, think longer before answering, and see the pictures on pages
  assistantWebSearch: boolean;
  assistantReasoning: boolean;
  assistantVision: boolean;
  // whether the assistant uses local ACP CLI agents or direct API providers
  assistantEngine: 'acp' | 'api';
  acpSendShortcut: 'enter' | 'mod-enter';
  acpAutoMentionActive: boolean;
  acpExpandWikilinks: boolean;
  acpMaxNoteLength: number;
  acpMaxSelectionLength: number;
  acpChatLocation: 'right-pane' | 'tab' | 'split';
  acpFontSize: number;
  acpShowEmojis: boolean;
  acpAutoCollapseDiffs: boolean;
  acpCollapseDiffThreshold: number;
  acpFloatingEnabled: boolean;
  acpFloatingButtonImage: string;
  acpFloatingBounds: { x: number; y: number; width: number; height: number } | null;
  acpAutoAllowPermissions: boolean;
  acpSystemNotifications: boolean;
  acpInjectMarkdownRules: boolean;
  acpInjectTableSpacing: boolean;
  acpInjectLatexRules: boolean;
  acpExportFolder: string;
  acpExportFilename: string;
  acpExportTag: string;
  acpExportIncludeImages: boolean;
  acpExportImageLocation: 'attachments' | 'export-folder' | 'custom';
  acpExportImageCustomPath: string;
  acpExportIncludeAudio: boolean;
  acpExportAudioLocation: 'attachments' | 'export-folder' | 'custom';
  acpExportAudioCustomPath: string;
  acpAutoExportOnNew: boolean;
  acpAutoExportOnClose: boolean;
  acpOpenAfterExport: boolean;
  acpDebugMode: boolean;
  // look for a new version when morrow opens and once a day, off until turned on
  checkUpdates: boolean;
  mcpEnabled: boolean;
  // the language last picked for a code block, a new block starts in it. empty for plain text
  codeLanguage: string;
  // red underlines under words the spellchecker does not know
  spellcheck: boolean;
  // websites and posts on x shown in a page load by themselves, and links show their site's icon. off, they
  // wait to be asked and opening a page contacts no one
  webContent: boolean;
  // views left out of the sidebar, they still open from search and their shortcuts
  hiddenModules: SidebarModule[];
  // the order of what the sidebar shows, dragged in settings
  sidebarOrder: SidebarItem[];
  // what home shows, in order, see homeLayout
  home: HomeBlock[];
  filesLayout: FilesLayout;
  // whether the links at the top and at the bottom are a row of icons rather than a list with their names
  sidebarIcons: { top: boolean; bottom: boolean };
  // plugins in a vault only run on a computer where this was turned on
  plugins: boolean;
  // the colour last picked for words, which ctrl shift h puts on again
  lastColor: { kind: 'text' | 'bg'; color: ColorName } | null;
  // keys of your own by the id of their command, empty for a command that has none any more. see shortcuts.ts
  shortcuts: Record<string, string>;
}

// kept for each vault on its own, see vaultStorage. the ones under the plain name are from before that, and
// what a vault without its own starts from
const KEY = 'morrow.preferences';
// what is about morrow on this computer rather than a vault, the same whichever one is open
const SHARED = ['onboarded', 'checkUpdates', 'mcpEnabled', 'shortcuts'] as const;
// what is about a vault's own pages, left behind when another vault starts from its settings
const OF_PAGES = [
  'expanded',
  'foldedSections',
  'canvasSizes',
  'pageWidths',
  'hiddenOutlines',
  'shownOutlines',
  'reminders',
  'startPageId',
  'newPagesIn',
] as const;

function defaultLocale(): SupportedLocale {
  if (typeof navigator !== 'undefined') {
    const lang = navigator.language?.toLowerCase() ?? '';
    if (lang.startsWith('es')) return 'es';
    if (lang.startsWith('pt')) return 'pt';
    if (lang.startsWith('ru')) return 'ru';
  }
  return 'en';
}

const defaults: Preferences = {
  locale: defaultLocale(),
  theme: 'system',
  palette: 'default',
  darkPalette: 'default',
  font: 'sans',
  width: 'comfortable',
  sidebarOpen: true,
  sidebarPeek: false,
  readingMode: false,
  sidebarWidth: 264,
  assistantWidth: 380,
  expanded: [],
  foldedSections: [],
  accent: 'ember',
  accentColor: '#c0582f',
  textScale: 1,
  colorful: false,
  tagStyle: 'soft',
  name: '',
  canvasSizes: {},
  pageWidths: {},
  hiddenOutlines: [],
  outlines: true,
  shownOutlines: [],
  subpagesSection: 'open',
  backlinksSection: 'open',
  mentionsButton: true,
  selectionCount: true,
  writingBar: true,
  databaseLimit: 100,
  trashDays: 0,
  attachmentFolder: 'beside',
  reminders: [],
  splitShare: 0.5,
  startPage: 'today',
  startPageId: null,
  newPagesIn: null,
  onboarded: false,
  weekStart: 1,
  calloutIcon: null,
  dateFormat: 'relative',
  timeZone: null,
  autoDaily: true,
  assistant: false,
  assistantOpen: false,
  assistantAsk: true,
  assistantWebSearch: false,
  assistantReasoning: false,
  assistantVision: false,
  assistantEngine: 'acp',
  acpSendShortcut: 'enter',
  acpAutoMentionActive: true,
  acpExpandWikilinks: true,
  acpMaxNoteLength: 10000,
  acpMaxSelectionLength: 10000,
  acpChatLocation: 'right-pane',
  acpFontSize: 14,
  acpShowEmojis: true,
  acpAutoCollapseDiffs: false,
  acpCollapseDiffThreshold: 30,
  acpFloatingEnabled: false,
  acpFloatingButtonImage: '',
  acpFloatingBounds: null,
  acpAutoAllowPermissions: false,
  acpSystemNotifications: true,
  acpInjectMarkdownRules: true,
  acpInjectTableSpacing: true,
  acpInjectLatexRules: true,
  acpExportFolder: 'Agent Client',
  acpExportFilename: 'agent_client_{date}_{time}',
  acpExportTag: 'agent-client',
  acpExportIncludeImages: true,
  acpExportImageLocation: 'attachments',
  acpExportImageCustomPath: '',
  acpExportIncludeAudio: true,
  acpExportAudioLocation: 'attachments',
  acpExportAudioCustomPath: '',
  acpAutoExportOnNew: false,
  acpAutoExportOnClose: false,
  acpOpenAfterExport: true,
  acpDebugMode: false,
  checkUpdates: false,
  mcpEnabled: false,
  codeLanguage: '',
  spellcheck: true,
  webContent: true,
  hiddenModules: [],
  sidebarOrder: [...SIDEBAR_GROUPS.top, ...SIDEBAR_GROUPS.sections, ...SIDEBAR_GROUPS.bottom],
  sidebarIcons: { top: false, bottom: false },
  home: [...HOME_START],
  filesLayout: 'medium',
  plugins: false,
  lastColor: null,
  shortcuts: {},
};

// view preferences only, losing them never loses work
let current: Preferences = read();
const listeners = new Set<() => void>();

function readCanvasSizes(raw: unknown): Record<string, CanvasSize> {
  if (!raw || typeof raw !== 'object') return {};
  const sizes: Record<string, CanvasSize> = {};
  for (const [id, value] of Object.entries(raw as Record<string, Partial<CanvasSize>>).slice(0, 500)) {
    if (typeof value?.height !== 'number') continue;
    sizes[id] = { width: typeof value.width === 'number' ? value.width : null, height: value.height };
  }
  return sizes;
}

// reminders as kept, any that is not one is let go. a task can have several, a day and a week early and when
// it starts
export function readReminderList(raw: unknown): Reminder[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item: Partial<Reminder> | null): item is Reminder =>
        !!item &&
        typeof item.id === 'string' &&
        typeof item.pageId === 'string' &&
        typeof item.date === 'string' &&
        typeof item.at === 'number' &&
        (item.repeat === undefined || typeof item.repeat === 'string') &&
        (item.task === undefined || typeof item.task === 'string'),
    )
    .slice(0, 2000);
}

// an order saved before an item existed gets it in its usual place
function readSidebarOrder(raw: unknown): SidebarItem[] {
  const all = [...SIDEBAR_GROUPS.top, ...SIDEBAR_GROUPS.sections, ...SIDEBAR_GROUPS.bottom] as SidebarItem[];
  if (!Array.isArray(raw)) return all;
  const kept = raw.filter(
    (item, index): item is SidebarItem => all.includes(item) && raw.indexOf(item) === index,
  );
  for (const item of all) {
    if (kept.includes(item)) continue;
    const before = all
      .slice(0, all.indexOf(item))
      .reverse()
      .find((other) => kept.includes(other));
    kept.splice(before ? kept.indexOf(before) + 1 : 0, 0, item);
  }
  return tidySidebarOrder(kept);
}

// each item kept with its own group, in case it moved group since the order was saved, as templates did
// from the sections to the links at the top. the assistant has no place of its own in settings and stays the
// last link at the top, so turning it on never pushes another link below it
export function tidySidebarOrder(order: SidebarItem[]): SidebarItem[] {
  const groupIndex = (item: SidebarItem) =>
    (SIDEBAR_GROUPS.top as readonly string[]).includes(item)
      ? item === 'assistant'
        ? 0.5
        : 0
      : (SIDEBAR_GROUPS.sections as readonly string[]).includes(item)
        ? 1
        : 2;
  return order
    .map((item, index) => ({ item, index }))
    .sort((a, b) => groupIndex(a.item) - groupIndex(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

// the open vault's settings as they were saved, with the shared ones as any vault last left them
function saved(): Partial<Preferences> | null {
  const shared = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Preferences> | null;
  const own = JSON.parse(localStorage.getItem(vaultKey(KEY)) ?? 'null') as Partial<Preferences> | null;
  if (!own || !shared) return own ?? shared;
  return {
    ...own,
    ...Object.fromEntries(SHARED.flatMap((key) => (key in shared ? [[key, shared[key]]] : []))),
  };
}

function read(): Preferences {
  try {
    const parsed = saved();
    if (!parsed) return defaults;
    return {
      locale: ['en', 'es', 'pt', 'ru'].includes(parsed.locale as SupportedLocale)
        ? (parsed.locale as SupportedLocale)
        : defaults.locale,
      theme: ['system', 'light', 'dark'].includes(parsed.theme as string) ? parsed.theme! : defaults.theme,
      palette: PALETTES.find((palette) => palette === parsed.palette) ?? 'default',
      // one was picked for both modes before each had its own
      darkPalette:
        PALETTES.find((palette) => palette === (parsed.darkPalette ?? parsed.palette)) ?? 'default',
      font: ['serif', 'sans', 'mono'].includes(parsed.font as string) ? parsed.font! : defaults.font,
      width: PAGE_WIDTHS.find((width) => width === parsed.width) ?? 'comfortable',
      sidebarOpen: parsed.sidebarOpen !== false,
      sidebarPeek: parsed.sidebarPeek === true,
      readingMode: parsed.readingMode === true,
      accent: ACCENTS.includes(parsed.accent as Accent) ? parsed.accent! : defaults.accent,
      colorful: parsed.colorful === true,
      tagStyle: TAG_STYLES.find((style) => style === parsed.tagStyle) ?? 'soft',
      accentColor:
        typeof parsed.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.accentColor)
          ? parsed.accentColor
          : defaults.accentColor,
      textScale: TEXT_SCALES.find((scale) => scale === parsed.textScale) ?? 1,
      name: typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 60) : '',
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number'
          ? Math.min(420, Math.max(208, parsed.sidebarWidth))
          : defaults.sidebarWidth,
      assistantWidth:
        typeof parsed.assistantWidth === 'number'
          ? Math.min(720, Math.max(300, parsed.assistantWidth))
          : defaults.assistantWidth,
      expanded: Array.isArray(parsed.expanded)
        ? parsed.expanded.filter((id) => typeof id === 'string').slice(0, 2000)
        : [],
      foldedSections: Array.isArray(parsed.foldedSections)
        ? parsed.foldedSections.filter((id) => typeof id === 'string').slice(0, 100)
        : [],
      canvasSizes: readCanvasSizes(parsed.canvasSizes),
      reminders: readReminderList(parsed.reminders),
      trashDays: ([30, 60, 90] as const).find((days) => days === parsed.trashDays) ?? 0,
      attachmentFolder: ATTACHMENT_LAYOUTS.find((layout) => layout === parsed.attachmentFolder) ?? 'beside',
      outlines: parsed.outlines !== false,
      shownOutlines: Array.isArray(parsed.shownOutlines)
        ? parsed.shownOutlines.filter((id): id is string => typeof id === 'string').slice(0, 2000)
        : [],
      subpagesSection: FOOTER_SECTIONS.find((value) => value === parsed.subpagesSection) ?? 'open',
      backlinksSection: FOOTER_SECTIONS.find((value) => value === parsed.backlinksSection) ?? 'open',
      mentionsButton: parsed.mentionsButton !== false,
      selectionCount: parsed.selectionCount !== false,
      writingBar: parsed.writingBar !== false,
      databaseLimit: [0, 25, 50, 100, 200, 500].includes(parsed.databaseLimit as number)
        ? (parsed.databaseLimit as number)
        : 100,
      hiddenOutlines: Array.isArray(parsed.hiddenOutlines)
        ? parsed.hiddenOutlines.filter((id): id is string => typeof id === 'string').slice(0, 2000)
        : [],
      pageWidths: Object.fromEntries(
        Object.entries(parsed.pageWidths ?? {})
          .filter(([, width]) => PAGE_WIDTHS.includes(width as PageWidth))
          .slice(0, 2000),
      ) as Record<string, PageWidth>,
      splitShare:
        typeof parsed.splitShare === 'number' ? Math.min(0.8, Math.max(0.2, parsed.splitShare)) : 0.5,
      startPage: ['today', 'home', 'last', 'page'].includes(parsed.startPage as string)
        ? parsed.startPage!
        : defaults.startPage,
      startPageId: typeof parsed.startPageId === 'string' ? parsed.startPageId : null,
      newPagesIn: typeof parsed.newPagesIn === 'string' ? parsed.newPagesIn : null,
      // preferences saved before the welcome existed mean morrow is already in use
      onboarded: parsed.onboarded !== false,
      autoDaily: parsed.autoDaily !== false,
      weekStart: ([0, 1, 6] as const).find((day) => day === parsed.weekStart) ?? 1,
      calloutIcon: typeof parsed.calloutIcon === 'string' ? parsed.calloutIcon : null,
      dateFormat: DATE_FORMATS.find((format) => format === parsed.dateFormat) ?? 'relative',
      timeZone:
        typeof parsed.timeZone === 'string' && validTimeZone(parsed.timeZone) ? parsed.timeZone : null,
      assistant: parsed.assistant === true,
      assistantOpen: parsed.assistantOpen === true,
      assistantAsk: parsed.assistantAsk !== false,
      assistantWebSearch: parsed.assistantWebSearch === true,
      assistantReasoning: parsed.assistantReasoning === true,
      assistantVision: parsed.assistantVision === true,
      assistantEngine: parsed.assistantEngine === 'api' ? 'api' : 'acp',
      acpSendShortcut: parsed.acpSendShortcut === 'mod-enter' ? 'mod-enter' : 'enter',
      acpAutoMentionActive: parsed.acpAutoMentionActive !== false,
      acpExpandWikilinks: parsed.acpExpandWikilinks !== false,
      acpMaxNoteLength:
        typeof parsed.acpMaxNoteLength === 'number'
          ? Math.min(200_000, Math.max(500, Math.round(parsed.acpMaxNoteLength)))
          : defaults.acpMaxNoteLength,
      acpMaxSelectionLength:
        typeof parsed.acpMaxSelectionLength === 'number'
          ? Math.min(200_000, Math.max(500, Math.round(parsed.acpMaxSelectionLength)))
          : defaults.acpMaxSelectionLength,
      acpChatLocation:
        parsed.acpChatLocation === 'tab' || parsed.acpChatLocation === 'split'
          ? parsed.acpChatLocation
          : 'right-pane',
      acpFontSize:
        typeof parsed.acpFontSize === 'number'
          ? Math.min(30, Math.max(10, Math.round(parsed.acpFontSize)))
          : defaults.acpFontSize,
      acpShowEmojis: parsed.acpShowEmojis !== false,
      acpAutoCollapseDiffs: parsed.acpAutoCollapseDiffs === true,
      acpCollapseDiffThreshold:
        typeof parsed.acpCollapseDiffThreshold === 'number'
          ? Math.min(500, Math.max(5, Math.round(parsed.acpCollapseDiffThreshold)))
          : defaults.acpCollapseDiffThreshold,
      acpFloatingEnabled: parsed.acpFloatingEnabled === true,
      acpFloatingButtonImage:
        typeof parsed.acpFloatingButtonImage === 'string' ? parsed.acpFloatingButtonImage.slice(0, 500) : '',
      acpFloatingBounds:
        parsed.acpFloatingBounds &&
        typeof parsed.acpFloatingBounds.x === 'number' &&
        typeof parsed.acpFloatingBounds.y === 'number' &&
        typeof parsed.acpFloatingBounds.width === 'number' &&
        typeof parsed.acpFloatingBounds.height === 'number'
          ? parsed.acpFloatingBounds
          : null,
      acpAutoAllowPermissions: parsed.acpAutoAllowPermissions === true,
      acpSystemNotifications: parsed.acpSystemNotifications !== false,
      acpInjectMarkdownRules: parsed.acpInjectMarkdownRules !== false,
      acpInjectTableSpacing: parsed.acpInjectTableSpacing !== false,
      acpInjectLatexRules: parsed.acpInjectLatexRules !== false,
      acpExportFolder:
        typeof parsed.acpExportFolder === 'string'
          ? parsed.acpExportFolder.slice(0, 200)
          : defaults.acpExportFolder,
      acpExportFilename:
        typeof parsed.acpExportFilename === 'string' && parsed.acpExportFilename.trim()
          ? parsed.acpExportFilename.slice(0, 200)
          : defaults.acpExportFilename,
      acpExportTag:
        typeof parsed.acpExportTag === 'string' ? parsed.acpExportTag.slice(0, 120) : defaults.acpExportTag,
      acpExportIncludeImages: parsed.acpExportIncludeImages !== false,
      acpExportImageLocation:
        parsed.acpExportImageLocation === 'export-folder' || parsed.acpExportImageLocation === 'custom'
          ? parsed.acpExportImageLocation
          : 'attachments',
      acpExportImageCustomPath:
        typeof parsed.acpExportImageCustomPath === 'string'
          ? parsed.acpExportImageCustomPath.slice(0, 200)
          : '',
      acpExportIncludeAudio: parsed.acpExportIncludeAudio !== false,
      acpExportAudioLocation:
        parsed.acpExportAudioLocation === 'export-folder' || parsed.acpExportAudioLocation === 'custom'
          ? parsed.acpExportAudioLocation
          : 'attachments',
      acpExportAudioCustomPath:
        typeof parsed.acpExportAudioCustomPath === 'string'
          ? parsed.acpExportAudioCustomPath.slice(0, 200)
          : '',
      acpAutoExportOnNew: parsed.acpAutoExportOnNew === true,
      acpAutoExportOnClose: parsed.acpAutoExportOnClose === true,
      acpOpenAfterExport: parsed.acpOpenAfterExport !== false,
      acpDebugMode: parsed.acpDebugMode === true,
      checkUpdates: parsed.checkUpdates === true,
      mcpEnabled: parsed.mcpEnabled === true,
      codeLanguage:
        typeof parsed.codeLanguage === 'string' && /^[\w#+.-]{0,40}$/.test(parsed.codeLanguage)
          ? parsed.codeLanguage
          : '',
      spellcheck: parsed.spellcheck !== false,
      webContent: parsed.webContent !== false,
      plugins: parsed.plugins === true,
      lastColor:
        parsed.lastColor &&
        (parsed.lastColor.kind === 'text' || parsed.lastColor.kind === 'bg') &&
        (COLORS as readonly string[]).includes(parsed.lastColor.color)
          ? { kind: parsed.lastColor.kind, color: parsed.lastColor.color }
          : null,
      shortcuts: Object.fromEntries(
        Object.entries(parsed.shortcuts ?? {})
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length < 40)
          .slice(0, 500),
      ),
      hiddenModules: Array.isArray(parsed.hiddenModules)
        ? SIDEBAR_MODULES.filter((module) => parsed.hiddenModules!.includes(module))
        : [],
      sidebarOrder: readSidebarOrder(parsed.sidebarOrder),
      home: readHome(parsed.home),
      filesLayout: FILES_LAYOUTS.find((layout) => layout === parsed.filesLayout) ?? 'medium',
      sidebarIcons: {
        top: parsed.sidebarIcons?.top === true,
        bottom: parsed.sidebarIcons?.bottom === true,
      },
    };
  } catch {
    return defaults;
  }
}

// every text field takes it from the page, the desktop app also turns the spellchecker itself off
export function applySpellcheck(enabled: boolean): void {
  if (typeof document !== 'undefined') document.documentElement.spellcheck = enabled;
  desktop?.setSpellcheck?.(enabled);
}

export function getPreferences(): Preferences {
  return current;
}

export function setPreferences(patch: Partial<Preferences>): void {
  current = { ...current, ...patch };
  if ('mcpEnabled' in patch && desktop?.mcp?.setEnabled) {
    void desktop.mcp.setEnabled(Boolean(patch.mcpEnabled));
  }
  if ('spellcheck' in patch) applySpellcheck(current.spellcheck);
  try {
    localStorage.setItem(vaultKey(KEY), JSON.stringify(current));
    if (SHARED.some((key) => key in patch)) {
      const shared = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Preferences> | null;
      const now = Object.fromEntries(SHARED.map((key) => [key, current[key]]));
      localStorage.setItem(KEY, JSON.stringify({ ...shared, ...now }));
    }
  } catch {
    // storage can be unavailable, the preference still applies for this session
  }
  for (const listener of listeners) listener();
}

function reread(): void {
  current = read();
  for (const listener of listeners) listener();
}

// the settings of the vault that opened. the window starts with those of the one open last, which is
// nearly always the same one
export function openPreferences(vault: string, known: string[]): void {
  splitSharedStorage(known, vault, KEY, 'morrow.tabs');
  openVaultStorage(vault);
  reread();
}

// a vault opened for the first time starts from the settings in use, and keeps its own from then on
export function startPreferences(vault: string): void {
  try {
    if (localStorage.getItem(vaultKey(KEY, vault)) !== null) return;
    const start: Partial<Preferences> = { ...current, home: homeWithoutPages(current.home) };
    for (const key of OF_PAGES) delete start[key];
    localStorage.setItem(vaultKey(KEY, vault), JSON.stringify(start));
  } catch {
    // it starts from the usual settings
  }
}

// a window that stays open behind the main one, the quick capture box, takes on what changes there
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== OPEN_VAULT_KEY && !event.key.startsWith(KEY)) return;
    followOpenVault();
    reread();
  });

// called whenever a preference changes, outside react
export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

export function resolvedTheme(theme: ThemePreference): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function resolvedPalette(prefs: Pick<Preferences, 'theme' | 'palette' | 'darkPalette'>): Palette {
  return resolvedTheme(prefs.theme) === 'dark' ? prefs.darkPalette : prefs.palette;
}

export function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// whether a page shows its outline: the default for every page, unless switched for this one
export function outlineShown(prefs: Preferences, pageId: string): boolean {
  return prefs.outlines ? !prefs.hiddenOutlines.includes(pageId) : prefs.shownOutlines.includes(pageId);
}

export function toggleOutline(pageId: string): void {
  const prefs = getPreferences();
  const key = prefs.outlines ? 'hiddenOutlines' : 'shownOutlines';
  const list = prefs[key];
  setPreferences({ [key]: list.includes(pageId) ? list.filter((id) => id !== pageId) : [...list, pageId] });
}
