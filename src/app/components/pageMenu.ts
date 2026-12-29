import {
  Archive,
  ArchiveRestore,
  ArrowRightLeft,
  Columns2,
  Copy,
  Database,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  LayoutDashboard,
  Lock,
  LockOpen,
  Globe,
  LayoutTemplate,
  Network,
  FileCode2,
  FileType,
  ImageDown,
  FileDown,
  FileText,
  FileUp,
  GraduationCap,
  History,
  ListChecks,
  ListX,
  MoveHorizontal,
  PanelTop,
  Pencil,
  PenLine,
  Plus,
  Repeat2,
  RotateCcw,
  Smile,
  Star,
  StarOff,
  Trash2,
  ListTree,
  ListPlus,
  Sheet,
  SquareArrowOutUpRight,
  Table2,
  TableProperties,
  Waypoints,
} from 'lucide-react';
import { cardsInDeck, collectCards } from '../../core/flashcards';
import { canBeFolder } from '../../core/commands';
import type { PageId } from '../../core/model';
import {
  createPage,
  deleteForever,
  duplicatePage,
  exportPageDocx,
  exportPageHtml,
  exportPageMarkdown,
  exportPagePdf,
  importCsvIntoDatabase,
  publishSite,
  restorePage,
  revealPage,
  saveAsTemplate,
  setArchived,
  toggleFavorite,
  trashPage,
  turnIntoDatabase,
  turnIntoPage,
} from '../operations';
import { importMarkdown } from '../importFiles';
import { desktop } from '../platform/desktop';
import {
  getPreferences,
  outlineShown,
  PAGE_WIDTHS,
  setPreferences,
  toggleOutline,
} from '../platform/preferences';
import { navigate, openPage, routeHash } from '../router';
import { hasRoomBeside, openBeside, openTab } from '../tabs';
import { getUi, openDialog, setUi } from '../ui';
import { childrenOf, isEffectivelyTrashed } from '../../core/tree';
import { openRow } from '../openRow';
import { requestCanvasImage } from '../canvasImage';
import { getSession, getState, run } from '../workspace';
import { t } from '../i18n';
import type { MenuEntry } from './Menu';
import { menuGroup } from './menuGroup';
import { addSection, getSidebarSections, togglePageInSection } from '../sidebarSections';

// the kinds of page a person can make from the sidebar or a page's menu. without a place they go where new
// pages were set to go
export function newPageEntries(parentId?: PageId | null): MenuEntry[] {
  return [
    { label: t('sidebar.page'), icon: FileText, onSelect: () => createPage({ parentId }) },
    {
      label: t('sidebar.folder'),
      icon: Folder,
      onSelect: () => createPage({ parentId, kind: 'folder' }),
    },
    ...otherPageEntries(parentId),
  ];
}

function otherPageEntries(parentId?: PageId | null): MenuEntry[] {
  return [
    {
      label: t('sidebar.database'),
      icon: Table2,
      onSelect: () => createPage({ parentId, kind: 'database' }),
    },
    {
      label: t('sidebar.canvas'),
      icon: LayoutDashboard,
      onSelect: () => createPage({ parentId, kind: 'canvas' }),
    },
    {
      label: t('bases.title'),
      icon: TableProperties,
      onSelect: () => createPage({ parentId, kind: 'base' }),
    },
    {
      label: t('sidebar.mindMap'),
      icon: Waypoints,
      onSelect: () => createPage({ parentId, kind: 'mindmap' }),
    },
    {
      label: t('sidebar.handwriting'),
      icon: PenLine,
      onSelect: () => createPage({ parentId, kind: 'handwriting' }),
    },
    {
      label: t('sidebar.fromTemplate'),
      icon: LayoutTemplate,
      onSelect: () => openDialog({ kind: 'template', parentId }),
    },
  ];
}

// a page and a folder at hand and the other kinds behind one more row, for a folder and for the pages as a whole
export function newInsideEntries(parentId: PageId | null): MenuEntry[] {
  return [
    { label: t('pageMenu.newPage'), icon: Plus, onSelect: () => createPage({ parentId }) },
    {
      label: t('pageMenu.newFolder'),
      icon: FolderPlus,
      onSelect: () => createPage({ parentId, kind: 'folder' }),
    },
    { label: t('pageMenu.newOther'), icon: LayoutDashboard, submenu: otherPageEntries(parentId) },
  ];
}

// the other places a page or a view can open in
export function openElsewhereEntries(hash: string): MenuEntry[] {
  return [
    { label: t('pageMenu.openInNewTab'), icon: PanelTop, onSelect: () => openTab(hash) },
    ...(hasRoomBeside()
      ? [{ label: t('tabs.openSplit'), icon: Columns2, onSelect: () => openBeside(hash) }]
      : []),
  ];
}

// the menu of a page in the sidebar, where a click already opens it. a folder has nothing of its own to open
export function treePageEntries(pageId: PageId, rename: () => void): MenuEntry[] {
  const page = getState().pages[pageId];
  if (!page) return [];
  return [
    ...(page.kind === 'folder'
      ? []
      : [
          ...openElsewhereEntries(routeHash({ name: 'page', id: pageId, find: null })),
          { separator: true as const },
        ]),
    ...pageMenuEntries(pageId, rename),
  ];
}

// the menu of a page anywhere else it is shown, such as a link, a card or a row
export function placedPageEntries(pageId: PageId): MenuEntry[] {
  const { pages } = getState();
  const page = pages[pageId];
  if (!page) return [];
  const open: MenuEntry[] =
    page.kind === 'folder'
      ? []
      : [{ label: t('common.open'), icon: SquareArrowOutUpRight, onSelect: () => openRow(pageId) }];
  if (page.trashedAt !== null)
    return [
      ...open,
      { separator: true },
      { label: t('trash.restore'), icon: RotateCcw, onSelect: () => restorePage(pageId) },
      {
        label: t('trash.deleteForever'),
        icon: Trash2,
        danger: true,
        onSelect: () => deleteForever(pageId),
      },
    ];
  if (isEffectivelyTrashed(pages, pageId)) return open;
  return [
    ...open,
    // its title is where a page is renamed when it is not in the sidebar's tree
    ...treePageEntries(pageId, () => {
      openPage(pageId);
      setUi({ focusTitle: pageId });
    }),
  ];
}

// one menu definition for the sidebar row and the page header
export function pageMenuEntries(pageId: PageId, rename: () => void): MenuEntry[] {
  const page = getState().pages[pageId];
  if (!page) return [];
  // what is used now and then sits behind one row for its kind, so the menu stays short enough to scan
  return [
    ...(page.kind === 'folder'
      ? [...newInsideEntries(pageId), { separator: true as const }]
      : page.kind === 'base'
        ? []
        : [
            {
              label: page.kind === 'database' ? t('pageMenu.addRow') : t('pageMenu.addSubpage'),
              icon: Plus,
              onSelect: () => createPage({ parentId: pageId }),
            },
          ]),
    { label: t('pageMenu.rename'), icon: Pencil, shortcut: 'F2', onSelect: rename },
    {
      label: page.icon ? t('pageMenu.changeIcon') : t('pageMenu.addIcon'),
      icon: Smile,
      onSelect: () => openDialog({ kind: 'icon', pageId }),
    },
    page.favorite
      ? { label: t('pageMenu.removeFromFavorites'), icon: StarOff, onSelect: () => toggleFavorite(pageId) }
      : { label: t('pageMenu.addToFavorites'), icon: Star, onSelect: () => toggleFavorite(pageId) },
    // a section of your own in the sidebar, or a new one with this page in it
    {
      label: t('pageMenu.addToSection'),
      icon: ListPlus,
      submenu: [
        ...getSidebarSections().map((section) => ({
          label: section.name,
          checked: section.pages.includes(pageId),
          onSelect: () => void togglePageInSection(section.id, pageId),
        })),
        {
          label: t('pageMenu.newSection'),
          icon: Plus,
          onSelect: () => void addSection(t('pageMenu.newSectionName'), pageId),
        },
      ],
    },
    { separator: true },
    { label: t('pageMenu.duplicate'), icon: Copy, onSelect: () => duplicatePage(pageId) },
    {
      label: t('pageMenu.moveTo'),
      icon: ArrowRightLeft,
      onSelect: () => openDialog({ kind: 'move', pageId }),
    },
    ...menuGroup(t('editor.turnInto'), Repeat2, [
      ...(page.kind === 'page'
        ? [
            {
              label: t('pageMenu.saveAsTemplate'),
              icon: LayoutTemplate,
              onSelect: () => saveAsTemplate(pageId),
            },
          ]
        : []),
      // a folder of notes becomes a database of them, like a notion database sitting on the folder
      ...((page.kind === 'page' || page.kind === 'folder') &&
      !page.dailyDate &&
      !page.encrypted &&
      !getSession().unreadable.has(pageId)
        ? [
            {
              label: childrenOf(getState().pages, pageId).length
                ? t('pageMenu.turnSubpagesIntoDatabase')
                : t('pageMenu.turnIntoDatabase'),
              icon: Database,
              onSelect: () => turnIntoDatabase(pageId),
            },
          ]
        : []),
      ...(page.kind === 'database' || page.kind === 'folder'
        ? [{ label: t('pageMenu.turnIntoPage'), icon: FileText, onSelect: () => turnIntoPage(pageId) }]
        : []),
      ...(page.kind === 'page' && !getSession().unreadable.has(pageId) && canBeFolder(getState(), page)
        ? [
            {
              label: t('pageMenu.turnIntoFolder'),
              icon: Folder,
              onSelect: () => run({ type: 'page.setKind', id: pageId, kind: 'folder', now: Date.now() }),
            },
          ]
        : []),
    ]),
    { separator: true },
    {
      label: t('pageMenu.pageHistory'),
      icon: History,
      onSelect: () => openDialog({ kind: 'history', pageId }),
    },
    // a page with flashcards on it or inside it can be studied on its own
    ...(cardsInDeck(collectCards(getState()), getState().pages, pageId).length > 0
      ? [
          {
            label: t('pageMenu.studyFlashcards'),
            icon: GraduationCap,
            onSelect: () => navigate({ name: 'review', deck: pageId }),
          },
        ]
      : []),
    ...menuGroup(t('pageMenu.view'), Eye, [
      ...(page.kind === 'page'
        ? [
            {
              label: t('pageMenu.showOutline'),
              icon: ListTree,
              checked: outlineShown(getPreferences(), pageId),
              onSelect: () => toggleOutline(pageId),
            },
          ]
        : []),
      ...(page.kind === 'page' || page.kind === 'database' || page.kind === 'base'
        ? [
            { heading: t('pageMenu.width') },
            ...PAGE_WIDTHS.map((next) => ({
              label: t(`settings.appearance.widths.${next}`),
              icon: MoveHorizontal,
              checked: (getPreferences().pageWidths[pageId] ?? getPreferences().width) === next,
              onSelect: () => {
                const prefs = getPreferences();
                const { [pageId]: _was, ...others } = prefs.pageWidths;
                // a page set back to the width every page has needs no width of its own
                setPreferences({ pageWidths: next === prefs.width ? others : { ...others, [pageId]: next } });
              },
            })),
            { separator: true as const },
          ]
        : []),
      ...((page.kind === 'page' || page.kind === 'base') && !getSession().unreadable.has(pageId)
        ? [
            getUi().sourceMode === pageId
              ? {
                  label: t(page.kind === 'base' ? 'bases.backToViews' : 'pageMenu.backToEditor'),
                  icon: FileText,
                  onSelect: () => setUi({ sourceMode: null }),
                }
              : {
                  label: t(page.kind === 'base' ? 'bases.editText' : 'pageMenu.editAsMarkdown'),
                  icon: FileCode2,
                  onSelect: () => setUi({ sourceMode: pageId }),
                },
          ]
        : []),
      {
        label: t('pageMenu.openLocalGraph'),
        icon: Network,
        onSelect: () => navigate({ name: 'graph', focus: pageId }),
      },
      // checklists that only matter on the page, like a recipe's ingredients, can stay out of Tasks
      page.hideTasks
        ? {
            label: t('pageMenu.showInTasks'),
            icon: ListChecks,
            onSelect: () => run({ type: 'page.setHideTasks', id: pageId, hide: false }),
          }
        : {
            label: t('pageMenu.hideFromTasks'),
            icon: ListX,
            onSelect: () => run({ type: 'page.setHideTasks', id: pageId, hide: true }),
          },
    ]),
    ...(desktop?.vault && getSession().pathOf(pageId) !== null
      ? [{ label: t('pageMenu.showInFolder'), icon: FolderOpen, onSelect: () => revealPage(pageId) }]
      : []),
    ...(page.kind === 'page' && getSession().supportsEncryption
      ? page.encrypted
        ? getSession().unreadable.has(pageId)
          ? []
          : [
              {
                label: t('pageMenu.lockNow'),
                icon: Lock,
                onSelect: () => void getSession().lockPage(pageId),
              },
              {
                label: t('pageMenu.removeEncryption'),
                icon: LockOpen,
                onSelect: () => void getSession().unprotectPage(pageId),
              },
            ]
        : [
            {
              label: t('pageMenu.encryptWithPassword'),
              icon: Lock,
              onSelect: () => openDialog({ kind: 'encrypt', pageId }),
            },
          ]
      : []),
    { separator: true },
    ...menuGroup(t('pageMenu.export'), FileDown, [
      {
        label: t('pageMenu.exportMarkdown'),
        icon: FileDown,
        onSelect: () => void exportPageMarkdown(pageId),
      },
      // a canvas saves as a picture, drawn by the canvas when it is open
      ...(page.kind === 'canvas'
        ? [
            {
              label: t('canvas.saveImage'),
              icon: ImageDown,
              onSelect: () => {
                openPage(pageId);
                requestCanvasImage(pageId);
              },
            },
          ]
        : []),
      ...(page.kind === 'page' || page.kind === 'base'
        ? [
            { label: t('pageMenu.exportHtml'), icon: FileCode2, onSelect: () => void exportPageHtml(pageId) },
            { label: t('pageMenu.exportDocx'), icon: FileType, onSelect: () => void exportPageDocx(pageId) },
          ]
        : []),
      ...(desktop && page.kind !== 'canvas'
        ? [{ label: t('pageMenu.exportPdf'), icon: FileText, onSelect: () => void exportPagePdf(pageId) }]
        : []),
      { label: t('pageMenu.publishWebsite'), icon: Globe, onSelect: () => void publishSite(pageId) },
    ]),
    ...menuGroup(t('sidebar.import'), FileUp, [
      { label: t('pageMenu.importMarkdownHere'), icon: FileUp, onSelect: () => void importMarkdown(pageId) },
      ...(page.kind === 'database'
        ? [
            {
              label: t('pageMenu.importCsvHere'),
              icon: Sheet,
              onSelect: () => void importCsvIntoDatabase(pageId),
            },
          ]
        : []),
    ]),
    { separator: true },
    page.archivedAt === null
      ? { label: t('pageMenu.archive'), icon: Archive, onSelect: () => setArchived(pageId, true) }
      : { label: t('pageMenu.unarchive'), icon: ArchiveRestore, onSelect: () => setArchived(pageId, false) },
    {
      label: t('pageMenu.moveToTrash'),
      icon: Trash2,
      danger: true,
      shortcut: 'Del',
      onSelect: () => trashPage(pageId),
    },
  ];
}
