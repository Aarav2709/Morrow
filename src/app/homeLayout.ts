// what home shows: parts of its own and pages of the vault, in the order and as wide as each was set
import type { PageId } from '../core/model';

export const HOME_PARTS = [
  'greeting',
  'stats',
  'recent',
  'favorites',
  'tasks',
  'writing',
  'memories',
  'rediscover',
] as const;
export type HomePart = (typeof HOME_PARTS)[number];

// the whole row, two thirds of it, half or a third. blocks that fit share a row, a narrow view stacks them all
export const HOME_WIDTHS = ['full', 'wide', 'half', 'narrow'] as const;
export type HomeWidth = (typeof HOME_WIDTHS)[number];

export interface HomeBlock {
  // one of home's own parts, or page: and the id of a page shown there
  id: string;
  width: HomeWidth;
}

// favourites are in the sidebar already, so home has them once they are added
export const HOME_START: readonly HomeBlock[] = [
  { id: 'greeting', width: 'full' },
  { id: 'stats', width: 'full' },
  { id: 'recent', width: 'wide' },
  { id: 'tasks', width: 'narrow' },
  { id: 'writing', width: 'full' },
  { id: 'memories', width: 'half' },
  { id: 'rediscover', width: 'half' },
];
const MAX_BLOCKS = 40;

const PAGE = 'page:';
export const pageBlockId = (id: PageId): string => `${PAGE}${id}`;
export const pageOfBlock = (id: string): PageId | null =>
  id.startsWith(PAGE) ? id.slice(PAGE.length) : null;
export const partOfBlock = (id: string): HomePart | null => HOME_PARTS.find((part) => part === id) ?? null;

// home as it was saved, or as it starts out. nothing on it at all is a choice like any other
export function readHome(raw: unknown): HomeBlock[] {
  if (!Array.isArray(raw)) return [...HOME_START];
  const blocks: HomeBlock[] = [];
  for (const item of raw as Array<Partial<HomeBlock> | null>) {
    const id = item?.id;
    if (typeof id !== 'string' || (!partOfBlock(id) && !pageOfBlock(id))) continue;
    if (blocks.some((block) => block.id === id)) continue;
    blocks.push({ id, width: HOME_WIDTHS.find((width) => width === item?.width) ?? 'full' });
    if (blocks.length === MAX_BLOCKS) break;
  }
  return blocks;
}

// another vault starts with the same parts, a page is only in the vault it was put on home in
export const homeWithoutPages = (blocks: readonly HomeBlock[]): HomeBlock[] =>
  blocks.filter((block) => partOfBlock(block.id));

export function addHomeBlock(blocks: readonly HomeBlock[], id: string): HomeBlock[] {
  if (blocks.length >= MAX_BLOCKS || blocks.some((block) => block.id === id)) return [...blocks];
  const width = HOME_START.find((block) => block.id === id)?.width ?? 'half';
  // the greeting belongs at the top, anything else goes where it is seen being added
  return id === 'greeting' ? [{ id, width }, ...blocks] : [...blocks, { id, width }];
}

export const removeHomeBlock = (blocks: readonly HomeBlock[], id: string): HomeBlock[] =>
  blocks.filter((block) => block.id !== id);

export const resizeHomeBlock = (blocks: readonly HomeBlock[], id: string, width: HomeWidth): HomeBlock[] =>
  blocks.map((block) => (block.id === id ? { ...block, width } : block));

// a step earlier or later, or dropped beside another block
export function moveHomeBlock(
  blocks: readonly HomeBlock[],
  id: string,
  to: -1 | 1 | { id: string; zone: 'before' | 'after' },
): HomeBlock[] {
  const from = blocks.findIndex((block) => block.id === id);
  if (from < 0) return [...blocks];
  const rest = blocks.filter((block) => block.id !== id);
  let at: number;
  if (typeof to === 'number') at = from + to;
  else {
    const target = rest.findIndex((block) => block.id === to.id);
    if (target < 0) return [...blocks];
    at = to.zone === 'after' ? target + 1 : target;
  }
  rest.splice(Math.max(0, Math.min(rest.length, at)), 0, blocks[from]!);
  return rest;
}

const COLUMNS = 6;
const SPANS: Record<HomeWidth, number> = { full: 6, wide: 4, half: 3, narrow: 2 };

// the blocks that take up the room another one in their row leaves by having nothing to show, such as the tasks
// once all of them are done. a row that was set up with a gap keeps it
export function blocksFillingIn(blocks: readonly HomeBlock[], shows: (id: string) => boolean): Set<string> {
  const filling = new Set<string>();
  let row: HomeBlock[] = [];
  const finish = () => {
    if (row.some((block) => !shows(block.id))) for (const block of row) filling.add(block.id);
    row = [];
  };
  for (const block of blocks) {
    const used = row.reduce((sum, other) => sum + SPANS[other.width], 0);
    if (used + SPANS[block.width] > COLUMNS) finish();
    row.push(block);
  }
  finish();
  return filling;
}
