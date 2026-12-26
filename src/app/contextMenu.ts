// the menu a right click opens right at the pointer, made for what was clicked. there is one at a time, drawn by
// ContextMenu, so a part of the app only says what its menu offers
import { useSyncExternalStore } from 'react';
import type { MenuEntry } from './components/Menu';

export interface ShownMenu {
  at: DOMRect;
  label: string;
  entries: MenuEntry[];
}

interface Pointer {
  clientX: number;
  clientY: number;
}

let shown: ShownMenu | null = null;
const listeners = new Set<() => void>();

function show(next: ShownMenu | null): void {
  if (shown === next) return;
  shown = next;
  for (const listener of listeners) listener();
}

// where a menu opened by this right click has its corner
export function pointerPlace(event: Pointer): DOMRect {
  return new DOMRect(event.clientX, event.clientY, 0, 0);
}

export function showContextMenu(
  event: Pointer & { preventDefault: () => void },
  label: string,
  entries: MenuEntry[],
): void {
  if (entries.length === 0) return;
  event.preventDefault();
  show({ at: pointerPlace(event), label, entries });
}

export function closeContextMenu(): void {
  show(null);
}

export function useContextMenu(): ShownMenu | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown,
  );
}

const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea';

function hasPickedText(field: Element): boolean {
  try {
    const { selectionStart, selectionEnd } = field as HTMLInputElement;
    return selectionStart !== selectionEnd;
  } catch {
    // a number or a date has no selection to ask for
    return false;
  }
}

// anything that stands for a page has that page's menu, wherever it shows: a link, a card on home, a search result,
// a row of a database. what has a menu of its own has taken the click before it gets here
export function startContextMenus(
  menuOf: (pageId: string) => { label: string; entries: MenuEntry[] } | null,
): () => void {
  // a field being written in keeps the web view's menu, with copy and paste. a right click gives a field the focus,
  // so what had it is noted before that
  let focused: Element | null = null;
  const note = () => {
    focused = document.activeElement;
  };
  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const field = event.target.closest(FIELD);
    if (field && (field === focused || hasPickedText(field))) return;
    const target = event.target.closest<HTMLElement>('[data-page-id], [data-row-id]');
    const id = target?.dataset.pageId ?? target?.dataset.rowId;
    const menu = id ? menuOf(id) : null;
    if (menu) showContextMenu(event, menu.label, menu.entries);
  };
  window.addEventListener('mousedown', note, true);
  window.addEventListener('keydown', note, true);
  window.addEventListener('contextmenu', onContextMenu);
  return () => {
    window.removeEventListener('mousedown', note, true);
    window.removeEventListener('keydown', note, true);
    window.removeEventListener('contextmenu', onContextMenu);
  };
}
