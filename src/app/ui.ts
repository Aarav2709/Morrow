import { useSyncExternalStore } from 'react';
import type { FileId, FileMeta, PageId } from '../core/model';
import type { ImportJob } from './importJob';

export type SettingsSection =
  | 'general'
  | 'language'
  | 'appearance'
  | 'sidebar'
  | 'shortcuts'
  | 'assistant'
  | 'sync'
  | 'vault'
  | 'plugins'
  | 'about';

// what files are asked for
export interface FileRequest {
  title?: string;
  // only pictures, for the place of one
  pictures?: boolean;
  // a file that is left out, such as the one to be replaced
  without?: FileId;
  many?: boolean;
  // the page new files are for, they are kept where its files go. the open one unless it is given
  pageId?: PageId | null;
  onPick: (files: FileMeta[]) => void;
}

export type Dialog =
  | { kind: 'settings'; section?: SettingsSection }
  | { kind: 'shortcuts' }
  | { kind: 'welcome' }
  | { kind: 'newVault' }
  | { kind: 'move'; pageId: PageId }
  | { kind: 'history'; pageId: PageId }
  | { kind: 'icon'; pageId: PageId }
  // an emoji for something other than a page, such as a callout
  | { kind: 'emoji'; title: string; current: string | null; onPick: (icon: string | null) => void }
  // edit a formula or markdown kept as written, with a live preview for formulas
  | {
      kind: 'source';
      title: string;
      value: string;
      language: 'latex' | 'markdown';
      displayMode?: boolean;
      onSave: (value: string) => void;
    }
  // edit a formula with a live preview
  | {
      kind: 'math';
      value: string;
      block: boolean;
      onSave: (latex: string) => void;
      onCancel?: () => void;
    }
  // pick a template for a new page
  | { kind: 'template'; parentId?: PageId | null }
  // a file of the vault, a picture with the others among the ones it was picked from
  | { kind: 'file'; path: string; among: string[]; editable: boolean }
  // files to put somewhere, picked from the vault or new ones
  | ({ kind: 'files' } & FileRequest)
  | { kind: 'encrypt'; pageId: PageId }
  | { kind: 'pair' }
  | { kind: 'capture' }
  | { kind: 'sessionManager' }
  // map the columns of a csv before its rows join a database, or become a database of their own. dropped is
  // how many lines were past the most that are read
  | {
      kind: 'csv';
      fileName: string;
      lines: string[][];
      dropped: number;
      into: CsvPlace;
    };

// where the rows of a csv go: into the page it was imported on, or a page of their own. there is no such page
// when it was imported from the sidebar
export interface CsvPlace {
  pageId: PageId | null;
  here: boolean;
}

// a question asked before something that can't be undone. it opens over whatever dialog is showing, such
// as settings, which is still there once it is answered
export interface Confirm {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  // when it is turned down or closed, so whatever waits on the answer hears no too
  onCancel?: () => void;
  // another way to go ahead, offered in place of the button that turns it down
  other?: { label: string; run: () => void };
}

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
}

export interface UiState {
  palette: boolean;
  // the palette was opened to choose the page for the new side of a split
  paletteForSide: boolean;
  dialog: Dialog | null;
  confirm: Confirm | null;
  // an import that takes long enough to show how far it is
  importing: ImportJob | null;
  toasts: Toast[];
  mobileSidebar: boolean;
  // the hidden sidebar shown over the page while the pointer is on it
  sidebarPeek: boolean;
  renaming: PageId | null;
  // page whose title should take focus once it opens
  focusTitle: PageId | null;
  // writing with nothing else on screen
  focusMode: boolean;
  // page shown as its markdown source instead of in the editor
  sourceMode: PageId | null;
  // home being laid out: its parts can be moved, made wider, added and taken away
  homeEditing: boolean;
}

let state: UiState = {
  palette: false,
  paletteForSide: false,
  dialog: null,
  confirm: null,
  importing: null,
  toasts: [],
  mobileSidebar: false,
  sidebarPeek: false,
  renaming: null,
  focusTitle: null,
  focusMode: false,
  sourceMode: null,
  homeEditing: false,
};
const listeners = new Set<() => void>();
let toastId = 0;

export function getUi(): UiState {
  return state;
}

export function setUi(patch: Partial<UiState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useUi(): UiState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function openDialog(dialog: Dialog): void {
  setUi({ dialog, palette: false });
}

export function closeDialog(): void {
  setUi({ dialog: null });
}

export function confirmAction(options: Confirm): void {
  // a question put over another one turns that one down, so whatever waits on its answer is not left waiting
  const previous = state.confirm;
  setUi({ confirm: options, palette: false });
  if (previous && previous !== options) previous.onCancel?.();
}

export function closeConfirm(): void {
  setUi({ confirm: null });
}

export function toast(
  message: string,
  options: { tone?: Toast['tone']; action?: Toast['action']; durationMs?: number } = {},
): void {
  const id = ++toastId;
  const entry: Toast = {
    id,
    message,
    tone: options.tone ?? 'info',
    ...(options.action ? { action: options.action } : {}),
  };
  setUi({ toasts: [...state.toasts.slice(-3), entry] });
  const duration = options.durationMs ?? (options.tone === 'error' ? 8000 : 5000);
  setTimeout(() => dismissToast(id), duration);
}

export function dismissToast(id: number): void {
  if (state.toasts.some((entry) => entry.id === id))
    setUi({ toasts: state.toasts.filter((entry) => entry.id !== id) });
}
