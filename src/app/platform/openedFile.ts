import type { PageId, WorkspaceState } from '../../core/model';
import { desktop } from './desktop';

// the markdown file this window was opened for from outside every vault, null in a window with a vault
let single: string | null = null;

export const singleFile = (): string | null => single;

export function setSingleFile(name: string | null): void {
  single = name;
}

// a file of a vault opened from the system's file manager, kept while the window starts over in that vault
const KEY = 'morrow.openFile';

export async function takeOpened(): Promise<{ vault: string; path: string } | null> {
  const opened = (await desktop?.vault?.takeOpened?.().catch(() => null)) ?? null;
  if (opened) sessionStorage.setItem(KEY, opened.path);
  return opened;
}

// the page of the file waiting to be shown, once
export function openedPage(state: WorkspaceState, pathOf: (id: PageId) => string | null): PageId | null {
  const path = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  if (!path) return null;
  return Object.keys(state.pages).find((id) => pathOf(id) === path) ?? null;
}
