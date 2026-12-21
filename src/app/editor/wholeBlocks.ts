import { Fragment, Slice } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

// whole blocks side by side, from the start of the first to the end of the last
export interface BlockRange {
  from: number;
  to: number;
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

// the range, or the whole list when it takes in every item of one. a list with all its items gone is given an
// empty one otherwise
export function wholeList(doc: PMNode, range: BlockRange): BlockRange {
  const $from = doc.resolve(range.from);
  if (!LISTS.has($from.parent.type.name) || range.from !== $from.start() || range.to !== $from.end())
    return range;
  return { from: $from.before(), to: $from.after() };
}

export interface PlacedBlock {
  node: PMNode;
  parent: PMNode;
}

export function blocksOf(doc: PMNode, { from, to }: BlockRange): PlacedBlock[] {
  const blocks: PlacedBlock[] = [];
  const { parent } = doc.resolve(from);
  doc.nodesBetween(from, to, (node, pos) => {
    if (pos < from) return true;
    if (pos + node.nodeSize <= to) blocks.push({ node, parent });
    return false;
  });
  return blocks;
}

// blocks as they can stand on their own: items of a list are in a list of its kind, those next to each other
// in the same one, and a column is the blocks in it
export function standalone(blocks: PlacedBlock[]): PMNode[] {
  const made: PMNode[] = [];
  for (const { node, parent } of blocks) {
    if (!LISTS.has(parent.type.name)) {
      if (node.type.name === 'column') made.push(...node.children);
      else made.push(node);
      continue;
    }
    const last = made[made.length - 1];
    if (last?.sameMarkup(parent)) made[made.length - 1] = last.copy(last.content.addToEnd(node));
    else made.push(parent.copy(Fragment.from(node)));
  }
  return made;
}

// blocks in the place of others. among the items of a list they go between what is left of it on either side.
// says where the first of them is, everything before that keeps its place
export function replaceBlocks(tr: Transaction, { from, to }: BlockRange, blocks: PMNode[]): number {
  const $from = tr.doc.resolve(from);
  const list = $from.parent;
  if (!LISTS.has(list.type.name)) {
    tr.replaceWith(from, to, blocks);
    return from;
  }
  const start = $from.before();
  const cut = $from.parentOffset;
  const rest = cut + to - from;
  const before = cut > 0 ? list.copy(list.content.cut(0, cut)) : null;
  const after = rest < list.content.size ? list.copy(list.content.cut(rest)) : null;
  tr.replaceWith(start, start + list.nodeSize, [
    ...(before ? [before] : []),
    ...blocks,
    ...(after ? [after] : []),
  ]);
  return start + (before?.nodeSize ?? 0);
}

// ranges in page order, those that touch or are inside one another as one
export function joinBlocks(ranges: BlockRange[]): BlockRange[] {
  const joined: BlockRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = joined[joined.length - 1];
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else joined.push({ ...range });
  }
  return joined;
}

// where each of the blocks in a range starts
export function blockStarts(doc: PMNode, { from, to }: BlockRange): number[] {
  const starts: number[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (pos < from) return true;
    if (pos + node.nodeSize <= to) starts.push(pos);
    return false;
  });
  return starts;
}

// blocks from one place or several as one piece to copy or move. items of lists of one kind stay items, so
// they can go into another list
export function blocksSlice(doc: PMNode, ranges: BlockRange[]): Slice {
  if (ranges.length === 1) return doc.slice(ranges[0]!.from, ranges[0]!.to);
  const blocks = ranges.flatMap((range) => blocksOf(doc, range));
  const kind = blocks[0]!.parent.type;
  const items = LISTS.has(kind.name) && blocks.every(({ parent }) => parent.type === kind);
  return new Slice(Fragment.from(items ? blocks.map(({ node }) => node) : standalone(blocks)), 0, 0);
}
