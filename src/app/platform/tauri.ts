// the desktop bridge on top of tauri. the interface talks to window.morrow the way it always has, this turns
// each call into a command for morrow's native side
import { invoke } from '@tauri-apps/api/core';
import { pressLineKey } from './lineKeys';
import type { LineKey } from './lineKeys';
import { listen } from '@tauri-apps/api/event';
import { Image } from '@tauri-apps/api/image';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { BackgroundSettings, DesktopBridge, DesktopImportsApi, PageHead } from './desktop';

interface NativeInfo {
  version: string;
  dataPath: string;
  platform: string;
  capturesWindow: boolean;
  intelOnAppleSilicon?: boolean;
}

declare global {
  interface Window {
    __MORROW_INFO__?: NativeInfo;
    __TAURI_INTERNALS__?: unknown;
  }
}

type Listener = (id: string) => void | Promise<void>;

// a listener that can be removed straight away, though tauri hands back its remover a moment later
function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  let stopped = false;
  let remove: (() => void) | null = null;
  void listen<T>(event, (message) => {
    if (!stopped) handler(message.payload);
  }).then((unlisten) => {
    if (stopped) unlisten();
    else remove = unlisten;
  });
  return () => {
    stopped = true;
    remove?.();
  };
}

// small values travel as json, file contents as raw bytes with their path in a header
const pathHeader = (path: string) => ({ headers: { path: encodeURIComponent(path) } });

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  pdf: 'application/pdf',
};
const mimeOfName = (name: string) =>
  MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

async function bytesOrNull(command: string, args: Record<string, unknown>): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await invoke<ArrayBuffer>(command, args));
  } catch {
    return null;
  }
}

// files sent one after another, each after its length, which is the largest number there is for one that
// could not be read
function splitFiles(bytes: Uint8Array): Array<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: Array<Uint8Array | null> = [];
  for (let at = 0; at + 4 <= bytes.length;) {
    const length = view.getUint32(at, true);
    at += 4;
    files.push(length === 0xffffffff ? null : bytes.subarray(at, at + length));
    if (length !== 0xffffffff) at += length;
  }
  return files;
}

function importsApi(): DesktopImportsApi {
  const watching = new Map<number, (bytes: number) => void>();
  let subscribed = false;
  return {
    pick: (title, label) => invoke('import_pick', { title, label }),
    read: (path) => bytesOrNull('import_read', { path }),
    openArchives: (paths) => invoke('archive_open', { paths }),
    readEntries: async (indexes) =>
      splitFiles(new Uint8Array(await invoke<ArrayBuffer>('archive_read', { indexes }))),
    async saveEntry(index, path, progress) {
      if (!subscribed) {
        subscribed = true;
        subscribe<[number, number]>('archive:progress', ([at, bytes]) => watching.get(at)?.(bytes));
      }
      if (progress) watching.set(index, progress);
      try {
        return await invoke<boolean>('archive_save', { index, path });
      } finally {
        watching.delete(index);
      }
    },
    closeArchives: (keep) => invoke('archive_close', { keep }),
  };
}

// the unread count drawn as a small circle in the accent colour, which windows lays over morrow's taskbar
// button as it has no badge of its own. raw pixels, so tauri needs nothing to read a picture format
async function badgeImage(count: number): Promise<Image | null> {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  context.fillStyle = accent || '#c0582f';
  context.beginPath();
  context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  context.fill();
  const label = count > 9 ? '9+' : String(count);
  context.fillStyle = '#ffffff';
  context.font = `bold ${label.length > 1 ? 17 : 21}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, size / 2, size / 2 + 1);
  const pixels = context.getImageData(0, 0, size, size).data;
  return Image.new(new Uint8Array(pixels.buffer.slice(0)), size, size);
}

// the count on the dock icon on macos and the launcher on linux, a picture over the taskbar button on windows.
// one at a time, so a quick run of changes ends on the last count
let badging: Promise<void> = Promise.resolve();
function showBadge(platform: string, count: number): void {
  badging = badging
    .then(async () => {
      const current = getCurrentWindow();
      if (platform !== 'win32') return current.setBadgeCount(count > 0 ? count : undefined);
      if (count <= 0) return current.setOverlayIcon(undefined);
      const image = await badgeImage(count);
      if (!image) return;
      try {
        await current.setOverlayIcon(image);
      } finally {
        await image.close();
      }
    })
    .catch(() => undefined);
}

// zoom goes in half steps of chromium's levels, as it did before
const ZOOM_KEY = 'morrow.zoom';
const zoomFactor = (level: number) => Math.pow(1.2, level);

export function tauriBridge(): DesktopBridge | null {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return null;
  const info: NativeInfo = window.__MORROW_INFO__ ?? {
    version: '',
    dataPath: '',
    platform: 'unknown',
    capturesWindow: false,
  };
  const listeners = new Set<Listener>();
  const zoomListeners = new Set<(percent: number) => void>();
  const run = (id: string) =>
    Promise.all([...listeners].map((listener) => Promise.resolve(listener(id)).catch(() => undefined)));

  subscribe<string>('morrow:command', (id) => {
    if (typeof id !== 'string') return;
    const done = run(id);
    // the native side waits for this before closing the window
    if (id === 'app.prepareToClose') void done.finally(() => invoke('close_ready'));
  });

  // home and end, which the web view on windows keeps from the page, come from the desktop side
  subscribe<LineKey>('morrow:line-key', (payload) => {
    if (payload && (payload.key === 'Home' || payload.key === 'End')) pressLineKey(payload);
  });

  // the quick capture box is a window of its own without the main window's buttons
  if (!(window as { __MORROW_CAPTURE__?: boolean }).__MORROW_CAPTURE__) setupWindow(info.platform, run);

  let zoom = 0;
  try {
    zoom = Number(localStorage.getItem(ZOOM_KEY)) || 0;
  } catch {
    // starts at the usual size
  }
  if (zoom) void invoke('set_zoom', { factor: zoomFactor(zoom) });
  const setZoom = (level: number) => {
    zoom = Math.round(Math.max(-3, Math.min(5, level)) * 2) / 2;
    void invoke('set_zoom', { factor: zoomFactor(zoom) });
    try {
      localStorage.setItem(ZOOM_KEY, String(zoom));
    } catch {
      // only lasts until morrow closes
    }
    const percent = Math.round(zoomFactor(zoom) * 100);
    for (const listener of zoomListeners) listener(percent);
  };
  const mac = info.platform === 'darwin';
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(mac ? event.metaKey : event.ctrlKey) || event.altKey) return;
      if (event.key === '=' || event.key === '+') setZoom(zoom + 0.5);
      else if (event.key === '-') setZoom(zoom - 0.5);
      else if (event.key === '0') setZoom(0);
      else return;
      event.preventDefault();
    },
    true,
  );

  return {
    platform: info.platform,
    intelOnAppleSilicon: info.intelOnAppleSilicon === true,
    version: info.version,
    dataPath: info.dataPath,
    onCommand(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onZoom(listener) {
      zoomListeners.add(listener);
      return () => zoomListeners.delete(listener);
    },
    setTheme: (theme, color) => void invoke('set_theme', { theme, color: color ?? null }),
    openExternal: (url) => invoke('open_external', { url }),
    showDataFolder: () => invoke('show_data_folder'),
    showBackupsFolder: () => invoke('show_backups'),
    writeAutoBackup: (json) => invoke('write_backup', { json }),
    notify: (title, body) => void invoke('notify', { title, body }),
    ...(['win32', 'darwin', 'linux'].includes(info.platform)
      ? { setBadge: (count: number) => showBadge(info.platform, count) }
      : {}),
    exportPdf: (name) => invoke('export_pdf', { name }),
    ...(info.capturesWindow
      ? {
          exportPng: (name: string, area: { x: number; y: number; width: number; height: number }) =>
            invoke('export_png', { name, area: { ...area, viewportWidth: window.innerWidth } }),
        }
      : {}),
    copyText: (text) => invoke<boolean>('copy_text', { text }),
    copyRich: (text, html) => invoke<boolean>('copy_rich', { text, html }),
    ...(info.platform === 'win32' || info.platform === 'linux'
      ? { paste: () => invoke<void>('paste_here') }
      : {}),
    // a pdf, picture or other file shared from another app comes with the words, read once from the cache
    async takeShared() {
      const shared = await invoke<{ text: string | null; files: string[] }>('take_shared').catch(() => null);
      const files: File[] = [];
      for (const path of shared?.files ?? []) {
        const data = await bytesOrNull('read_shared_file', { path });
        const name = path.split(/[\\/]/).pop() || 'file';
        if (data)
          files.push(new File([data.slice().buffer as ArrayBuffer], name, { type: mimeOfName(name) }));
      }
      return { text: shared?.text ?? null, files };
    },
    async clipboardFiles() {
      const paths = await invoke<string[]>('clipboard_files').catch(() => []);
      const files: File[] = [];
      for (const path of paths) {
        const data = await bytesOrNull('read_clipboard_file', { path });
        const name = path.split(/[\\/]/).pop() || 'file';
        if (data)
          files.push(new File([data.slice().buffer as ArrayBuffer], name, { type: mimeOfName(name) }));
      }
      return files;
    },
    // the webview checks spelling itself, a page without spellcheck turns it off
    setSpellcheck: () => undefined,
    readPastedPicture: (src) => bytesOrNull('read_pasted_picture', { src }),
    fetchCalendar: (url) => invoke<string>('fetch_calendar', { url }),
    spellLanguages: () => invoke('spell_languages'),
    setSpellLanguages: (languages) => invoke<boolean>('set_spell_languages', { languages }),
    // only windows needs morrow to check spelling itself, other systems check every language picked
    ...(info.platform === 'win32'
      ? {
          spellCheck: (words: string[]) =>
            invoke<{ wrong: string[]; missing: string[] }>('spell_check', { words }),
          spellSuggest: (word: string) => invoke<string[]>('spell_suggest', { word }),
          spellAdd: (word: string) => invoke<void>('spell_add', { word }),
        }
      : {}),
    fetchPageHead: (url) => invoke<PageHead>('fetch_page_head', { url }),
    lookUpPlace: (query, language) => invoke('look_up_place', { query, language }),
    postWebhook: (url, body) => invoke<number>('post_webhook', { url, body }),
    allowFrame: (url) => invoke<boolean>('allow_frame', { url }),
    frameAllowed: (url) => invoke<boolean>('frame_allowed', { url }),
    ...(['win32', 'darwin', 'linux'].includes(info.platform)
      ? {
          // the web view has no full screen of its own for f11, the window itself goes full screen
          async toggleFullscreen() {
            const current = getCurrentWindow();
            await current.setFullscreen(!(await current.isFullscreen()));
          },
          backgroundSettings: () => invoke<BackgroundSettings>('background_settings'),
          setBackgroundSettings: (settings: BackgroundSettings) =>
            invoke<BackgroundSettings>('set_background_settings', { settings }),
          setTrayLabels: (labels: { open: string; capture: string; quit: string }) =>
            invoke<void>('tray_labels', { labels }),
          quit: () => invoke<void>('quit'),
          captureSubmit: (text: string) => invoke<void>('capture_submit', { text }),
          hideCapture: () => invoke<void>('capture_hide'),
          onCaptureText: (listener: (text: string) => void) =>
            subscribe<string>('morrow:capture-text', listener),
        }
      : {}),
    async fetchImage(url) {
      const bytes = await bytesOrNull('fetch_image', { url });
      if (!bytes) return null;
      const end = bytes.indexOf(10);
      const type = new TextDecoder().decode(bytes.subarray(0, end));
      return { type, data: bytes.slice(end + 1).buffer as ArrayBuffer };
    },
    saveFile: (name, data) =>
      invoke('save_file', new Uint8Array(data), { headers: { name: encodeURIComponent(name) } }),
    sync: {
      status: () => invoke('sync_status'),
      enable: (enabled) => invoke('sync_enable', { enabled }),
      setName: (name) => invoke('sync_name', { name }),
      startPairing: () => invoke('sync_start_pairing'),
      stopPairing: () => invoke('sync_stop_pairing'),
      pair: (target, code) => invoke('sync_pair', { target, code }),
      forget: (id) => invoke('sync_forget', { id }),
      request: (peerId, payload) => invoke('sync_request', { peerId, payload }),
      mark: (peerId) => invoke('sync_mark', { peerId }),
      onEvent: (listener) => subscribe('sync:event', listener),
    },
    updates: {
      check: () => invoke('update_check'),
      install: async () => {
        const downloaded = await invoke<{ ok: true } | { ok: false; error: string }>('update_download');
        if (!downloaded.ok) return downloaded;
        // the new version ends this one at once, so what was written meanwhile is saved the way it is on closing
        await run('app.prepareToClose');
        return invoke('update_install');
      },
      onProgress: (listener) => subscribe<number>('update:progress', listener),
    },
    assistant: {
      settings: () => invoke('ai_settings'),
      configure: (patch) => invoke('ai_configure', { patch }),
      models: () => invoke('ai_models'),
      turn: (request) => invoke('ai_turn', { request }),
      search: (request) => invoke('ai_search', { request }),
      cancel: (id) => invoke('ai_cancel', { id }),
    },
    ...(info.platform !== 'android' && info.platform !== 'ios'
      ? {
          acp: {
            settings: () => invoke('acp_settings'),
            configure: (patch) => invoke('acp_configure', { patch }),
            detectNode: () => invoke('acp_detect_node'),
            pickDirectory: (start) => invoke('acp_pick_directory', { start: start ?? null }),
            startSession: (request) => invoke('acp_start_session', { request }),
            loadSession: (request) => invoke('acp_load_session', { request }),
            closeSession: (clientSessionId) => invoke('acp_close_session', { clientSessionId }),
            prompt: (request) => invoke('acp_prompt', { request }),
            cancel: (clientSessionId) => invoke('acp_cancel', { clientSessionId }),
            setMode: (clientSessionId, modeId) => invoke('acp_set_mode', { clientSessionId, modeId }),
            setModel: (clientSessionId, modelId) => invoke('acp_set_model', { clientSessionId, modelId }),
            setConfig: (clientSessionId, configId, value) =>
              invoke('acp_set_config', { clientSessionId, configId, value }),
            respondPermission: (requestId, optionId) =>
              invoke('acp_respond_permission', { requestId, optionId }),
            onEvent: (listener) => subscribe('acp:event', listener),
          },
        }
      : {}),
    mcp: {
      launch: () => invoke('mcp_launch'),
      setEnabled: (enabled) => invoke('mcp_set_enabled', { enabled }),
      isEnabled: () => invoke('mcp_is_enabled'),
    },
    // a phone's own picker gives files without a path, there they are read whole
    ...(['win32', 'darwin', 'linux'].includes(info.platform) ? { imports: importsApi() } : {}),
    vault: {
      state: () => invoke('vault_state'),
      choose: (start) => invoke('vault_choose', { start: start ?? null }),
      cloud: () => invoke('vault_cloud'),
      copyInto: (dir) => invoke('vault_copy_into', { dir }),
      createDefault: () => invoke('vault_create_default'),
      newPlace: () => invoke('vault_new_place'),
      create: (name, parent) => invoke('vault_create', { name, parent }),
      select: (dir) => invoke('vault_select', { dir }),
      forget: (dir) => invoke('vault_forget', { dir }),
      reorder: (order) => invoke('vault_reorder', { order }),
      open: () => invoke('vault_open'),
      takeOpened: () => invoke('take_opened'),
      onOpened: (listener) => subscribe('morrow:opened', listener),
      close: () => invoke('vault_close'),
      scan: () => invoke('vault_scan'),
      apply: (ops) => invoke('vault_apply', { ops }),
      readText: (path) => invoke('vault_read_text', { path }),
      readBytes: (path) => bytesOrNull('vault_read_bytes', { path }),
      createFile: (path, data) => invoke('vault_create_file', new Uint8Array(data), pathHeader(path)),
      replaceFile: (path, data) => invoke('vault_replace_file', new Uint8Array(data), pathHeader(path)),
      exists: (path) => invoke('vault_exists', { path }),
      list: (path) => invoke('vault_list', { path }),
      // a folder that can't be shown, such as a phone's own storage, says why rather than doing nothing
      reveal: (path) =>
        invoke<void>('vault_reveal', { path: path ?? null }).catch(async (error: unknown) => {
          const { toast } = await import('../ui');
          toast(String(error), { tone: 'error' });
        }),
      openFile: (path) => invoke('vault_open_file', { path }),
      openLink: (href, pagePath) => invoke('vault_open_link', { href, pagePath }),
      copyImage: (path) => invoke('vault_copy_image', { path }),
      imageCopied: (path) => invoke<boolean>('vault_image_copied', { path }),
      manifest: () => invoke('vault_manifest'),
      syncIgnored: (other, paths) => invoke<string[]>('vault_sync_ignored', { other, paths }),
      identity: () => invoke('vault_identity'),
      rename: (name: string) => invoke('vault_rename', { name }),
      setIcon: (icon: string | null) => invoke('vault_set_icon', { icon }),
      readSynced: (path) => invoke('vault_read_synced', { path }),
      writeSynced: (path, data, expect) => invoke('vault_write_synced', { path, data, expect }),
      prepareCopy: (dir, vaultId) => invoke('vault_prepare_copy', { dir, vaultId }),
      syncBase: (peerId) => invoke('vault_sync_base', { peerId }),
      saveSyncBase: (peerId, files) => invoke('vault_save_sync_base', { peerId, files }),
      onChanges: (listener) => subscribe('vault:changes', listener),
    },
  };
}

// the parts of the top bars that are not buttons move the window, and windows and linux get morrow's own
// window buttons at the end of the tab bar. they sit under dialogs, so they dim with the rest of the window.
// this is done here and never with app-region in the styles: for that windows lays windows of its own over the
// page and moves them each time the page changes, which froze morrow while typing
const DRAG_AREAS = '.topbar, .sidebar-header, .tab-bar, .assistant-header';
const NOT_DRAGGABLE =
  'button, a, input, textarea, select, [contenteditable="true"], [draggable="true"], [role="tab"], .tab, .topbar-meta, .sidebar-resizer, .menu, .popover, .window-controls, .peek, .lightbox, .acp-floating-window, .pane .acp-header, .acp-embedded-chat .acp-header, .sidebar-peeking .sidebar';

function setupWindow(platform: string, run: (id: string) => Promise<unknown>): void {
  const current = getCurrentWindow();
  const mobile = platform === 'android' || platform === 'ios';
  document.addEventListener('mousedown', (event) => {
    if (mobile) return;
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (!event.target.closest(DRAG_AREAS) || event.target.closest(NOT_DRAGGABLE)) return;
    // a full screen window stays where it is, dragging would pull it off the screen
    if (document.documentElement.hasAttribute('data-fullscreen')) return;
    event.preventDefault();
    if (event.detail === 2) void current.toggleMaximize();
    else void current.startDragging();
  });
  // the back and forward buttons on a mouse
  document.addEventListener('mouseup', (event) => {
    if (event.button === 3) void run('go.back');
    else if (event.button === 4) void run('go.forward');
    else return;
    event.preventDefault();
  });
  // links meant for a new tab open in the browser, the window only ever shows morrow
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      const href = link?.getAttribute('href') ?? '';
      if (!link || link.getAttribute('target') !== '_blank' || !/^(https?:|mailto:)/i.test(href)) return;
      event.preventDefault();
      void invoke('open_external', { url: href });
    },
    true,
  );
  const open = window.open.bind(window);
  window.open = (url?: string | URL, ...rest) => {
    const href = String(url ?? '');
    if (/^(https?:|mailto:)/i.test(href)) {
      void invoke('open_external', { url: href });
      return null;
    }
    return open(url, ...rest);
  };
  // a phone has no window of its own to move, close or put in full screen
  if (mobile) return;
  // full screen has no window to move or close, so the buttons step aside, and on a mac the room kept for its
  // own buttons goes too. going in or out resizes the window, and it may open full screen the way it was left
  const markFullscreen = () =>
    void current
      .isFullscreen()
      .then((fullscreen) => document.documentElement.toggleAttribute('data-fullscreen', fullscreen))
      .catch(() => undefined);
  markFullscreen();
  window.addEventListener('resize', markFullscreen);
  // a mac has its own buttons
  if (platform === 'darwin') return;
  const add = () => {
    if (document.querySelector('.window-controls')) return;
    const controls = document.createElement('div');
    controls.className = 'window-controls';
    const button = (label: string, path: string, action: () => void, extra = '') => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = `window-control ${extra}`.trim();
      element.setAttribute('aria-label', label);
      element.title = label;
      element.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1"/></svg>`;
      element.addEventListener('click', action);
      controls.appendChild(element);
    };
    button('Minimize', 'M0 5.5h10', () => void current.minimize());
    button('Maximize', 'M0.5 0.5h9v9h-9z', () => void current.toggleMaximize());
    button('Close', 'M0 0l10 10M10 0L0 10', () => void current.close(), 'is-close');
    document.body.appendChild(controls);
  };
  if (document.body) add();
  else document.addEventListener('DOMContentLoaded', add);
}
