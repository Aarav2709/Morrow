import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/source-serif-4/index.css';
import '@fontsource-variable/source-serif-4/wght-italic.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './app/styles/tokens.css';
import './app/styles/app.css';
import './app/styles/editor.css';
import './app/styles/features.css';
import './app/styles/color.css';
import './app/styles/palettes.css';
import './app/styles/blocks.css';
import './app/styles/bases.css';
import 'katex/dist/katex.min.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { sampleCommands } from './core/sample';
import { emptyOldTrash } from './app/operations';
import { startRecurring } from './app/recurring';
import { startReminders } from './app/reminders';
import { startNotifications } from './app/notifications';
import { startDateReminders } from './app/propertyReminders';
import { startFormulaAlerts } from './app/formulaAlerts';
import { startCalendarReminders } from './app/calendarReminders';
import { WorkspaceSession } from './storage/session';
import { VaultRepository } from './storage/vaultRepository';
import { App, FileWindow } from './app/App';
import { Logo } from './app/components/primitives';
import { VaultChooser } from './app/components/VaultChooser';
import { QuickCaptureWindow } from './app/components/QuickCaptureWindow';
import { commitEditors } from './app/editor/commits';
import { COPY_LEGACY_KEY, copyLegacyInto, legacyPageCount } from './app/legacy';
import { desktop } from './app/platform/desktop';
import { newId } from './app/platform/files';
import { openedPage, setSingleFile, takeOpened } from './app/platform/openedFile';
import { routeHash } from './app/router';
import { desktopVaultBridge } from './app/platform/vault';
import { resolvedPalette, resolvedTheme, getPreferences, openPreferences } from './app/platform/preferences';
import { toast } from './app/ui';
import { setSession } from './app/workspace';
import { startPlugins } from './app/plugins';

type BootState =
  | { kind: 'loading' }
  | { kind: 'desktopOnly' }
  | { kind: 'error'; message: string }
  | { kind: 'choose'; legacy: number }
  | { kind: 'file'; id: string }
  | { kind: 'ready' };

// the theme is applied before react renders so there is no flash
document.documentElement.dataset.theme = resolvedTheme(getPreferences().theme);
document.documentElement.dataset.palette = resolvedPalette(getPreferences());
document.documentElement.dataset.accent = getPreferences().accent;
document.documentElement.dataset.colorful = getPreferences().colorful ? 'true' : 'false';
document.documentElement.dataset.tags = getPreferences().tagStyle;
// the desktop window has no title bar, styles use this to make room for the native buttons
if (desktop) document.documentElement.dataset.desktop = desktop.platform;
// the window never scrolls, only the panes inside it. scrolling a heading or a find match into view
// would otherwise also scroll the window and push the tab bar off the top
window.addEventListener('scroll', () => {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
});

async function openWorkspace(): Promise<BootState> {
  // morrow is a desktop app, pages are files in a folder the person chooses
  if (!desktop?.vault) return { kind: 'desktopOnly' };
  const given = await takeOpened();
  if (given) await desktop.vault.select(given.vault);
  const vault = await desktop.vault.open();
  if (!vault.ok || !vault.root) return { kind: 'choose', legacy: await legacyPageCount().catch(() => 0) };
  setSingleFile(vault.file ?? null);
  // each vault has settings and tabs of its own on this computer. a file opened by itself looks the way the
  // vault open last does
  if (!vault.file) {
    const known = await desktop.vault.state().catch(() => null);
    openPreferences(vault.root, known?.recent.map((item) => item.path) ?? []);
  }
  const repository = new VaultRepository(desktopVaultBridge(desktop.vault, vault.root), newId);
  const opened = await WorkspaceSession.open(repository);
  if (!opened.ok) return { kind: 'error', message: opened.error };
  const session = opened.value;
  session.beforeExternal = commitEditors;
  if (vault.file) {
    await session.markInitialized();
    setSession(session);
    const id = Object.keys(session.getState().pages)[0];
    if (!id) return { kind: 'error', message: `${vault.file} could not be read.` };
    return { kind: 'file', id };
  }
  const copyLegacy = sessionStorage.getItem(COPY_LEGACY_KEY) === '1';
  sessionStorage.removeItem(COPY_LEGACY_KEY);
  if (copyLegacy) {
    const copied = await copyLegacyInto(session);
    if (copied.ok && copied.value > 0)
      toast(
        `Copied ${copied.value} page${copied.value === 1 ? '' : 's'} from the earlier version into this folder. The original copy was left as it was.`,
        { durationMs: 12_000 },
      );
    else if (!copied.ok)
      toast(`Your earlier pages could not be copied: ${copied.error}`, { tone: 'error', durationMs: 12_000 });
  } else if (session.firstRun && !sessionStorage.getItem('morrow.syncAfterOpen')) {
    // a folder about to be filled from another computer never gets the welcome guide
    const seeded = session.executeAll(sampleCommands(newId, Date.now()));
    if (seeded.ok) await session.flush();
  }
  await session.markInitialized();
  setSession(session);
  const page = openedPage(session.getState(), (id) => session.pathOf(id));
  if (page) history.replaceState(null, '', routeHash({ name: 'page', id: page, find: null }));
  startRecurring();
  emptyOldTrash();
  startNotifications();
  startReminders();
  startDateReminders();
  startFormulaAlerts();
  startCalendarReminders();
  void startPlugins();
  setInterval(() => emptyOldTrash(), 6 * 60 * 60 * 1000);
  if (session.problems.length > 0) {
    console.warn('Morrow could not read some stored records:', session.problems);
    toast(
      `${session.problems.length} item${session.problems.length === 1 ? '' : 's'} could not be read and ${session.problems.length === 1 ? 'was' : 'were'} left untouched.`,
      {
        tone: 'error',
        durationMs: 12_000,
      },
    );
  }
  return { kind: 'ready' };
}

const fail = (error: unknown): BootState => ({ kind: 'error', message: String(error) });

// booting runs once even when strict mode mounts twice
let booting: Promise<BootState> | null = null;
function bootOnce(): Promise<BootState> {
  booting ??= openWorkspace().catch(fail);
  return booting;
}

function Boot() {
  const [state, setState] = useState<BootState>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void bootOnce().then((next) => !cancelled && setState(next));
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === 'ready') return <App />;
  if (state.kind === 'file') return <FileWindow id={state.id} />;
  if (state.kind === 'choose') return <VaultChooser legacy={state.legacy} />;
  return (
    <div className="boot">
      <Logo size={36} />
      {state.kind === 'loading' && <p className="boot-text">Opening your workspace</p>}
      {state.kind === 'desktopOnly' && (
        <>
          <h1>Morrow is a desktop app</h1>
          <p className="boot-text">Download it for Windows, macOS or Linux to open your notes.</p>
        </>
      )}
      {state.kind === 'error' && (
        <>
          <h1>Morrow could not open your workspace</h1>
          <p className="boot-text">{state.message}</p>
          <p className="boot-text muted">Nothing in the folder has been changed.</p>
          <div className="button-row">
            <button type="button" className="button primary" onClick={() => window.location.reload()}>
              Try again
            </button>
            <button type="button" className="button" onClick={() => setState({ kind: 'choose', legacy: 0 })}>
              Open another folder
            </button>
          </div>
        </>
      )}
    </div>
  );
}

declare global {
  interface Window {
    __MORROW_CAPTURE__?: boolean;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{window.__MORROW_CAPTURE__ ? <QuickCaptureWindow /> : <Boot />}</StrictMode>,
);
