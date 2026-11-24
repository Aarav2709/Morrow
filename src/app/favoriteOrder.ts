// the order of favourites in the sidebar, newest first, kept for the vault in .morrow/favorites.json. a page
// added to favourites goes to the top, and favourites can be dragged into an order of their own
import { useSyncExternalStore } from 'react';
import type { PageId } from '../core/model';
import { desktop } from './platform/desktop';

const FILE = '.morrow/favorites.json';
let order: PageId[] = [];
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadFavoriteOrder(): Promise<void> {
  loaded ??= (async () => {
    try {
      const text = await desktop?.vault?.readText(FILE);
      const raw: unknown = text ? JSON.parse(text) : null;
      const list = raw && typeof raw === 'object' ? (raw as { order?: unknown }).order : null;
      order = Array.isArray(list)
        ? list.filter((id): id is string => typeof id === 'string').slice(0, 1000)
        : [];
      listeners.forEach((listener) => listener());
    } catch {
      // no order kept yet, favourites made before it come in by name
    }
  })();
  return loaded;
}

export function useFavoriteOrder(): PageId[] {
  void loadFavoriteOrder();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => order,
  );
}

async function save(next: PageId[]): Promise<void> {
  await loadFavoriteOrder();
  order = next;
  listeners.forEach((listener) => listener());
  await desktop?.vault?.apply([
    { op: 'write', path: FILE, text: `${JSON.stringify({ order: next }, null, 2)}\n` },
  ]);
}

// a page made a favourite goes to the top, one taken out leaves the order
export async function noteFavorite(id: PageId, favorite: boolean): Promise<void> {
  await loadFavoriteOrder();
  const rest = order.filter((item) => item !== id);
  await save(favorite ? [id, ...rest] : rest);
}

// the favourites in the order they are shown: those in the kept order first, then any older ones by name
export function sortFavorites<T extends { id: PageId }>(
  pages: T[],
  kept: PageId[],
  byName: (a: T, b: T) => number,
): T[] {
  const rank = new Map(kept.map((id, index) => [id, index]));
  return [...pages].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return byName(a, b);
  });
}

// a favourite dropped above or below another goes there, every favourite shown keeping its place
export function placeFavorite(
  shown: PageId[],
  id: PageId,
  target: PageId,
  zone: 'before' | 'after',
): Promise<void> {
  if (id === target || !shown.includes(id)) return Promise.resolve();
  const next = shown.filter((item) => item !== id);
  const at = next.indexOf(target);
  if (at === -1) return Promise.resolve();
  next.splice(zone === 'after' ? at + 1 : at, 0, id);
  return save(next);
}
