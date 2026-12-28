import { placeMatches, placeSearchUrl } from '../../core/place';
import type { PlaceMatch } from '../../core/place';
import type { VaultFileInfo } from '../../storage/vaultBridge';
import { tauriBridge } from './tauri';

export interface CloudFolder {
  provider: string;
  path: string;
}

export interface DesktopVaultApi {
  state(): Promise<{
    current: string | null;
    // icon is the one a vault was given, kept in the vault like its name. older versions of morrow leave it out
    recent: Array<{ path: string; name: string; icon?: string | null; exists: boolean }>;
  }>;
  choose(start?: string): Promise<string | null>;
  // the folders cloud apps sync on this computer, and the one the open vault is in
  cloud(): Promise<{ folders: CloudFolder[]; inside: CloudFolder | null }>;
  copyInto(dir: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  createDefault(): Promise<string>;
  // where a new vault goes unless another folder is picked, null on a phone, which only knows once asked
  newPlace(): Promise<string | null>;
  // a new vault's folder in the one given, or where new vaults go. 'exists' when the name is taken there
  create(name: string, parent: string | null): Promise<string>;
  select(dir: string): Promise<{ ok: boolean; error?: string }>;
  forget(dir: string): Promise<void>;
  // the vaults known to morrow in the order to list them
  reorder?(order: string[]): Promise<void>;
  // with a file's name when morrow was opened for one markdown file that is in no vault
  open(): Promise<{ ok: boolean; root: string | null; file?: string | null }>;
  // a file of a vault the system asked morrow to open, given once
  takeOpened?(): Promise<{ vault: string; path: string } | null>;
  onOpened?(listener: () => void): () => void;
  close(): Promise<void>;
  scan(): Promise<unknown>;
  apply(ops: unknown): Promise<unknown>;
  readText(path: string): Promise<string | null>;
  readBytes(path: string): Promise<Uint8Array | null>;
  createFile(path: string, data: ArrayBuffer): Promise<void>;
  // writes over a file that is already there, such as a pdf highlighted in morrow
  replaceFile?(path: string, data: ArrayBuffer): Promise<void>;
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<VaultFileInfo[]>;
  reveal(path?: string): Promise<void>;
  openFile(path: string): Promise<boolean>;
  openLink?(href: string, pagePath: string | null): Promise<boolean>;
  copyImage(path: string): Promise<boolean>;
  // whether the picture on the clipboard is still that one
  imageCopied?(path: string): Promise<boolean>;
  onChanges(listener: (changes: unknown) => void): () => void;
  manifest(): Promise<Record<string, string>>;
  // which of these paths sync leaves alone, by this vault's .morrowignore or another computer's
  syncIgnored?(other: string, paths: string[]): Promise<string[]>;
  identity(): Promise<{ id: string; name: string }>;
  // the name the open vault shows, kept in the vault. an empty one goes back to the folder's name
  rename?(name: string): Promise<{ name: string }>;
  // the open vault's icon, an emoji or a flat icon, kept in the vault. none goes back to morrow's own
  setIcon?(icon: string | null): Promise<{ icon: string | null }>;
  readSynced(path: string): Promise<string | null>;
  writeSynced(
    path: string,
    data: string,
    expect: string | null,
  ): Promise<{ ok: boolean; code?: string; message?: string }>;
  prepareCopy(dir: string, vaultId: string): Promise<{ ok: boolean; error?: string }>;
  syncBase(peerId: string): Promise<Record<string, string>>;
  saveSyncBase(peerId: string, files: Record<string, string>): Promise<void>;
}

// files picked to import, which can be larger than fits in memory
export interface DesktopImportsApi {
  // asks which ones, nothing of them is read yet
  pick(title: string, label: string): Promise<Array<{ path: string; name: string; size: number }>>;
  read(path: string): Promise<Uint8Array | null>;
  // zips are read where they are: first what is in them, as if they were one, then each file on its own
  openArchives(paths: string[]): Promise<Array<{ path: string; size: number; readable: boolean }>>;
  readEntries(indexes: number[]): Promise<Array<Uint8Array | null>>;
  // copies a file from the zip into the vault, false when it is damaged. progress is told its bytes so far
  saveEntry(index: number, path: string, progress?: (bytes: number) => void): Promise<boolean>;
  // without keep the files copied so far are taken out of the vault again
  closeArchives(keep: boolean): Promise<void>;
}

export interface SyncPeer {
  id: string;
  name: string;
  online: boolean;
  reachable: boolean;
  lastSync: number | null;
  // heard on the network just now, and the version of morrow it said it runs. 1.x never says
  seen?: boolean;
  version?: string | null;
}

export interface SyncStatus {
  enabled: boolean;
  name: string;
  deviceId: string;
  version?: string;
  // where another computer can reach this one, typed in there when the two can't find each other
  addresses?: string[];
  port?: number;
  pairingCode: string | null;
  peers: SyncPeer[];
  // computers nearby waiting to be paired
  waiting: Array<{ id: string; name: string; address: string; port: number; version?: string | null }>;
}

export type SyncEvent =
  | { type: 'pull-requested'; peerId: string }
  | { type: 'paired'; peerId: string; name: string }
  | { type: 'changed' };

export interface DesktopSyncApi {
  status(): Promise<SyncStatus>;
  enable(enabled: boolean): Promise<void>;
  setName(name: string): Promise<void>;
  startPairing(): Promise<string>;
  stopPairing(): Promise<void>;
  pair(
    target: { id?: string; address: string; port?: number },
    code: string,
  ): Promise<{ ok: boolean; error?: string; name?: string }>;
  forget(id: string): Promise<void>;
  request(peerId: string, payload: Record<string, unknown>): Promise<unknown>;
  mark(peerId: string): Promise<void>;
  onEvent(listener: (event: SyncEvent) => void): () => void;
}

export type AssistantProviderId =
  'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'groq' | 'opencode' | 'custom';

export interface AssistantSettings {
  provider: AssistantProviderId;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keyStorage: 'system' | 'session';
  providers: Array<{
    id: AssistantProviderId;
    label: string;
    baseUrl: string;
    needsKey: boolean;
    defaultModel: string;
    keyUrl: string;
  }>;
  search: {
    provider: AssistantSearchProvider;
    // where a searxng of one's own answers
    url: string;
    hasKey: boolean;
  };
}

// who searches the web. auto is the model's own search, or exa for a model without one
export type AssistantSearchProvider = 'auto' | 'exa' | 'tavily' | 'searxng';

export interface AssistantToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

// a picture sent to the assistant, its bytes in base64
export interface AssistantImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
  data: string;
}

export type AssistantTurnResult =
  | {
      ok: true;
      // the conversation as the provider keeps it, sent back unchanged with the next turn
      history: unknown[];
      text: string;
      toolCalls: Array<{ id: string; name: string; input: Record<string, unknown> }>;
      stop: 'done' | 'tools' | 'refusal' | 'length';
      model: string;
      // what was searched for on the web during the turn, by the provider itself
      searches?: string[];
    }
  | {
      ok: false;
      error: string;
      // context: the conversation no longer fits the model, contextLikely: a model on this computer failed
      // without a reason, which is what it does when the conversation outgrows its context window
      code?: 'context' | 'contextLikely' | null;
      status?: number | null;
    };

// the optional assistant, its key never leaves the main process
export interface DesktopAssistantApi {
  settings(): Promise<AssistantSettings>;
  configure(patch: {
    provider?: AssistantProviderId;
    model?: string;
    baseUrl?: string;
    key?: string | null;
    search?: { provider?: AssistantSearchProvider; url?: string; key?: string | null };
  }): Promise<AssistantSettings>;
  models(): Promise<{ ok: boolean; models: string[]; error?: string }>;
  turn(request: {
    id: string;
    history: unknown[];
    add:
      | { kind: 'user'; text: string; images?: AssistantImage[] }
      | {
          kind: 'tools';
          results: Array<{ id: string; content: string; isError: boolean }>;
          text?: string;
          images?: AssistantImage[];
        };
    system: string;
    tools: AssistantToolSpec[];
    options?: { webSearch?: boolean; reasoning?: boolean };
  }): Promise<AssistantTurnResult>;
  // searches the web for a model that asked for it, cancelled by its id like a turn
  search(request: {
    id: string;
    query: string;
  }): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  cancel(id: string): Promise<void>;
}

// the start of a web page and the address it came from, which is another one when the link was passed on
export interface PageHead {
  url: string;
  html: string;
}

export interface UpdateInfo {
  version: string;
  notes: string;
  url: string;
  // the file for this mac, others that do not update themselves go to the release page
  download?: string | null;
  // windows installs and linux appimages update themselves
  installable: boolean;
}

export interface DesktopUpdatesApi {
  check(): Promise<{ ok: true; update: UpdateInfo | null } | { ok: false; error: string }>;
  install(): Promise<{ ok: true } | { ok: false; error: string }>;
  onProgress(listener: (share: number) => void): () => void;
}

export interface McpLaunch {
  command: string;
  script: string;
  available: boolean;
}

export interface DesktopMcpApi {
  launch(): Promise<McpLaunch>;
  setEnabled(enabled: boolean): Promise<boolean>;
  isEnabled(): Promise<boolean>;
}

export interface BackgroundSettings {
  launchAtStartup: boolean;
  startMinimized: boolean;
  // closing the window leaves morrow in the system tray
  keepRunning: boolean;
  quickCapture: boolean;
  // the keys quick capture is on in every app, see systemKeys. empty for none
  captureShortcut: string;
  // quick capture is on but the system would not give morrow its keys, most often because another app has them
  captureFailed: boolean;
}

export interface AcpPresetConfig {
  id: string;
  displayName: string;
  defaultCommand: string;
  defaultArgs: string[];
  enabled: boolean;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface AcpCustomAgentConfig {
  id: string;
  displayName: string;
  enabled: boolean;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface AcpSettings {
  defaultAgentId: string;
  nodePath: string;
  detectedNodePath: string | null;
  wslMode: boolean;
  presets: AcpPresetConfig[];
  customAgents: AcpCustomAgentConfig[];
  currentVaultPath: string | null;
}

export interface AcpConfigurePatch {
  defaultAgentId?: string;
  nodePath?: string;
  wslMode?: boolean;
  presets?: Array<{
    id: string;
    enabled?: boolean;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
  }>;
  customAgents?: AcpCustomAgentConfig[];
}

export interface AcpSessionMode {
  id: string;
  name: string;
  description?: string;
}

export interface AcpSessionModel {
  modelId: string;
  name: string;
  description?: string;
}

export interface AcpSlashCommand {
  name: string;
  description: string;
  input?: { hint?: string } | null;
}

export type AcpPromptPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string; title?: string }
  | { type: 'resource'; resource: { uri: string; text: string; mimeType?: string } };

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export type AcpStartSessionResult =
  | {
      ok: true;
      agentSessionId: string;
      cwd: string;
      modes: AcpSessionMode[];
      currentModeId: string | null;
      models: AcpSessionModel[];
      currentModelId: string | null;
      // the choices newer agents offer instead of modes and models, as they sent them
      configOptions?: unknown;
      agentName?: string;
      agentVersion?: string;
    }
  | { ok: false; error: string };

export type AcpEvent =
  | { kind: 'sessionUpdate'; clientSessionId: string; update: Record<string, unknown> }
  | {
      kind: 'permissionRequest';
      clientSessionId: string;
      requestId: string;
      toolCall: Record<string, unknown>;
      options: AcpPermissionOption[];
    }
  | {
      kind: 'terminalOutput';
      clientSessionId: string;
      terminalId: string;
      output: string;
      exited?: boolean;
      exitCode?: number | null;
    }
  | { kind: 'debug'; clientSessionId: string; direction: 'in' | 'out' | 'stderr'; line: string }
  | { kind: 'exit'; clientSessionId: string; code: number | null; message?: string };

export interface DesktopAcpApi {
  settings(): Promise<AcpSettings>;
  configure(patch: AcpConfigurePatch): Promise<AcpSettings>;
  detectNode(): Promise<string | null>;
  pickDirectory(start?: string | null): Promise<string | null>;
  startSession(request: {
    clientSessionId: string;
    agentId: string;
    cwd?: string | null;
    mcpEnabled?: boolean;
    autoAllowPermissions?: boolean;
    systemNotifications?: boolean;
  }): Promise<AcpStartSessionResult>;
  loadSession(request: {
    clientSessionId: string;
    agentId: string;
    agentSessionId: string;
    cwd?: string | null;
    mcpEnabled?: boolean;
    autoAllowPermissions?: boolean;
    systemNotifications?: boolean;
  }): Promise<AcpStartSessionResult>;
  closeSession(clientSessionId: string): Promise<void>;
  prompt(request: {
    clientSessionId: string;
    prompt: AcpPromptPart[];
    autoAllowPermissions?: boolean;
    systemNotifications?: boolean;
  }): Promise<{ ok: true; stopReason: string } | { ok: false; error: string }>;
  cancel(clientSessionId: string): Promise<void>;
  setMode(clientSessionId: string, modeId: string): Promise<{ ok: boolean; error?: string }>;
  setModel(clientSessionId: string, modelId: string): Promise<{ ok: boolean; error?: string }>;
  setConfig(
    clientSessionId: string,
    configId: string,
    value: string,
  ): Promise<{ ok: boolean; error?: string; configOptions?: unknown }>;
  respondPermission(requestId: string, optionId: string | null): Promise<void>;
  onEvent(listener: (event: AcpEvent) => void): () => void;
}

export interface DesktopBridge {
  assistant?: DesktopAssistantApi;
  acp?: DesktopAcpApi;
  updates?: DesktopUpdatesApi;
  mcp?: DesktopMcpApi;
  vault?: DesktopVaultApi;
  imports?: DesktopImportsApi;
  sync?: DesktopSyncApi;
  platform: string;
  // this is the morrow for intel macs, on a mac with apple silicon
  intelOnAppleSilicon?: boolean;
  version: string;
  dataPath: string;
  onCommand(listener: (id: string) => void): () => void;
  onZoom?(listener: (percent: number) => void): () => void;
  // the colour of the page, for the window behind it
  setTheme(theme: 'light' | 'dark', color?: string): void;
  // the native window buttons of the electron versions, which took the colours under them
  paintTitleBar?(color: string, symbolColor: string): void;
  // the window filling the whole screen without its bars, or back as it was
  toggleFullscreen?(): Promise<void>;
  openExternal(url: string): Promise<void>;
  showDataFolder(): Promise<void>;
  writeAutoBackup(json: string): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  showBackupsFolder(): Promise<void>;
  notify?(title: string, body: string, pageId: string | null): void;
  // the number of unread notifications on morrow's taskbar button or dock icon, 0 takes it away
  setBadge?(count: number): void;
  exportPdf(name: string): Promise<{ ok: true; path: string } | { ok: false; error: string | null }>;
  exportPng?(
    name: string,
    area: { x: number; y: number; width: number; height: number },
  ): Promise<{ ok: true; path: string } | { ok: false; error: string | null }>;
  copyText(text: string): Promise<boolean> | void;
  copyRich?(text: string, html: string): Promise<boolean>;
  // pastes where the cursor is, for a menu. missing where the web view lets a page do that itself
  paste?(): Promise<void>;
  // pictures, sound and video copied in the file manager, which the web view only names
  clipboardFiles?(): Promise<File[]>;
  // a link or words another app shared with morrow on a phone, once
  takeShared?(): Promise<{ text: string | null; files: File[] }>;
  setSpellcheck?(enabled: boolean): void;
  // an .ics calendar by its address, https or webcal
  fetchCalendar?(url: string): Promise<string>;
  // a picture file another app put among the words it copied, by its file:// address
  readPastedPicture?(src: string): Promise<Uint8Array | null>;
  // the languages spelling is checked in: the ones picked, and the system's own for when none are
  spellLanguages?(): Promise<{ chosen: string[]; system: string[]; automatic: boolean; own?: boolean }>;
  // true when they only apply once morrow opens again
  setSpellLanguages?(languages: string[]): Promise<boolean>;
  // morrow's own spelling, where the web view checks one language only: the words no language picked knows,
  // what one might have meant, and a word to always take as right
  spellCheck?(words: string[]): Promise<{ wrong: string[]; missing: string[] }>;
  spellSuggest?(word: string): Promise<string[]>;
  spellAdd?(word: string): Promise<void>;
  fetchImage?(url: string): Promise<{ type: string; data: ArrayBuffer } | null>;
  // the top of a web page, read for the title and description of a bookmark or a link mention and for the icon of
  // its site
  fetchPageHead?(url: string): Promise<PageHead>;
  // an address searched for on openstreetmap, asked for by the native side the page can't reach the web from
  lookUpPlace?(query: string, language: string): Promise<PlaceMatch[]>;
  // a button's webhook step, posted when the button is clicked, the status the server answered with
  postWebhook?(url: string, body: string): Promise<number>;
  // opening with the computer, perhaps minimized, and the quick capture box from any app
  backgroundSettings?(): Promise<BackgroundSettings>;
  setBackgroundSettings?(settings: BackgroundSettings): Promise<BackgroundSettings>;
  // the words of the tray icon's menu, in the language the interface is in
  setTrayLabels?(labels: { open: string; capture: string; quit: string }): Promise<void>;
  // ends morrow itself, when closing the window only puts it away
  quit?(): Promise<void>;
  // the quick capture box: a note from it, sent to the main window, and the box put away
  captureSubmit?(text: string): Promise<void>;
  hideCapture?(): Promise<void>;
  onCaptureText?(listener: (text: string) => void): () => void;
  // lets a website load in a frame of the page, rather than opening in the browser
  allowFrame?(url: string): Promise<boolean>;
  // whether a website lets itself be shown in another page's frame, many refuse
  frameAllowed?(url: string): Promise<boolean>;
  // a file made in the app, saved where the person picks. the webview has no downloads of its own
  saveFile?(
    name: string,
    data: ArrayBuffer,
  ): Promise<{ ok: true; path: string } | { ok: false; error: string | null }>;
}

declare global {
  interface Window {
    morrow?: DesktopBridge;
  }
}

// the bridge morrow's native side gives the page, absent when running in a browser
export const desktop: DesktopBridge | null =
  typeof window !== 'undefined' ? (window.morrow ?? tauriBridge()) : null;
if (desktop && typeof window !== 'undefined') window.morrow = desktop;

// a file in the open vault, or a picture or video elsewhere on the computer, as an address the page can load.
// the webviews of windows and android have no addresses of their own kind, there they look like a website on
// this computer
export function nativeFileUrl(kind: 'vault' | 'local', encodedPath: string): string {
  return desktop?.platform === 'win32' || desktop?.platform === 'android'
    ? `http://morrow-file.localhost/${kind}/${encodedPath}`
    : `morrow-file://localhost/${kind}/${encodedPath}`;
}

// the file of the vault an address like that stands for. the web view's own copy puts it on the clipboard for a
// picture shown from the vault
export function vaultFileAt(address: string): string | null {
  const found =
    /^(?:http:\/\/morrow-file\.localhost|morrow-file:\/\/localhost)\/vault\/([^?#\s]+)(?:[?#]\S*)?$/i.exec(
      address.trim(),
    );
  if (!found) return null;
  try {
    const parts = found[1]!.split('/').map(decodeURIComponent);
    return parts.some((part) => !part || part.startsWith('.') || /[\\/]/.test(part)) ? null : parts.join('/');
  } catch {
    return null;
  }
}

// a phone or tablet: no window to manage, and folders elsewhere on the device are not plain paths, so
// vaults live in the app's own storage and come from a computer over sync
export const isMobile = desktop?.platform === 'android' || desktop?.platform === 'ios';
// android can open a folder that is already on the phone, once it is allowed to read all files
export const canOpenFolders = !isMobile || desktop?.platform === 'android';

export const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(desktop?.platform === 'darwin' ? 'Mac' : navigator.platform);

type Rgba = [number, number, number, number];

// colours as css gives them: rgb() from computed styles, and the #hex the theme's variables are written in
function parseColor(value: string): Rgba | null {
  const text = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  if (short) return [...short.slice(1, 4).map((digit) => parseInt(digit + digit, 16)), 1] as Rgba;
  if (long) return [...long.slice(1, 4).map((pair) => parseInt(pair, 16)), 1] as Rgba;
  const match = /^rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)$/.exec(text);
  if (!match) return null;
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] === undefined ? 1 : Number(match[4]),
  ];
}

function over(top: Rgba, below: Rgba): Rgba {
  const mix = (index: number) => top[index]! * top[3] + below[index]! * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

function hex([r, g, b]: Rgba): string {
  return `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

// the colour the app shows right under the window's own buttons, with any dialog's scrim left out
function colorUnderButtons(): Rgba {
  const root = getComputedStyle(document.documentElement);
  const layers: Rgba[] = [];
  for (const element of document.elementsFromPoint(window.innerWidth - 4, 4)) {
    if (element.closest('.dialog-backdrop, [role="dialog"]')) continue;
    const color = parseColor(getComputedStyle(element).backgroundColor);
    if (!color || color[3] === 0) continue;
    layers.push(color);
    if (color[3] === 1) break;
  }
  const base = parseColor(root.getPropertyValue('--bg')) ?? [255, 255, 255, 1];
  return layers.reduceRight<Rgba>((below, top) => over(top, below), [base[0], base[1], base[2], 1]);
}

// the window's own buttons match the bar they sit in, and darken with the rest of the window while a
// dialog is open. they are only repainted when their colour really changes, windows redraws them each time
// dialogs whose scrim has finished fading in
let dialogsOpen = 0;
let painted = '';
let frame = 0;
function paintTitleBar(): void {
  if (!desktop?.paintTitleBar || desktop.platform === 'darwin' || frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const root = getComputedStyle(document.documentElement);
    let color = colorUnderButtons();
    let symbols = parseColor(root.getPropertyValue('--text-muted')) ?? [107, 102, 93, 1];
    const scrim = dialogsOpen > 0 ? parseColor(root.getPropertyValue('--scrim')) : null;
    if (scrim) {
      color = over(scrim, color);
      symbols = over(scrim, symbols);
    }
    const key = `${hex(color)} ${hex(symbols)}`;
    if (key === painted) return;
    painted = key;
    desktop?.paintTitleBar?.(hex(color), hex(symbols));
  });
}

let watching = false;
// repaints when the theme changes or the bar under the buttons does, such as tabs appearing
export function watchTitleBar(): void {
  if (watching || !desktop?.paintTitleBar || desktop.platform === 'darwin') return;
  watching = true;
  new MutationObserver(paintTitleBar).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-theme', 'data-palette', 'style'],
    childList: true,
    subtree: true,
  });
  window.addEventListener('resize', paintTitleBar);
  paintTitleBar();
}

// the scrim fades in, so the buttons darken once it has, rather than a moment before the rest of the window
const SCRIM_FADE_MS = 120;
export function dialogOpened(): () => void {
  let state: 'fading' | 'dim' | 'closed' = 'fading';
  setTimeout(() => {
    if (state !== 'fading') return;
    state = 'dim';
    dialogsOpen++;
    paintTitleBar();
  }, SCRIM_FADE_MS);
  return () => {
    if (state === 'dim') dialogsOpen--;
    state = 'closed';
    paintTitleBar();
  };
}

// the desktop app copies through the native side, which works whether or not the window has focus. the web
// clipboard needs a focused page, so it is only the fallback
export async function copyText(text: string): Promise<boolean> {
  try {
    if (desktop?.copyText && (await desktop.copyText(text)) !== false) return true;
  } catch {
    // falls back to the web clipboard
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// words with their looks, for apps that take html
export async function copyRichText(text: string, html: string): Promise<boolean> {
  try {
    if (desktop?.copyRich) return await desktop.copyRich(text, html);
    const part = (words: string, type: string) => new Blob([words], { type });
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': part(text, 'text/plain'), 'text/html': part(html, 'text/html') }),
    ]);
    return true;
  } catch {
    return false;
  }
}

// whether an address can be searched for on openstreetmap here
export const canLookUpPlaces = !desktop || !!desktop.lookUpPlace;

// an address searched for on openstreetmap. only ever called when someone clicks to search, never as they type
export async function lookUpPlace(query: string, language: string): Promise<PlaceMatch[]> {
  if (desktop) {
    if (!desktop.lookUpPlace) return [];
    return desktop.lookUpPlace(query, language);
  }
  const response = await fetch(placeSearchUrl(query, language), { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`OpenStreetMap answered ${response.status}`);
  return placeMatches(await response.json());
}

export function openExternal(url: string): void {
  if (!/^(https?:|mailto:|tel:)/i.test(url)) return;
  if (desktop) void desktop.openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
