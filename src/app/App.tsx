import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from './i18n';
import { currentContext, runAction } from './actions';
import { startBackground } from './background';
import { matchesShortcut } from './keys';
import { actionFor, takesKeys } from './shortcuts';
import { CommandPalette } from './components/CommandPalette';
import { Dialogs } from './components/Dialogs';
import { ReviewView } from './components/ReviewView';
import { TagsView, TagView } from './components/TagsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageView } from './components/PageView';
import { Toasts } from './components/primitives';
import { TabBar } from './components/TabBar';
import { ContextMenu } from './components/ContextMenu';
import { SearchView } from './components/SearchView';
import { Sidebar } from './components/Sidebar';
import { HomeView } from './components/Home';
import { Peek } from './components/Peek';
import { ArchiveView, TasksView, TrashView } from './components/Views';
import { NotificationsView } from './components/NotificationsView';
import { flushNotifications } from './notifications';
import { TemplatesView } from './components/TemplatesView';
import { JournalView } from './components/JournalView';
import { FilesView } from './components/FilesView';
import { commitEditors, ownsUndo, undoRedo } from './editor/commits';
import { captureFilesToToday, captureToToday, ensureToday, writeAutoBackup } from './operations';
import { dateKey, findDailyNote } from '../core/daily';
import { displayTitle } from '../core/model';
import { activePages } from '../core/tree';
import { startAutoSync, syncWith } from './sync';
import { startUpdateChecks } from './updates';
import { desktop, isMac, watchTitleBar } from './platform/desktop';
import {
  applySpellcheck,
  getPreferences,
  resolvedPalette,
  resolvedTheme,
  setPreferences,
  usePreferences,
} from './platform/preferences';
import type { Palette, Preferences } from './platform/preferences';
import { openedPage, takeOpened } from './platform/openedFile';
import { navigate, openPage, parseRoute, routeHash, useRoute } from './router';
import type { Route } from './router';
import { getUi, openDialog, setUi, toast, useUi } from './ui';
import { loadCustomCss } from './customCss';
import { loadTagColors } from './tagColors';
import {
  activateTabAt,
  claimNavigation,
  goBack,
  PaneContext,
  setActivePane,
  startTabs,
  usePeek,
  useTabs,
} from './tabs';
import type { PaneId } from './tabs';
import { flushPlaces } from './readingPlace';
import { switchVault } from './vaults';
import { getSession, getState, movePropertyHistory, useWorkspace } from './workspace';

const AUTO_BACKUP_MS = 10 * 60 * 1000;

// the assistant is only loaded for people who turned it on
const AssistantPanel = lazy(() =>
  import('./assistant/AssistantPanel').then((module) => ({ default: module.AssistantPanel })),
);

const AgentClientView = lazy(() =>
  import('./assistant/AgentClientView').then((module) => ({ default: module.AgentClientView })),
);

const FloatingAgentChat = lazy(() =>
  import('./assistant/FloatingAgentChat').then((module) => ({ default: module.FloatingAgentChat })),
);

// the graph pulls in a physics library, it is only loaded when opened
const GraphView = lazy(() =>
  import('./components/GraphView').then((module) => ({ default: module.GraphView })),
);

function useTheme(theme: 'system' | 'light' | 'dark', palette: Palette, darkPalette: Palette) {
  useEffect(() => {
    const apply = () => {
      const resolved = resolvedTheme(theme);
      const root = document.documentElement;
      root.dataset.theme = resolved;
      root.dataset.palette = resolvedPalette({ theme, palette, darkPalette });
      root.style.colorScheme = resolved;
      // the window behind the page, and on a phone the strips around it, take the page's colour
      const page = getComputedStyle(root).getPropertyValue('--bg').trim();
      desktop?.setTheme(resolved, /^#[0-9a-f]{6}$/i.test(page) ? page : undefined);
    };
    watchTitleBar();
    apply();
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme, palette, darkPalette]);
}

function useGlobalShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || takesKeys(event)) return;
      const ui = getUi();
      const action = actionFor(event);
      // full screen is the window's own, so it goes in and out over a dialog too
      if (ui.dialog && action?.id !== 'view.fullscreen') return;
      if (event.key === 'Escape' && ui.focusMode && !ui.palette) {
        setUi({ focusMode: false });
        return;
      }
      if (!ownsUndo(event.target)) {
        const redo = matchesShortcut(event, 'Mod+Shift+Z') || matchesShortcut(event, 'Mod+Y');
        if (redo || matchesShortcut(event, 'Mod+Z')) {
          event.preventDefault();
          undoRedo(redo ? 'redo' : 'undo');
          return;
        }
      }
      // ctrl or cmd and a number picks a tab, nine is always the last one
      const digit = /^Digit([1-9])$/.exec(event.code);
      if (digit && (isMac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        activateTabAt(Number(digit[1]));
        return;
      }
      if (!action) return;
      event.preventDefault();
      if (ui.palette && action.id !== 'search') setUi({ palette: false });
      runAction(action.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

// keys of your own are heard before anything on the page, so they work while writing too, whatever else the
// page would do with them
function useOwnShortcuts(only?: Set<string>) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const action = actionFor(event, true);
      if (!action || (only && !only.has(action.id))) return;
      const ui = getUi();
      if (ui.dialog && action.id !== 'view.fullscreen') return;
      if (action.enabled && !action.enabled(currentContext())) return;
      event.preventDefault();
      event.stopPropagation();
      if (ui.palette && action.id !== 'search') setUi({ palette: false });
      runAction(action.id);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [only]);
}

// the mouse pointer hides while typing and comes back when the mouse moves, the way the electron app did
// and the system does in its own text fields. the web view on windows leaves it standing over the words, a
// mac hides it by itself. leaving the window shows it again, switching to another desktop of a mac with it
// hidden left it gone there too
function useHidePointerWhileTyping() {
  useEffect(() => {
    if (isMac) return;
    const root = document.documentElement;
    let hidden = false;
    const onKey = (event: KeyboardEvent) => {
      if (hidden || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.length !== 1 && !['Enter', 'Backspace', 'Delete', 'Tab'].includes(event.key)) return;
      const target = event.target as HTMLElement | null;
      if (!target?.isContentEditable && !(target instanceof HTMLTextAreaElement)) return;
      hidden = true;
      root.dataset.typing = '';
    };
    const onMove = (event: PointerEvent) => {
      // a move of no distance comes with some keys and scrolling, only a real move shows it again
      if (!hidden || (event.type === 'pointermove' && event.movementX === 0 && event.movementY === 0)) return;
      hidden = false;
      delete root.dataset.typing;
    };
    const show = () => {
      hidden = false;
      delete root.dataset.typing;
    };
    const onHidden = () => document.visibilityState === 'hidden' && show();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerdown', onMove, true);
    window.addEventListener('blur', show);
    document.addEventListener('mouseleave', show);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      show();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', onMove, true);
      window.removeEventListener('blur', show);
      document.removeEventListener('mouseleave', show);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, []);
}

// links and words shared from another app on a phone go into today's note, when morrow opens from the share
// sheet or comes back to the front. on a computer the quick capture box sends its notes here the same way
function useSharedText() {
  useEffect(
    () =>
      desktop?.onCaptureText?.((text) => {
        if (captureToToday(text)) toast(t('toasts.addedToToday'), { durationMs: 3000 });
      }),
    [],
  );
  useEffect(() => {
    if (!desktop?.takeShared) return;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      void desktop?.takeShared?.().then(async ({ text, files }) => {
        const words = text ? captureToToday(text) : false;
        const kept = files.length ? await captureFilesToToday(files) : 0;
        if (words || kept) toast(t('toasts.sharedSaved'), { durationMs: 3000 });
      });
    };
    take();
    document.addEventListener('visibilitychange', take);
    window.addEventListener('focus', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      window.removeEventListener('focus', take);
    };
  }, []);
}

// copying text says so at the bottom of the window, the way copying a picture does. a copy that put
// nothing on the clipboard says nothing
function useCopyToast() {
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      const field = document.activeElement;
      const copied = event.defaultPrevented
        ? Boolean(data && data.types.length > 0)
        : field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
          ? field.selectionStart !== field.selectionEnd
          : Boolean(document.getSelection()?.toString());
      if (!copied) return;
      // one toast however fast it is pressed again
      const message = t('toasts.textCopied');
      if (getUi().toasts.some((entry) => entry.message === message)) return;
      toast(message, { durationMs: 2000 });
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, []);
}

// pending edits are written before the window goes away
function useLifecycle() {
  useEffect(() => {
    const session = getSession();
    const flush = () => {
      commitEditors();
      void session.flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      commitEditors();
      if (desktop || !session.queue.hasPending()) return;
      void session.flush();
      event.preventDefault();
    };
    const onVisibility = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);

    const unsubscribe = desktop?.onCommand(async (id) => {
      if (id === 'app.prepareToClose') {
        commitEditors();
        flushPlaces();
        await session.flush();
        await flushNotifications();
        await writeAutoBackup();
        return;
      }
      // the window was closed with morrow kept running, which may be the last it is seen before the computer is off
      if (id === 'app.putAway') return flush();
      if (id.startsWith('page:')) {
        if (getState().pages[id.slice(5)]) openPage(id.slice(5));
        return;
      }
      if ((id === 'go.back' || id === 'go.forward') && !claimNavigation()) return;
      if (id === 'edit.undo' || id === 'edit.redo') {
        undoRedo(id === 'edit.undo' ? 'undo' : 'redo');
        return;
      }
      runAction(id);
    });

    void loadCustomCss();
    const stopSync = startAutoSync();
    const stopUpdates = startUpdateChecks();
    // a vault just copied from another computer fills up straight away
    const copyFrom = sessionStorage.getItem('morrow.syncAfterOpen');
    if (copyFrom) {
      sessionStorage.removeItem('morrow.syncAfterOpen');
      void syncWith(copyFrom).then((result) =>
        toast(
          result.ok
            ? result.received === 1
              ? t('toasts.syncCopiedFilesSingle')
              : t('toasts.syncCopiedFilesPlural', { count: result.received })
            : t('toasts.syncCopyFailed', { error: result.error ?? '' }),
          {
            tone: result.ok ? 'info' : 'error',
            durationMs: 10_000,
          },
        ),
      );
    }
    const first = desktop ? setTimeout(() => void writeAutoBackup(), 30_000) : null;
    const timer = desktop ? setInterval(() => void writeAutoBackup(), AUTO_BACKUP_MS) : null;
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe?.();
      stopSync();
      stopUpdates();
      if (first) clearTimeout(first);
      if (timer) clearInterval(timer);
    };
  }, []);
}

function viewFor(route: Route) {
  switch (route.name) {
    case 'page':
      return <PageView key={route.id} id={route.id} find={route.find} anchor={route.anchor ?? null} />;
    case 'tasks':
      return (
        <TasksView
          key={route.day ? `${route.day}|${route.event ?? ''}` : ''}
          focus={route.day ? { day: route.day, event: route.event ?? null } : null}
        />
      );
    case 'notifications':
      return <NotificationsView />;
    case 'templates':
      return <TemplatesView />;
    case 'journal':
      return <JournalView />;
    case 'trash':
      return <TrashView />;
    case 'archive':
      return <ArchiveView />;
    case 'files':
      return <FilesView />;
    case 'tags':
      return <TagsView />;
    case 'tag':
      return <TagView tag={route.tag} />;
    case 'review':
      return <ReviewView key={route.deck ?? ''} deck={route.deck ?? null} />;
    case 'graph':
      return <GraphView key={route.focus ?? 'all'} focus={route.focus} />;
    case 'search':
      return <SearchView query={route.query} />;
    case 'agent':
      return (
        <AgentClientView
          sessionId={route.sessionId ?? undefined}
          origin="tab"
          onOpenSessionManager={() => openDialog({ kind: 'sessionManager' })}
          onOpenSettings={() => openDialog({ kind: 'settings', section: 'assistant' })}
        />
      );
    default:
      return <HomeView />;
  }
}

// how much room a side has, so its bars and page fit it whether it fills the window or half of it
type PaneSize = 'narrow' | 'medium' | 'wide';
function usePaneSize(ref: React.RefObject<HTMLElement | null>): PaneSize {
  const [size, setSize] = useState<PaneSize>('wide');
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = (width: number) => setSize(width < 620 ? 'narrow' : width < 900 ? 'medium' : 'wide');
    measure(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => entry && measure(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

// one side of the window's content, a split tab shows two of these. the window over the page is one as well
function Pane({
  pane,
  route,
  active,
  style,
}: {
  pane: PaneId;
  route: Route;
  active: boolean;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLElement>(null);
  const size = usePaneSize(ref);
  return (
    <PaneContext.Provider value={pane}>
      <section
        ref={ref}
        className={`pane${active ? ' is-active' : ''}`}
        data-pane={pane}
        data-size={size}
        style={style}
        aria-label={pane === 'side' ? t('tabs.secondPage') : undefined}
        onPointerDownCapture={() => pane !== 'peek' && setActivePane(pane)}
        onFocusCapture={() => pane !== 'peek' && setActivePane(pane)}
      >
        <ErrorBoundary resetKey={routeHash(route)}>
          <Suspense fallback={<div className="view" aria-busy="true" />}>{viewFor(route)}</Suspense>
        </ErrorBoundary>
      </section>
    </PaneContext.Provider>
  );
}

// dragging the line between the two sides of a split, the share is remembered
function SplitResizer() {
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const panes = handle.parentElement!.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent) => {
      const share = (moved.clientX - panes.left) / panes.width;
      setPreferences({ splitShare: Math.min(0.8, Math.max(0.2, share)) });
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };
  return (
    <div
      className="split-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('tabs.resizeSplit')}
      onPointerDown={onPointerDown}
      onDoubleClick={() => setPreferences({ splitShare: 0.5 })}
    />
  );
}

// the first view after opening, once per window
// the peeking sidebar goes once the pointer moves well clear of it, but not while one of its menus is open.
// it waits a moment first, so a pointer that slips past its edge or over the window's title bar on the way
// to search doesn't send it away
const PEEK_GRACE_MS = 400;
function useSidebarPeek(peeking: boolean) {
  useEffect(() => {
    if (!peeking) return;
    let timer = 0;
    let lastX = 0;
    const clear = () => {
      window.clearTimeout(timer);
      timer = 0;
    };
    const later = () => {
      if (!timer) timer = window.setTimeout(() => setUi({ sidebarPeek: false }), PEEK_GRACE_MS);
    };
    const away = (x: number) => {
      const sidebar = document.querySelector('.sidebar');
      return !!sidebar && x > sidebar.getBoundingClientRect().right + 24;
    };
    const onMove = (event: PointerEvent) => {
      lastX = event.clientX;
      if (document.querySelector('.floating-layer') || !away(event.clientX)) clear();
      else later();
    };
    // the title bar is a drag area the page gets no pointer events over, so leaving the page above the
    // sidebar is still being over it
    const onLeave = () => {
      if (!document.querySelector('.floating-layer') && away(lastX)) later();
    };
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      clear();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [peeking]);
}

// ctrl plus and minus show the size the window is zoomed to for a moment
function ZoomLevel() {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    let timer = 0;
    const stop = desktop?.onZoom?.((next) => {
      setPercent(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPercent(null), 1200);
    });
    return () => {
      stop?.();
      window.clearTimeout(timer);
    };
  }, []);
  if (percent === null) return null;
  return (
    <div className="zoom-level" role="status">
      {percent}%
    </div>
  );
}

// true for a moment after the sidebar is shown or hidden, while it slides. it is true in the same render that
// shows or hides it, so the sidebar has its transition when it moves, set a render later it snapped
function useSidebarSlide(open: boolean): boolean {
  const [slide, setSlide] = useState({ open, sliding: false });
  if (slide.open !== open) setSlide({ open, sliding: true });
  useEffect(() => {
    if (!slide.sliding) return;
    const timer = setTimeout(() => setSlide((current) => ({ ...current, sliding: false })), 240);
    return () => clearTimeout(timer);
  }, [slide]);
  return slide.sliding || slide.open !== open;
}

let started = false;
function useStartPage() {
  useEffect(() => {
    if (started) return;
    started = true;
    // a window opened at a particular place, or a brand new vault showing its guide, stays as it is
    if ((window.location.hash && window.location.hash !== '#/') || getSession().firstRun) return;
    const { startPage: start, startPageId, hiddenModules, autoDaily } = getPreferences();
    if (start === 'last') goBack('main');
    else if (start === 'page') {
      // home when it is gone
      if (startPageId && activePages(getState().pages).some((page) => page.id === startPageId))
        navigate({ name: 'page', id: startPageId, find: null }, { replace: true, pane: 'main' });
    } else if (start === 'today' && !hiddenModules.includes('daily')) {
      // with notes made by hand only, a day without one opens on home rather than making an empty note
      const id = autoDaily ? ensureToday() : (findDailyNote(getState(), dateKey(new Date()))?.id ?? null);
      if (id) navigate({ name: 'page', id, find: null }, { replace: true, pane: 'main' });
    }
  }, []);
}

// a markdown file opened from the system's file manager comes up in the vault it is in
function useOpenedFiles() {
  useEffect(
    () =>
      desktop?.vault?.onOpened?.(() => {
        void takeOpened().then(async (opened) => {
          if (!opened) return;
          const session = getSession();
          if (opened.vault !== session.location) {
            await switchVault(opened.vault);
            return;
          }
          const id = openedPage(getState(), (page) => session.pathOf(page));
          if (id) openPage(id);
        });
      }),
    [],
  );
}

function useLook(prefs: Preferences) {
  useTheme(prefs.theme, prefs.palette, prefs.darkPalette);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = prefs.accent;
    root.dataset.colorful = prefs.colorful ? 'true' : 'false';
    root.dataset.tags = prefs.tagStyle;
    root.style.setProperty('--text-scale', String(prefs.textScale));
    // a custom accent sets the colour, the softer shades are mixed from it in color.css
    if (prefs.accent === 'custom') root.style.setProperty('--custom-accent', prefs.accentColor);
    else root.style.removeProperty('--custom-accent');
  }, [prefs.accent, prefs.colorful, prefs.tagStyle, prefs.textScale, prefs.accentColor]);
  useEffect(() => applySpellcheck(prefs.spellcheck), [prefs.spellcheck]);
  useCopyToast();
  useHidePointerWhileTyping();
}

// what still works around a file opened by itself, everything else belongs to a vault
const FILE_ACTIONS = new Set(['page.find', 'view.reading', 'view.focus', 'view.fullscreen']);

// the window of one markdown file that is in no vault: the page and nothing around it
export function FileWindow({ id }: { id: string }) {
  const prefs = usePreferences();
  useLook(prefs);
  useOwnShortcuts(FILE_ACTIONS);
  const page = useWorkspace().pages[id];
  const title = page ? displayTitle(page) : '';
  useEffect(() => {
    const session = getSession();
    const flush = () => {
      commitEditors();
      return session.flush();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const redo = matchesShortcut(event, 'Mod+Shift+Z') || matchesShortcut(event, 'Mod+Y');
      if (redo || matchesShortcut(event, 'Mod+Z')) {
        if (ownsUndo(event.target)) return;
        event.preventDefault();
        undoRedo(redo ? 'redo' : 'undo');
        return;
      }
      const action = actionFor(event);
      if (!action || !FILE_ACTIONS.has(action.id)) return;
      event.preventDefault();
      runAction(action.id);
    };
    const onVisibility = () => document.visibilityState === 'hidden' && void flush();
    // a link to a page the file names goes nowhere, there is no vault to look in
    const here = routeHash({ name: 'page', id, find: null });
    const stay = () => {
      if (window.location.hash !== here) history.replaceState(null, '', here);
    };
    stay();
    window.addEventListener('hashchange', stay);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibility);
    const stop = desktop?.onCommand(async (command) => {
      if (command === 'app.prepareToClose') await flush();
      else if (command === 'edit.undo' || command === 'edit.redo')
        undoRedo(command === 'edit.undo' ? 'undo' : 'redo');
    });
    return () => {
      window.removeEventListener('hashchange', stay);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibility);
      stop?.();
    };
  }, [id]);
  return (
    <div className="app sidebar-collapsed single-file">
      <main className="main">
        <div className="tab-bar">
          <span className="single-file-name" title={getSession().pathOf(id) ?? title}>
            {title}
          </span>
        </div>
        <div className="panes">
          <Pane pane="main" route={{ name: 'page', id, find: null }} active />
        </div>
      </main>
      <Dialogs />
      <Toasts />
      <ZoomLevel />
    </div>
  );
}

export function App() {
  const route = useRoute();
  const ui = useUi();
  const prefs = usePreferences();
  const tabs = useTabs();
  useLook(prefs);
  useGlobalShortcuts();
  useOwnShortcuts();
  useEffect(() => startBackground(), []);
  useOpenedFiles();
  useEffect(() => startTabs(), []);
  useStartPage();
  useLifecycle();
  useSharedText();
  // the first time morrow opens on this computer it says hello and asks how it should look
  useEffect(() => {
    if (!getPreferences().onboarded) openDialog({ kind: 'welcome' });
  }, []);
  // tags keep the colours picked for them from the first page drawn
  useEffect(() => void loadTagColors(), []);

  useEffect(() => {
    setUi({ mobileSidebar: false, sidebarPeek: false });
    movePropertyHistory(route.name === 'page' ? route.id : route.name);
  }, [route]);
  useSidebarPeek(!prefs.sidebarOpen && prefs.sidebarPeek && ui.sidebarPeek);
  const sliding = useSidebarSlide(prefs.sidebarOpen);

  const side = tabs.tabs.find((tab) => tab.id === tabs.active)?.side ?? null;
  const sideRoute = useMemo(() => (side ? parseRoute(side.hash) : null), [side]);
  const peek = usePeek();
  const peekRoute = useMemo(() => (peek ? parseRoute(peek) : null), [peek]);
  const peekPage = peekRoute?.name === 'page' ? getState().pages[peekRoute.id] : undefined;

  return (
    <div
      className={`app${prefs.sidebarOpen ? '' : ' sidebar-collapsed'}${sliding ? ' sidebar-sliding' : ''}${!prefs.sidebarOpen && prefs.sidebarPeek && ui.sidebarPeek ? ' sidebar-peeking' : ''}${prefs.assistant && prefs.assistantOpen ? ' has-assistant' : ''}${ui.mobileSidebar ? ' mobile-sidebar-open' : ''}${ui.focusMode ? ' focus-mode' : ''}`}
    >
      <Sidebar />
      {!prefs.sidebarOpen && prefs.sidebarPeek && (
        <div
          className="sidebar-edge"
          aria-hidden="true"
          onPointerEnter={() => setUi({ sidebarPeek: true })}
        />
      )}
      <div className="scrim" aria-hidden="true" onClick={() => setUi({ mobileSidebar: false })} />
      <main className="main">
        <TabBar />
        <div className={`panes${sideRoute ? ' is-split' : ''}`}>
          <Pane
            pane="main"
            route={route}
            active={!sideRoute || tabs.pane === 'main'}
            style={sideRoute ? { flexGrow: prefs.splitShare } : undefined}
          />
          {sideRoute && (
            <>
              <SplitResizer />
              <Pane
                pane="side"
                route={sideRoute}
                active={tabs.pane === 'side'}
                style={{ flexGrow: 1 - prefs.splitShare }}
              />
            </>
          )}
        </div>
      </main>
      {peekRoute && (
        <Peek label={peekPage ? displayTitle(peekPage) : ''}>
          <Pane pane="peek" route={peekRoute} active />
        </Peek>
      )}
      {prefs.assistant && prefs.assistantOpen && (desktop?.assistant || desktop?.acp) && (
        <Suspense fallback={null}>
          <AssistantPanel />
        </Suspense>
      )}
      {prefs.assistant && prefs.acpFloatingEnabled && desktop?.acp && (
        <Suspense fallback={null}>
          <FloatingAgentChat />
        </Suspense>
      )}
      {ui.palette && <CommandPalette key={ui.paletteForSide ? 'side' : 'main'} />}
      <ContextMenu />
      <Dialogs />
      <Toasts />
      <ZoomLevel />
    </div>
  );
}
