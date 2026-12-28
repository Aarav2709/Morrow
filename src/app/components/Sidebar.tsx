import {
  BookOpen,
  Archive,
  Bell,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  GraduationCap,
  Hash,
  Home,
  LayoutDashboard,
  PenLine,
  Waypoints,
  LayoutTemplate,
  Lock,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Power,
  Search,
  Settings,
  Sparkles,
  Star,
  Table2,
  TableProperties,
  Trash2,
  Paperclip,
  Vault,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Fragment, memo, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { canvasMode } from '../../core/canvas';
import { displayTitle } from '../../core/model';
import type { PageId, PageMeta, WorkspaceState } from '../../core/model';
import { collectTasks } from '../../core/tasks';
import {
  ancestorsOf,
  childrenOf,
  effectiveParent,
  isDescendantOf,
  livePages,
  archivedPages,
  trashedPages,
} from '../../core/tree';
import { collectCards, dueCards } from '../../core/flashcards';
import { collectTags } from '../../core/tags';
import { findTemplatesPage, listTemplates } from '../../core/templates';
import {
  addPageToSection,
  leaveSections,
  placeInSection,
  togglePageInSection,
  updateSection,
  useSidebarSections,
} from '../sidebarSections';
import { useReviewLog } from '../review';
import { useUnreadCount } from '../notifications';
import { runAction } from '../actions';
import { keepsRunning } from '../background';
import { shortcutOf, withKeys } from '../shortcuts';
import { t, tAction, useTranslation } from '../i18n';
import { canOpenFolders, desktop } from '../platform/desktop';
import { useVaultLook, vaultIcon } from '../platform/vault';
import { chooseVaultFolder, switchVault } from '../vaults';
import { importMarkdown } from '../importFiles';
import { carriesFiles } from '../fileDrag';
import {
  createPage,
  dropFilesOn,
  expandPage,
  movePage,
  takesFiles,
  toggleFavorite,
  trashPage,
} from '../operations';
import { getPreferences, setPreferences, sidebarGroupOf, usePreferences } from '../platform/preferences';
import type { SIDEBAR_GROUPS, SidebarItem, SidebarModule } from '../platform/preferences';
import { navigate, openPage, useActiveRoute } from '../router';
import type { Route } from '../router';
import { pointerPlace, showContextMenu } from '../contextMenu';
import { openDialog, setUi, useUi } from '../ui';
import { getSession, getState, run, useWorkspace } from '../workspace';
import { Menu } from './Menu';
import type { MenuAnchor, MenuEntry } from './Menu';
import { newPageEntries, treePageEntries } from './pageMenu';
import {
  customiseEntry,
  favoritesEntries,
  navItemEntries,
  pagesEntries,
  sectionEntries,
} from './sidebarMenus';
import { Emoji } from './Emoji';
import { Logo } from './primitives';
import { PAGE_DRAG_TYPE } from '../editor/PageLink';
import { placeFavorite, sortFavorites, useFavoriteOrder } from '../favoriteOrder';

// a favourite being dragged within favourites, to give it a new place
const FAVORITE_DRAG_TYPE = 'application/x-morrow-favorite';

type DropZone = 'before' | 'inside' | 'after';

// the page being dragged and the tree it is dragged from. Pages and each section are trees of their own, and
// a page goes from one to another
let dragged: { id: PageId; tree: string } | null = null;
const setDragged = (page: typeof dragged) => void (dragged = page);

// a canvas is made as a mind map, as handwriting or as neither, and stays that
function canvasIcon(page: PageMeta): LucideIcon {
  const mode = canvasMode(getState().docs[page.id]);
  return mode === 'mindmap' ? Waypoints : mode === 'handwriting' ? PenLine : LayoutDashboard;
}

export function pageIcon(page: PageMeta): LucideIcon {
  if (page.kind === 'journal') return BookOpen;
  if (page.kind === 'database') return Table2;
  if (page.kind === 'canvas') return canvasIcon(page);
  if (page.kind === 'base') return TableProperties;
  if (page.kind === 'templates') return LayoutTemplate;
  if (page.kind === 'folder') return Folder;
  if (page.dailyDate) return CalendarDays;
  return FileText;
}

export function PageIcon({ page, open }: { page: PageMeta; open?: boolean }) {
  if (page.encrypted) return <Lock size={15} strokeWidth={1.75} className="icon-kind-locked" />;
  if (page.icon) return <Emoji emoji={page.icon} />;
  // each kind of page has its own colour when colourful pages are on
  const kind = page.dailyDate ? 'daily' : page.kind;
  const props = { size: 15, strokeWidth: 1.75, className: `icon-kind-${kind}` };
  if (page.kind === 'journal') return <BookOpen {...props} />;
  if (page.kind === 'database') return <Table2 {...props} />;
  if (page.kind === 'canvas') {
    const mode = canvasMode(getState().docs[page.id]);
    if (mode === 'mindmap') return <Waypoints {...props} />;
    if (mode === 'handwriting') return <PenLine {...props} />;
    return <LayoutDashboard {...props} />;
  }
  if (page.kind === 'base') return <TableProperties {...props} />;
  if (page.kind === 'templates') return <LayoutTemplate {...props} />;
  if (page.kind === 'folder') return open ? <FolderOpen {...props} /> : <Folder {...props} />;
  if (page.dailyDate) return <CalendarDays {...props} />;
  return <FileText {...props} />;
}

// a link of the sidebar, shown with its name in a list or as an icon in a row
interface NavLink {
  item: SidebarItem;
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
  // the view it opens, which its menu can open elsewhere
  route?: Route;
  hint?: string;
  count?: number;
  // a count that asks to be looked at, such as unread notifications, in the accent rather than muted
  badge?: { count: number; label: string };
}

function NavItem({ link, iconOnly }: { link: NavLink; iconOnly?: boolean }) {
  const { item, icon: Icon, label, active, onClick, route, hint, count, badge } = link;
  const unread = badge && badge.count > 0 ? badge : null;
  // a row of icons has no room for a name or a count, both are in what shows when it is pointed at
  const tip = iconOnly
    ? [hint ? `${label} (${hint})` : label, ...(unread ? [unread.label] : count ? [String(count)] : [])].join(
        ', ',
      )
    : undefined;
  return (
    <button
      type="button"
      className={`nav-item${iconOnly ? ' is-icon' : ''}${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      aria-label={iconOnly ? (unread ? `${label}, ${unread.label}` : label) : undefined}
      title={tip}
      onClick={onClick}
      onContextMenu={(event) => showContextMenu(event, label, navItemEntries(item, label, route))}
    >
      <Icon size={iconOnly ? 17 : 16} strokeWidth={1.75} />
      {iconOnly ? (
        unread && <span className="nav-dot" />
      ) : (
        <>
          <span className="nav-label">{label}</span>
          {count !== undefined && count > 0 && <span className="nav-count">{count}</span>}
          {unread && (
            <span className="nav-badge" aria-label={unread.label}>
              {unread.count > 99 ? '99+' : unread.count}
            </span>
          )}
          {hint && <kbd className="nav-hint">{hint}</kbd>}
        </>
      )}
    </button>
  );
}

// how wide an icon of a row is, with the space before the next one. a finger needs more of it than the mouse
const iconStep = () => (window.matchMedia('(pointer: coarse)').matches ? 42 : 34);

// the links beside each other as icons. the ones the sidebar is too narrow for are in a menu at the end
function NavIcons({ links }: { links: NavLink[] }) {
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(7);
  const [more, setMore] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => setRoom(Math.max(2, Math.floor((element.clientWidth + 2) / iconStep())));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shown = links.length > room ? links.slice(0, room - 1) : links;
  const rest = links.slice(shown.length);
  return (
    <div ref={row} className="nav-icons">
      {shown.map((link) => (
        <NavItem key={link.item} link={link} iconOnly />
      ))}
      {rest.length > 0 && (
        <button
          type="button"
          className={`nav-item is-icon${rest.some((link) => link.active) ? ' is-active' : ''}`}
          aria-haspopup="menu"
          aria-expanded={more !== null}
          aria-label={t('sidebar.moreLinks')}
          title={t('sidebar.moreLinks')}
          onClick={(event) => setMore(more ? null : event.currentTarget)}
        >
          <Ellipsis size={17} strokeWidth={1.75} />
          {rest.some((link) => link.badge && link.badge.count > 0) && <span className="nav-dot" />}
        </button>
      )}
      {more && (
        <Menu
          anchor={more}
          label={t('sidebar.moreLinks')}
          onClose={() => setMore(null)}
          entries={rest.map((link) => ({
            label: link.label,
            icon: link.icon,
            shortcut: link.hint ?? (link.count ? String(link.count) : undefined),
            checked: link.active,
            onSelect: link.onClick,
          }))}
        />
      )}
    </div>
  );
}

function NavLinks({ links, asIcons }: { links: Array<NavLink | false>; asIcons: boolean }) {
  const shown = links.filter((link) => link !== false);
  if (asIcons) return <NavIcons links={shown} />;
  return shown.map((link) => <NavItem key={link.item} link={link} />);
}

// a section's name, which folds the section away and opens it again. a section of your own is renamed right here
function SectionHeading({
  name,
  open,
  onToggle,
  menu,
  onRename,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
  menu: () => MenuEntry[];
  // set while it is being renamed, called with nothing when that is given up
  onRename?: (name: string | null) => void;
}) {
  if (onRename)
    return (
      <h2 className="sidebar-heading">
        <NameInput label={t('settings.sidebar.sectionName')} value={name} onDone={onRename} />
      </h2>
    );
  return (
    <h2 className="sidebar-heading">
      <button
        type="button"
        className="sidebar-fold"
        aria-expanded={open}
        onClick={onToggle}
        onContextMenu={(event) => showContextMenu(event, name, menu())}
      >
        <span className="sidebar-fold-name">{name}</span>
        <ChevronRight size={12} strokeWidth={2} className={open ? 'is-open' : ''} aria-hidden="true" />
      </button>
    </h2>
  );
}

export function Sidebar() {
  const { t, tp } = useTranslation();
  // the sidebar catches up just after typing, so its counts and tree never hold up a keystroke
  const state = useDeferredValue(useWorkspace());
  const route = useActiveRoute();
  const prefs = usePreferences();
  const activeId = route.name === 'page' ? route.id : null;
  const live = useMemo(() => livePages(state.pages), [state.pages]);
  const favoriteOrder = useFavoriteOrder();
  const favorites = useMemo(
    () =>
      sortFavorites(
        live.filter((page) => page.favorite),
        favoriteOrder,
        (a, b) => displayTitle(a).localeCompare(displayTitle(b)),
      ),
    [live, favoriteOrder],
  );
  // where a favourite being dragged would go, above or below another
  const [favoriteDrop, setFavoriteDrop] = useState<{ id: PageId; zone: DropZone } | null>(null);
  const allSections = useSidebarSections();
  const noSections = prefs.hiddenModules.includes('custom');
  // a page put in a section of your own moves there from Pages, with its subpages. a hidden section gives
  // its pages back to Pages, so they never go out of sight
  const customSections = useMemo(
    () => (noSections ? [] : allSections.filter((section) => !section.hidden)),
    [allSections, noSections],
  );
  const inSections = useMemo(
    () => new Set(customSections.flatMap((section) => section.pages)),
    [customSections],
  );
  const [dropSection, setDropSection] = useState<string | null>(null);
  // a page is renamed in its row, so every section is open while that goes on
  const renaming = useUi().renaming !== null;
  const isOpen = (section: string) => renaming || !prefs.foldedSections.includes(section);
  const [renamingSection, setRenamingSection] = useState<string | null>(null);
  const heading = (section: string, name: string, menu: () => MenuEntry[]) => (
    <SectionHeading
      name={name}
      open={isOpen(section)}
      menu={menu}
      {...(renamingSection === section
        ? {
            onRename: (next: string | null) => {
              setRenamingSection(null);
              if (next?.trim() && next.trim() !== name) void updateSection(section, { name: next.trim() });
            },
          }
        : {})}
      onToggle={() => {
        const folded = getPreferences().foldedSections;
        setPreferences({
          foldedSections: folded.includes(section)
            ? folded.filter((id) => id !== section)
            : [...folded, section],
        });
      }}
    />
  );
  const [favoriteMenu, setFavoriteMenu] = useState<{ id: PageId; anchor: MenuAnchor } | null>(null);
  // templates have a section of their own rather than sitting among the pages
  const templatesPage = useMemo(() => findTemplatesPage(state), [state]);
  const templateCount = useMemo(() => listTemplates(state).length, [state]);
  const trashCount = useMemo(() => trashedPages(state.pages).length, [state.pages]);
  const archiveCount = useMemo(() => archivedPages(state.pages).length, [state.pages]);
  const openTasks = useMemo(() => collectTasks(state).filter((task) => !task.checked).length, [state]);
  const tagCount = useMemo(() => collectTags(state).length, [state]);
  const reviewLog = useReviewLog();
  const cards = useMemo(() => collectCards(state), [state]);
  const dueCount = useMemo(() => dueCards(cards, reviewLog, new Date()).length, [cards, reviewLog]);
  const unread = useUnreadCount();
  const [newMenu, setNewMenu] = useState<HTMLElement | null>(null);
  const [vaultMenu, setVaultMenu] = useState<{
    anchor: MenuAnchor;
    recent: Array<{ path: string; name: string; icon?: string | null; exists: boolean }>;
  } | null>(null);
  const location = getSession().location;
  const openVaultMenu = (anchor: MenuAnchor) =>
    void desktop?.vault?.state().then((vaults) => setVaultMenu({ anchor, recent: vaults.recent }));
  const { name: shownVaultName, icon: shownVaultIcon } = useVaultLook(location);
  // the journal is lit for its own view and for any daily note open
  const inJournal =
    route.name === 'journal' ||
    (activeId !== null && (!!state.pages[activeId]?.dailyDate || state.pages[activeId]?.kind === 'journal'));
  const resizing = useRef(false);

  const startResize = (event: React.PointerEvent) => {
    event.preventDefault();
    resizing.current = true;
    const startX = event.clientX;
    const startWidth = getPreferences().sidebarWidth;
    const onMove = (move: PointerEvent) => {
      setPreferences({ sidebarWidth: Math.min(420, Math.max(208, startWidth + move.clientX - startX)) });
    };
    const onUp = () => {
      resizing.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const shown = (module: SidebarModule) => !prefs.hiddenModules.includes(module);

  const go = (fn: () => void) => () => {
    fn();
    setUi({ mobileSidebar: false });
  };

  const order = prefs.sidebarOrder;
  const topItems: Record<TopItem, NavLink | false> = {
    search: shown('search') && {
      item: 'search',
      icon: Search,
      label: t('common.search'),
      hint: shortcutOf('search'),
      onClick: () => setUi({ palette: true, mobileSidebar: false }),
    },
    home: {
      item: 'home',
      route: { name: 'home' },
      icon: Home,
      label: t('settings.general.startPages.home'),
      active: route.name === 'home',
      onClick: go(() => navigate({ name: 'home' })),
    },
    // daily notes live in a view of their own, which writes today's note with one click
    daily: shown('daily') && {
      item: 'daily',
      route: { name: 'journal' },
      icon: BookOpen,
      label: t('journal.title'),
      active: inJournal,
      onClick: go(() => navigate({ name: 'journal' })),
    },
    tasks: shown('tasks') && {
      item: 'tasks',
      route: { name: 'tasks' },
      icon: CheckSquare,
      label: t('sidebar.tasks'),
      active: route.name === 'tasks',
      count: openTasks,
      onClick: go(() => navigate({ name: 'tasks' })),
    },
    // templates open a view of their own with a search, so dozens of them never crowd the sidebar
    templates: shown('templates') && {
      item: 'templates',
      route: { name: 'templates' },
      icon: LayoutTemplate,
      label: t('dialogs.templates'),
      active: route.name === 'templates' || (!!templatesPage && activeId === templatesPage.id),
      count: templateCount || undefined,
      onClick: go(() => navigate({ name: 'templates' })),
    },
    tags: shown('tags') && {
      item: 'tags',
      route: { name: 'tags' },
      icon: Hash,
      label: t('sidebar.tags'),
      active: route.name === 'tags' || route.name === 'tag',
      count: tagCount,
      onClick: go(() => navigate({ name: 'tags' })),
    },
    review: shown('review') && {
      item: 'review',
      route: { name: 'review' },
      icon: GraduationCap,
      label: t('sidebar.review'),
      active: route.name === 'review',
      count: dueCount,
      onClick: go(() => navigate({ name: 'review' })),
    },
    graph: shown('graph') && {
      item: 'graph',
      route: { name: 'graph', focus: null },
      icon: Network,
      label: t('sidebar.graph'),
      active: route.name === 'graph',
      onClick: go(() => navigate({ name: 'graph', focus: null })),
    },
    files: shown('files') && {
      item: 'files',
      route: { name: 'files' },
      icon: Paperclip,
      label: t('files.title'),
      active: route.name === 'files',
      onClick: go(() => navigate({ name: 'files' })),
    },
    assistant: prefs.assistant &&
      !!(desktop?.assistant || desktop?.acp) && {
        item: 'assistant',
        icon: Sparkles,
        label: t('settings.sections.assistant'),
        active: prefs.assistantOpen || route.name === 'agent',
        onClick: go(() => {
          if (prefs.assistantEngine === 'acp' && desktop?.acp && prefs.acpChatLocation === 'tab') {
            navigate({ name: 'agent' });
          } else {
            setPreferences({ assistantOpen: !prefs.assistantOpen });
          }
        }),
      },
  };
  // favourites only show once there is something in them
  const sectionItems: Record<SectionItem, React.ReactNode> = {
    favorites: shown('favorites') && favorites.length > 0 && (
      <section className="sidebar-section" aria-label={t('sidebar.favorites')}>
        {heading('favorites', t('sidebar.favorites'), favoritesEntries)}
        <ul className="flat-list" hidden={!isOpen('favorites')}>
          {favorites.map((page) => {
            return (
              <li key={page.id}>
                <button
                  type="button"
                  data-page-id={page.id}
                  className={`tree-row flat${activeId === page.id ? ' is-active' : ''}${favoriteMenu?.id === page.id ? ' is-menu-open' : ''}${favoriteDrop?.id === page.id ? ` drop-${favoriteDrop.zone}` : ''}`}
                  onClick={go(() => openPage(page.id))}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(PAGE_DRAG_TYPE, page.id);
                    event.dataTransfer.setData(FAVORITE_DRAG_TYPE, page.id);
                    event.dataTransfer.setData('text/plain', displayTitle(page));
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(event) => {
                    const files = carriesFiles(event.dataTransfer) && takesFiles(page.id);
                    if (!files && !event.dataTransfer.types.includes(FAVORITE_DRAG_TYPE)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = files ? 'copy' : 'move';
                    const box = event.currentTarget.getBoundingClientRect();
                    const zone = files
                      ? 'inside'
                      : event.clientY < box.top + box.height / 2
                        ? 'before'
                        : 'after';
                    if (favoriteDrop?.id !== page.id || favoriteDrop.zone !== zone)
                      setFavoriteDrop({ id: page.id, zone });
                  }}
                  onDragLeave={() => setFavoriteDrop((current) => (current?.id === page.id ? null : current))}
                  onDragEnd={() => setFavoriteDrop(null)}
                  onDrop={(event) => {
                    const id = event.dataTransfer.getData(FAVORITE_DRAG_TYPE);
                    const zone = favoriteDrop?.zone === 'before' ? 'before' : 'after';
                    setFavoriteDrop(null);
                    if (!id && carriesFiles(event.dataTransfer)) {
                      event.preventDefault();
                      dropFilesOn(page.id, event.dataTransfer);
                    }
                    if (!id) return;
                    event.preventDefault();
                    void placeFavorite(
                      favorites.map((item) => item.id),
                      id,
                      page.id,
                      zone,
                    );
                  }}
                  // a favourite has the same menu as the page in the tree
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setFavoriteMenu({ id: page.id, anchor: pointerPlace(event) });
                  }}
                >
                  <span className="tree-icon">
                    <PageIcon page={page} />
                  </span>
                  <span className="tree-title">{displayTitle(page)}</span>
                  {/* the star takes the page out of favourites right here */}
                  <span
                    role="button"
                    tabIndex={-1}
                    className="favorite-mark"
                    title={t('pageMenu.removeFromFavorites')}
                    aria-label={t('pageMenu.removeFromFavorites')}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleFavorite(page.id);
                    }}
                  >
                    <Star size={12} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    ),
    // sections of your own, each a list of pages like favourites. an empty one shows too, so a page can be
    // dragged into it from the tree
    custom: customSections.map((section) => {
      const pages = section.pages
        .map((id) => state.pages[id])
        .filter((page): page is PageMeta => !!page && page.trashedAt === null);
      return (
        <section
          key={section.id}
          className={`sidebar-section${dropSection === section.id ? ' is-drop-target' : ''}`}
          aria-label={section.name}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(PAGE_DRAG_TYPE)) return;
            // over a page of the section, which shows where the drop goes itself
            if (event.defaultPrevented) return setDropSection(null);
            event.preventDefault();
            // the page tree lets its rows only be moved, a drop asking to link them is refused
            event.dataTransfer.dropEffect = 'move';
            setDropSection(section.id);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropSection(null);
          }}
          onDrop={(event) => {
            const id = event.dataTransfer.getData(PAGE_DRAG_TYPE);
            setDropSection(null);
            if (!id || event.defaultPrevented) return;
            event.preventDefault();
            void addPageToSection(section.id, id);
          }}
        >
          {heading(section.id, section.name, () =>
            sectionEntries(section, () => setRenamingSection(section.id)),
          )}
          {isOpen(section.id) && pages.length === 0 && (
            <p className="sidebar-section-hint">{t('sidebar.sectionEmpty')}</p>
          )}
          {/* a tree of its own, each page with its subpages under it, the way Pages shows them */}
          {isOpen(section.id) && pages.length > 0 && (
            <PageTree
              state={state}
              activeId={activeId}
              expanded={prefs.expanded}
              label={section.name}
              roots={pages.map((page) => page.id)}
              hidden={inSections}
              onRootDrop={(id, target, zone) => void placeInSection(section.id, id, target, zone)}
              onRemoveRoot={(id) => void togglePageInSection(section.id, id)}
              removeLabel={t('sidebar.removeFromSection', { name: section.name })}
            />
          )}
        </section>
      );
    }),
    // a page dragged out of a section comes back anywhere on Pages, or right where it is dropped in the tree
    pages: shown('pages') && (
      <section
        className={`sidebar-section${dropSection === 'pages' ? ' is-drop-target' : ''}`}
        aria-label={t('sidebar.pagesHeading')}
        onDragOver={(event) => {
          if (event.defaultPrevented) return setDropSection(null);
          if (!dragged || !inSections.has(dragged.id)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDropSection('pages');
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropSection(null);
        }}
        onDrop={(event) => {
          setDropSection(null);
          if (event.defaultPrevented || !dragged) return;
          event.preventDefault();
          void leaveSections(dragged.id);
        }}
      >
        <div className="sidebar-heading-row">
          {heading('pages', t('sidebar.pagesHeading'), pagesEntries)}
          <button
            type="button"
            className="icon-button small"
            aria-label={t('sidebar.newPageAria')}
            aria-haspopup="menu"
            title={withKeys(t('sidebar.newPageAria'), 'page.new')}
            onClick={(event) => setNewMenu(event.currentTarget)}
          >
            <Plus size={15} strokeWidth={1.75} />
          </button>
        </div>
        {!isOpen('pages') ? null : live.length === 0 ? (
          <div className="sidebar-empty">
            <p>{t('sidebar.noPages')}</p>
            <button type="button" className="link-button" onClick={() => createPage()}>
              {t('sidebar.createFirstPage')}
            </button>
          </div>
        ) : (
          <PageTree state={state} activeId={activeId} expanded={prefs.expanded} hidden={inSections} />
        )}
      </section>
    ),
  };
  const bottomItems: Record<BottomItem, NavLink | false> = {
    import: shown('import') && {
      item: 'import',
      icon: FileUp,
      label: t('sidebar.import'),
      onClick: () => void importMarkdown(),
    },
    archive: shown('archive') &&
      (archiveCount > 0 || route.name === 'archive') && {
        item: 'archive',
        route: { name: 'archive' },
        icon: Archive,
        label: t('sidebar.archive'),
        active: route.name === 'archive',
        count: archiveCount,
        onClick: go(() => navigate({ name: 'archive' })),
      },
    // the trash shows once something is in it
    trash: shown('trash') &&
      (trashCount > 0 || route.name === 'trash') && {
        item: 'trash',
        route: { name: 'trash' },
        icon: Trash2,
        label: t('sidebar.trash'),
        active: route.name === 'trash',
        count: trashCount,
        onClick: go(() => navigate({ name: 'trash' })),
      },
    notifications: shown('notifications') && {
      item: 'notifications',
      route: { name: 'notifications' },
      icon: Bell,
      label: t('sidebar.notifications'),
      active: route.name === 'notifications',
      badge: { count: unread, label: tp('notifications.unread', unread, { count: unread }) },
      onClick: go(() => navigate({ name: 'notifications' })),
    },
    settings: {
      item: 'settings',
      icon: Settings,
      label: t('settings.title'),
      onClick: () => openDialog({ kind: 'settings' }),
    },
  };

  return (
    <aside
      className="sidebar"
      aria-label={t('sidebar.sidebar')}
      style={{ '--sidebar-width': `${prefs.sidebarWidth}px` } as React.CSSProperties}
    >
      <div className="sidebar-header">
        {location && desktop?.vault ? (
          <button
            type="button"
            className="brand"
            aria-label={t('sidebar.switchVaultAria', { name: shownVaultName })}
            title={location}
            onClick={(event) => openVaultMenu(event.currentTarget)}
            onContextMenu={(event) => {
              event.preventDefault();
              openVaultMenu(pointerPlace(event));
            }}
          >
            {shownVaultIcon ? (
              <span className="brand-icon" aria-hidden>
                <Emoji emoji={shownVaultIcon} />
              </span>
            ) : (
              <Logo size={20} />
            )}
            <span className="brand-name">{shownVaultName}</span>
            <ChevronDown size={13} className="brand-chevron" />
          </button>
        ) : (
          <button
            type="button"
            className="brand"
            onClick={go(() => navigate({ name: 'home' }))}
            aria-label={t('sidebar.morrowHome')}
          >
            <Logo size={20} />
            <span className="brand-name">Morrow</span>
          </button>
        )}
        {/* shown over the page while hidden, the button keeps it open rather than hiding it */}
        <button
          type="button"
          className="icon-button"
          aria-label={prefs.sidebarOpen ? t('sidebar.collapseSidebar') : t('topBar.showSidebar')}
          title={withKeys(
            prefs.sidebarOpen ? t('sidebar.collapseSidebar') : t('topBar.showSidebar'),
            'view.sidebar',
          )}
          onClick={() => runAction('view.sidebar')}
        >
          {prefs.sidebarOpen ? (
            <PanelLeftClose size={16} strokeWidth={1.75} />
          ) : (
            <PanelLeftOpen size={16} strokeWidth={1.75} />
          )}
        </button>
      </div>

      <nav className="sidebar-nav" aria-label={t('sidebar.main')}>
        <NavLinks
          links={order
            .filter((item) => sidebarGroupOf(item) === 'top')
            .map((item) => topItems[item as TopItem])}
          asIcons={prefs.sidebarIcons.top}
        />
      </nav>

      <div
        className="sidebar-scroll"
        // the space around the pages is for the pages as a whole, a page or a heading took the click already
        onContextMenu={(event) => {
          if (!event.defaultPrevented) showContextMenu(event, t('sidebar.pagesHeading'), pagesEntries());
        }}
      >
        {order
          .filter((item) => sidebarGroupOf(item) === 'sections')
          .map((item) => (
            <Fragment key={item}>{sectionItems[item as SectionItem]}</Fragment>
          ))}
      </div>

      <div className="sidebar-footer">
        <NavLinks
          links={order
            .filter((item) => sidebarGroupOf(item) === 'bottom')
            .map((item) => bottomItems[item as BottomItem])}
          asIcons={prefs.sidebarIcons.bottom}
        />
      </div>
      {favoriteMenu && (
        <Menu
          anchor={favoriteMenu.anchor}
          label={t('pageMenu.pageOptions')}
          entries={treePageEntries(favoriteMenu.id, () => {
            // renaming happens in the tree, where the page is opened to it
            openPage(favoriteMenu.id);
            setUi({ renaming: favoriteMenu.id });
          })}
          onClose={() => setFavoriteMenu(null)}
        />
      )}
      {newMenu && (
        <Menu
          anchor={newMenu}
          label={t('common.add')}
          entries={newPageEntries()}
          onClose={() => setNewMenu(null)}
        />
      )}
      {vaultMenu && (
        <Menu
          anchor={vaultMenu.anchor}
          label={t('sidebar.vaultsMenu')}
          onClose={() => setVaultMenu(null)}
          entries={[
            { heading: t('sidebar.vaultsHeading') },
            ...vaultMenu.recent
              .filter((item) => item.exists)
              .map((item) => ({
                label: item.name,
                // each vault has an icon, its own or a plain one, so its name lines up with the rows below
                icon: Vault,
                emoji: vaultIcon(item.icon),
                checked: item.path === location,
                onSelect: () => {
                  if (item.path !== location) void switchVault(item.path);
                },
              })),
            { separator: true },
            ...(!canOpenFolders
              ? []
              : [
                  {
                    label: t('sidebar.openAnotherFolder'),
                    icon: FolderOpen,
                    onSelect: () => void chooseVaultFolder(),
                  },
                ]),
            {
              label: t('sidebar.createNewVault'),
              icon: FolderPlus,
              onSelect: () => openDialog({ kind: 'newVault' }),
            },
            {
              label: t('sidebar.showVaultFolder'),
              icon: FolderOpen,
              onSelect: () => void desktop?.vault?.reveal(''),
            },
            { separator: true },
            {
              label: t('settings.general.startPages.home'),
              icon: Home,
              onSelect: () => navigate({ name: 'home' }),
            },
            customiseEntry(),
            ...(keepsRunning()
              ? [
                  { separator: true as const },
                  { label: tAction('app.quit'), icon: Power, onSelect: () => runAction('app.quit') },
                ]
              : []),
          ]}
        />
      )}
      <div
        className="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('sidebar.resizeSidebar')}
        onPointerDown={startResize}
      />
    </aside>
  );
}

type TopItem = (typeof SIDEBAR_GROUPS.top)[number];
type SectionItem = (typeof SIDEBAR_GROUPS.sections)[number];
type BottomItem = (typeof SIDEBAR_GROUPS.bottom)[number];

interface TreeProps {
  state: WorkspaceState;
  activeId: PageId | null;
  expanded: string[];
  // the tree's name for screen readers, Pages unless it is a section's
  label?: string;
  // the pages at the top of the tree, in this order. without them, the top pages of the vault
  roots?: PageId[];
  // pages shown in a section of their own, left out everywhere else in the tree
  hidden?: ReadonlySet<PageId>;
  // a page dropped above or below one at the top of a section's tree, which orders the section
  onRootDrop?: (id: PageId, target: PageId, zone: 'before' | 'after') => void;
  onRemoveRoot?: (id: PageId) => void;
  removeLabel?: string;
}

const SUBPAGES_SHOWN = 50;

const PageTree = memo(function PageTree({
  state,
  activeId,
  expanded,
  label,
  roots,
  hidden,
  onRootDrop,
  onRemoveRoot,
  removeLabel,
}: TreeProps) {
  const ui = useUi();
  const [drop, setDrop] = useState<{ id: PageId; zone: DropZone } | null>(null);
  const [menu, setMenu] = useState<{ id: PageId; anchor: MenuAnchor } | null>(null);
  const tree = useId();
  const treeRef = useRef<HTMLUListElement>(null);
  // how many subpages each folder shows, a journal of years opens with its latest days and the rest on request
  const [limits, setLimits] = useState<Record<string, number>>({});

  const ancestorIds = useMemo(
    () => new Set(activeId ? ancestorsOf(state.pages, activeId).map((page) => page.id) : []),
    [activeId, state.pages],
  );
  // folders closed by hand around the open page, until another page is opened
  const [closed, setClosed] = useState<{ around: PageId | null; ids: PageId[] }>({ around: null, ids: [] });
  const expandedSet = useMemo(() => {
    const set = new Set(expanded);
    // the open page is always revealed
    if (activeId)
      for (const ancestor of ancestorsOf(state.pages, activeId))
        if (closed.around !== activeId || !closed.ids.includes(ancestor.id)) set.add(ancestor.id);
    return set;
  }, [expanded, activeId, state.pages, closed]);

  const toggle = (id: PageId) => {
    const current = getPreferences().expanded;
    if (expandedSet.has(id)) {
      setPreferences({ expanded: current.filter((item) => item !== id) });
      if (activeId && ancestorIds.has(id)) {
        if (state.pages[id]?.kind === 'folder')
          setClosed({ around: activeId, ids: [...(closed.around === activeId ? closed.ids : []), id] });
        else openPage(id);
      }
    } else {
      setClosed({ ...closed, ids: closed.ids.filter((item) => item !== id) });
      setPreferences({ expanded: [...current.filter((item) => item !== id), id] });
    }
  };

  // where a page let go here would go. one from elsewhere joins the pages at the top of a section, it only
  // goes inside one of them when it is in the section already
  const zoneOver = (target: PageMeta, zone: DropZone): DropZone | null => {
    if (!dragged || dragged.id === target.id || isDescendantOf(state.pages, target.id, dragged.id))
      return null;
    return zone === 'inside' && dragged.tree !== tree && roots?.includes(target.id) ? 'after' : zone;
  };

  const onDrop = (target: PageMeta, over: DropZone): boolean => {
    const zone = zoneOver(target, over);
    const id = dragged?.id;
    setDrop(null);
    if (!id || !zone) return false;
    setDragged(null);
    // the top of a section's tree is in the section's own order, not where the pages are in the vault
    if (zone !== 'inside' && onRootDrop && roots?.includes(target.id)) {
      onRootDrop(id, target.id, zone);
      return true;
    }
    const parentId = zone === 'inside' ? target.id : effectiveParent(state.pages, target);
    const siblings = childrenOf(state.pages, parentId).filter((page) => page.id !== id);
    const index = siblings.findIndex((page) => page.id === target.id) + (zone === 'after' ? 1 : 0);
    if (!movePage(id, parentId, ...(zone === 'inside' ? [] : [index]))) return true;
    if (zone === 'inside') expandPage(target.id);
    // given a place among the pages of the vault, it no longer shows in a section
    void leaveSections(id);
    return true;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const rows = Array.from(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);
    const current = document.activeElement as HTMLElement | null;
    const index = rows.indexOf(current as HTMLElement);
    if (index === -1) return;
    const id = current!.dataset.pageId!;
    const page = state.pages[id];
    if (!page) return;
    const hasChildren = childrenOf(state.pages, id).length > 0;
    const focus = (row: HTMLElement | undefined) => row?.focus();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focus(rows[index + 1]);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focus(rows[index - 1]);
        break;
      case 'ArrowRight':
        event.preventDefault();
        if (hasChildren && !expandedSet.has(id)) toggle(id);
        else if (hasChildren) focus(rows[index + 1]);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (hasChildren && expandedSet.has(id)) toggle(id);
        else if (page.parentId) focus(rows.find((row) => row.dataset.pageId === page.parentId));
        break;
      case 'Enter':
        event.preventDefault();
        if (page.kind === 'folder') {
          toggle(id);
          break;
        }
        openPage(id);
        setUi({ mobileSidebar: false });
        break;
      case 'F2':
        event.preventDefault();
        setUi({ renaming: id });
        break;
      case 'Delete':
        event.preventDefault();
        trashPage(id);
        break;
      case 'ContextMenu':
        event.preventDefault();
        setMenu({ id, anchor: current! });
        break;
      case 'F10':
        if (!event.shiftKey) break;
        event.preventDefault();
        setMenu({ id, anchor: current! });
        break;
    }
  };

  const renderLevel = (parentId: PageId | null, depth: number): React.ReactNode => {
    // daily notes are in the journal's own view, so the journal and the templates leave the tree
    const all =
      parentId === null && roots
        ? roots
            .map((id) => state.pages[id])
            .filter((page): page is PageMeta => !!page && page.trashedAt === null && page.archivedAt === null)
        : childrenOf(state.pages, parentId).filter(
            (page) =>
              page.archivedAt === null &&
              !hidden?.has(page.id) &&
              (parentId !== null || (page.kind !== 'journal' && page.kind !== 'templates')),
          );
    if (all.length === 0) return null;
    const key = parentId ?? '';
    let limit = limits[key] ?? SUBPAGES_SHOWN;
    // the open page and the folders on its way always show
    const needed = all.findIndex(
      (page) => page.id === activeId || (expandedSet.has(page.id) && ancestorIds.has(page.id)),
    );
    if (needed >= limit) limit = needed + 1;
    const children = all.length > limit ? all.slice(0, limit) : all;
    const rest = all.length - children.length;
    const rows = children.map((page) => {
      const hasChildren = childrenOf(state.pages, page.id).some(
        (child) => child.archivedAt === null && !hidden?.has(child.id),
      );
      const isOpen = expandedSet.has(page.id);
      return (
        <li key={page.id} role="none">
          <TreeRow
            page={page}
            depth={depth}
            hasChildren={hasChildren}
            isOpen={isOpen}
            active={page.id === activeId}
            tabbable={
              activeId ? page.id === activeId : depth === 0 && page === children[0] && parentId === null
            }
            renaming={ui.renaming === page.id}
            dropZone={drop?.id === page.id ? drop.zone : null}
            menuOpen={menu?.id === page.id}
            onToggle={toggle}
            onMenu={(anchor) => setMenu({ id: page.id, anchor })}
            onDragStart={() => setDragged({ id: page.id, tree })}
            onDragOverZone={(over) => {
              const zone = zoneOver(page, over);
              if (!zone) setDrop(null);
              else if (drop?.id !== page.id || drop.zone !== zone) setDrop({ id: page.id, zone });
              return zone !== null;
            }}
            onDragLeave={() => setDrop((current) => (current?.id === page.id ? null : current))}
            onDrop={(zone) => onDrop(page, zone)}
            onFilesOver={() => {
              if (!takesFiles(page.id)) return false;
              if (drop?.id !== page.id || drop.zone !== 'inside') setDrop({ id: page.id, zone: 'inside' });
              return true;
            }}
            onFilesDrop={(data) => {
              setDrop(null);
              dropFilesOn(page.id, data);
            }}
            {...(depth === 0 && onRemoveRoot
              ? { onRemove: () => onRemoveRoot(page.id), removeLabel: removeLabel ?? '' }
              : {})}
          />
          {hasChildren && isOpen && (
            <ul role="group" className="tree-group">
              {renderLevel(page.id, depth + 1)}
            </ul>
          )}
        </li>
      );
    });
    if (rest > 0)
      rows.push(
        <li key="more" role="none">
          <button
            type="button"
            className="tree-row tree-more"
            style={{ '--depth': depth } as React.CSSProperties}
            onClick={() => setLimits((current) => ({ ...current, [key]: limit + SUBPAGES_SHOWN * 4 }))}
          >
            {t('common.showMore', { count: Math.min(rest, SUBPAGES_SHOWN * 4) })}
          </button>
        </li>,
      );
    return rows;
  };

  return (
    <>
      <ul
        className="page-tree"
        role="tree"
        aria-label={label ?? t('sidebar.pagesHeading')}
        ref={treeRef}
        onKeyDown={onKeyDown}
        onDragEnd={() => {
          setDragged(null);
          setDrop(null);
        }}
      >
        {renderLevel(null, 0)}
      </ul>
      {menu && (
        <Menu
          anchor={menu.anchor}
          label={t('pageMenu.pageOptions')}
          entries={treePageEntries(menu.id, () => setUi({ renaming: menu.id }))}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
});

interface RowProps {
  page: PageMeta;
  depth: number;
  hasChildren: boolean;
  isOpen: boolean;
  active: boolean;
  tabbable: boolean;
  renaming: boolean;
  dropZone: DropZone | null;
  menuOpen: boolean;
  onToggle: (id: PageId) => void;
  onMenu: (anchor: MenuAnchor) => void;
  onDragStart: () => void;
  onDragOverZone: (zone: DropZone) => boolean;
  onDragLeave: () => void;
  onDrop: (zone: DropZone) => boolean;
  // files over the row, and let go on it. they go on the page itself
  onFilesOver: () => boolean;
  onFilesDrop: (data: DataTransfer) => void;
  // a page at the top of a section's tree can be taken out of the section, back to Pages
  onRemove?: () => void;
  removeLabel?: string;
}

const TreeRow = memo(function TreeRow(props: RowProps) {
  const { page, depth, hasChildren, isOpen, active, tabbable, renaming, dropZone, menuOpen } = props;

  const zoneFor = (event: React.DragEvent): DropZone => {
    const rect = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - rect.top) / rect.height;
    // no page can be in a base
    if (page.kind === 'base') return y < 0.5 ? 'before' : 'after';
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
  };

  return (
    <div
      role="treeitem"
      aria-label={displayTitle(page)}
      tabIndex={tabbable ? 0 : -1}
      aria-level={depth + 1}
      aria-selected={active}
      aria-expanded={hasChildren ? isOpen : undefined}
      data-page-id={page.id}
      className={`tree-row${active ? ' is-active' : ''}${menuOpen ? ' is-menu-open' : ''}${dropZone ? ` drop-${dropZone}` : ''}`}
      style={{ '--depth': depth } as React.CSSProperties}
      draggable={!renaming}
      onClick={() => {
        if (renaming) return;
        // a folder only opens and closes, it has nothing of its own to show
        if (page.kind === 'folder') return props.onToggle(page.id);
        openPage(page.id);
        setUi({ mobileSidebar: false });
      }}
      onDoubleClick={(event) => {
        event.preventDefault();
        setUi({ renaming: page.id });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onMenu(pointerPlace(event));
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData(PAGE_DRAG_TYPE, page.id);
        event.dataTransfer.setData('text/plain', displayTitle(page));
        event.dataTransfer.effectAllowed = 'move';
        props.onDragStart();
      }}
      onDragOver={(event) => {
        const page = event.dataTransfer.types.includes(PAGE_DRAG_TYPE);
        if (!page && !carriesFiles(event.dataTransfer)) return;
        if (page ? props.onDragOverZone(zoneFor(event)) : props.onFilesOver()) {
          event.preventDefault();
          event.dataTransfer.dropEffect = page ? 'move' : 'copy';
        }
      }}
      onDragLeave={props.onDragLeave}
      onDrop={(event) => {
        if (props.onDrop(zoneFor(event))) event.preventDefault();
        else if (carriesFiles(event.dataTransfer)) {
          event.preventDefault();
          props.onFilesDrop(event.dataTransfer);
        }
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        className={`tree-toggle${hasChildren ? '' : ' is-empty'}`}
        aria-label={isOpen ? t('common.collapse') : t('common.expand')}
        onClick={(event) => {
          event.stopPropagation();
          if (hasChildren) props.onToggle(page.id);
        }}
      >
        <ChevronRight size={14} strokeWidth={2} className={isOpen ? 'is-open' : ''} />
      </button>
      <span className="tree-icon">
        <PageIcon page={page} open={isOpen} />
      </span>
      {renaming ? <RenameInput page={page} /> : <span className="tree-title">{displayTitle(page)}</span>}
      {!renaming && (
        <span className="tree-actions">
          <button
            type="button"
            tabIndex={-1}
            className="icon-button tiny"
            aria-label={t('sidebar.pageOptions', { title: displayTitle(page) })}
            title={t('sidebar.pageOptions', { title: displayTitle(page) })}
            onClick={(event) => {
              event.stopPropagation();
              props.onMenu(event.currentTarget);
            }}
          >
            <MoreHorizontal size={14} />
          </button>
          {page.kind !== 'base' && (
            <button
              type="button"
              tabIndex={-1}
              className="icon-button tiny"
              aria-label={t('sidebar.addSubpageTo', { title: displayTitle(page) })}
              title={t('sidebar.addSubpageTo', { title: displayTitle(page) })}
              onClick={(event) => {
                event.stopPropagation();
                createPage({ parentId: page.id });
              }}
            >
              <Plus size={14} />
            </button>
          )}
          {props.onRemove && (
            <button
              type="button"
              tabIndex={-1}
              className="icon-button tiny"
              aria-label={props.removeLabel}
              title={props.removeLabel}
              onClick={(event) => {
                event.stopPropagation();
                props.onRemove?.();
              }}
            >
              <X size={14} />
            </button>
          )}
        </span>
      )}
    </div>
  );
});

function RenameInput({ page }: { page: PageMeta }) {
  return (
    <NameInput
      label={t('page.titleAria')}
      value={page.title}
      onDone={(title) => {
        if (title !== null && title !== page.title)
          run({ type: 'page.rename', id: page.id, title, now: Date.now() });
        setUi({ renaming: null });
        document.querySelector<HTMLElement>(`[role="treeitem"][data-page-id="${page.id}"]`)?.focus();
      }}
    />
  );
}

// a name being changed where it shows, enter or leaving it keeps the new one and escape the old one
function NameInput({
  label,
  value: before,
  onDone,
}: {
  label: string;
  value: string;
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(before);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? value : null);
  };
  return (
    <input
      className="tree-rename"
      aria-label={label}
      value={value}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}
