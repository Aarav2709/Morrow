import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { Slice } from '@tiptap/pm/model';
import { AllSelection, NodeSelection, Selection, SelectionRange, TextSelection } from '@tiptap/pm/state';
import type { EditorState, SelectionBookmark, Transaction } from '@tiptap/pm/state';
import type { Mappable } from '@tiptap/pm/transform';
import { removeAll } from './ColumnGrip';
import { blocksSlice, joinBlocks } from './wholeBlocks';
import type { BlockRange } from './wholeBlocks';

// whole blocks picked on the page, side by side or in several places. it is the editor's own selection, so
// what is done to selected text, copying it, typing or pasting over it, making it bold, is done to all of them
export class BlocksSelection extends Selection {
  constructor(
    doc: PMNode,
    readonly blocks: BlockRange[],
  ) {
    const ranges = blocks.map(({ from, to }) => new SelectionRange(doc.resolve(from), doc.resolve(to)));
    // the web view's selection, which isn't shown, stays within the blocks picked last. spread from the first
    // to the last it would take in the ones between them
    const last = ranges[ranges.length - 1]!;
    super(last.$from, last.$to, ranges);
  }

  map(doc: PMNode, mapping: Mappable): Selection {
    return pick(doc, mapped(this.blocks, mapping)) ?? Selection.near(doc.resolve(mapping.map(this.from)));
  }

  eq(other: Selection): boolean {
    return other instanceof BlocksSelection && sameBlocks(other.blocks, this.blocks);
  }

  override content(): Slice {
    return blocksSlice(this.$anchor.doc, this.blocks);
  }

  override replace(tr: Transaction, content = Slice.empty): void {
    if (content.size > 0) {
      super.replace(tr, content);
      return;
    }
    removeAll(tr, this.blocks);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(this.from, tr.doc.content.size))));
  }

  // undoing what was done to picked blocks picks them again
  override getBookmark(): SelectionBookmark {
    return bookmark(this.blocks);
  }

  toJSON(): unknown {
    return { type: 'blocks', blocks: this.blocks };
  }
}
BlocksSelection.prototype.visible = false;

const bookmark = (blocks: BlockRange[]): SelectionBookmark => ({
  map: (mapping) => bookmark(mapped(blocks, mapping)),
  resolve: (doc) =>
    pick(doc, blocks) ?? Selection.near(doc.resolve(Math.min(blocks[0]!.from, doc.content.size))),
});

const mapped = (blocks: BlockRange[], mapping: Mappable): BlockRange[] =>
  blocks.map(({ from, to }) => ({ from: mapping.map(from, 1), to: mapping.map(to, -1) }));

export const sameBlocks = (a: BlockRange[], b: BlockRange[]): boolean =>
  a.length === b.length && a.every(({ from, to }, index) => from === b[index]!.from && to === b[index]!.to);

// a selection of those of the blocks that are there, null when none is
export function pick(doc: PMNode, blocks: BlockRange[]): BlocksSelection | null {
  const there = blocks.filter(({ from, to }) => {
    if (from < 0 || from >= to || to > doc.content.size) return false;
    const $from = doc.resolve(from);
    return !$from.parent.inlineContent && $from.sameParent(doc.resolve(to));
  });
  return there.length ? new BlocksSelection(doc, joinBlocks(there)) : null;
}

// the whole blocks that are picked, in page order. none when words or nothing is
export function selectedBlocks(state: EditorState): BlockRange[] {
  return state.selection instanceof BlocksSelection ? state.selection.blocks : [];
}

// the blocks from one to another, given where they start, at the depth they share: items of a list, lines in
// a toggle or a column, or blocks on the page
export function blocksBetween(doc: PMNode, one: number, other: number): BlockRange {
  const $first = doc.resolve(Math.min(one, other));
  const $last = doc.resolve(Math.max(one, other));
  const depth = $first.sharedDepth($last.pos);
  const from = $first.depth > depth ? $first.before(depth + 1) : $first.pos;
  const to = $last.depth > depth ? $last.after(depth + 1) : $last.pos + ($last.nodeAfter?.nodeSize ?? 0);
  // every column of a row is the row
  const row = $first.node(depth);
  if (row.type.name === 'columns' && from === $first.start(depth) && to === $first.end(depth))
    return { from: $first.before(depth), to: $first.after(depth) };
  return { from, to };
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const ITEMS = new Set(['listItem', 'taskItem']);

// where the block around a place in the text starts, the innermost one with a handle of its own
function blockAround($pos: ResolvedPos): number {
  let depth = 1;
  while (depth < $pos.depth) {
    const { name } = $pos.node(depth).type;
    const inside = $pos.node(depth + 1).type.name;
    if (LISTS.has(name) || (ITEMS.has(name) && $pos.index(depth) > 0)) depth += 1;
    else if ((inside === 'detailsContent' || inside === 'column') && $pos.depth > depth + 1) depth += 2;
    else break;
  }
  return $pos.before(depth);
}

// what was selected as blocks, for picking more of them: words count as the blocks they are in
export function selectionAsBlocks({ selection, doc }: EditorState, words: BlockRange[]): BlockRange[] {
  if (selection instanceof BlocksSelection) return selection.blocks;
  if (selection instanceof AllSelection) return [{ from: 0, to: doc.content.size }];
  if (selection instanceof NodeSelection && selection.node.isBlock)
    return [{ from: selection.from, to: selection.to }];
  if (!(selection instanceof TextSelection)) return [];
  return joinBlocks(
    words.map(({ from, to }) =>
      blocksBetween(doc, blockAround(doc.resolve(from)), blockAround(doc.resolve(to))),
    ),
  );
}

// picked blocks and one more, or without it when it was among them. a line in a toggle that is picked whole
// lets go of the toggle
export function withOrWithout(doc: PMNode, blocks: BlockRange[], pos: number): BlockRange[] {
  const held = blocks.find(({ from, to }) => pos >= from && pos < to);
  if (!held) return joinBlocks([...blocks, blocksBetween(doc, pos, pos)]);
  const { from, to } = blocksBetween(doc, pos, pos);
  const $pos = doc.resolve(pos);
  const depth = doc.resolve(held.from).depth;
  const start = $pos.depth > depth ? $pos.before(depth + 1) : from;
  const end = $pos.depth > depth ? $pos.after(depth + 1) : to;
  return blocks.flatMap((block) =>
    block === held
      ? [
          { from: held.from, to: start },
          { from: end, to: held.to },
        ].filter((part) => part.from < part.to)
      : [block],
  );
}
