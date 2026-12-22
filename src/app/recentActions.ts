// the actions last run from the command palette, newest first, so the ones in use are near the top

const KEY = 'morrow.recentActions';
const KEPT = 12;

export function readRecentActions(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === 'string').slice(0, KEPT)
      : [];
  } catch {
    return [];
  }
}

export function rememberAction(id: string): void {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify([id, ...readRecentActions().filter((item) => item !== id)].slice(0, KEPT)),
    );
  } catch {
    // remembering recent actions is only a convenience
  }
}

// the recently used come first, newest first, and the rest keep their order
export function byRecentUse<T>(items: T[], idOf: (item: T) => string, recent: string[]): T[] {
  const rank = (item: T) => {
    const index = recent.indexOf(idOf(item));
    return index === -1 ? Infinity : index;
  };
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ item }) => item);
}

// the few used lately, newest first, apart from the rest, which keep their order
export function splitRecent<T>(
  items: T[],
  idOf: (item: T) => string,
  recent: string[],
  shown: number,
): { lately: T[]; rest: T[] } {
  const lately = byRecentUse(
    items.filter((item) => recent.includes(idOf(item))),
    idOf,
    recent,
  ).slice(0, shown);
  return { lately, rest: items.filter((item) => !lately.includes(item)) };
}
