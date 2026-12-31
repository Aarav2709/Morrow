import type { Editor } from '@tiptap/core';
import { createTable } from '@tiptap/extension-table';
import type { Node as PmNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';

// where a new block should go, from the cursor when no block was named. a block is named by its own start
function selectedBlock(editor: Editor): number | null {
  const { selection } = editor.state;
  if (selection instanceof NodeSelection) return selection.from;
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).isBlock) return $from.before(depth);
  }
  return null;
}

// adds a block in place of an empty line, or right after the block (or the list or quote holding it) beside
// words. `cursor` is where inside the placed block the caret belongs. returns where the block went
function placeBlock(editor: Editor, block: PmNode, blockPos: number | undefined, cursor: number): number | null {
  const { state, view } = editor;
  const { doc } = state;
  const start = blockPos ?? selectedBlock(editor);
  if (start === null || start < 0 || start >= doc.content.size) return null;
  const node = doc.nodeAt(start);
  if (!node) return null;
  const $at = doc.resolve(start);
  // a markdown table cell only holds words, so a block started in one goes after the whole table
  for (let depth = $at.depth; depth > 0; depth--) {
    if ($at.node(depth).type.name !== 'table') continue;
    const at = $at.after(depth);
    const parent = $at.node(depth - 1);
    const index = $at.index(depth - 1) + 1;
    if (!parent.canReplaceWith(index, index, block.type)) return null;
    const tr = state.tr.insert(at, block);
    const selection = TextSelection.near(tr.doc.resolve(Math.min(at + cursor, tr.doc.content.size)), 1);
    tr.setSelection(selection).scrollIntoView();
    view.dispatch(tr);
    view.focus();
    return at;
  }
  const parent = $at.parent;
  const index = $at.index();
  let tr = state.tr;
  let at: number;

  if (node.isTextblock && node.content.size === 0 && parent.canReplaceWith(index, index + 1, block.type)) {
    tr = tr.replaceWith(start, start + node.nodeSize, block);
    at = start;
  } else {
    let current = node;
    let currentStart = start;
    let inside = $at;
    let container = parent;
    let atIndex = index;
    while (!container.canReplaceWith(atIndex + 1, atIndex + 1, block.type)) {
      if (inside.depth === 0) return null;
      current = container;
      currentStart = inside.before();
      inside = doc.resolve(currentStart);
      container = inside.parent;
      atIndex = inside.index();
    }
    at = currentStart + current.nodeSize;
    tr = tr.insert(at, block);
  }

  const selection = TextSelection.near(tr.doc.resolve(Math.min(at + cursor, tr.doc.content.size)), 1);
  tr.setSelection(selection).scrollIntoView();
  view.dispatch(tr);
  view.focus();
  return at;
}

// a new empty table with a header row, its caret in the first header cell
export function insertTable(editor: Editor, blockPos?: number, rows = 3, cols = 3): number | null {
  const table = createTable(editor.schema, rows, cols, true);
  return table ? placeBlock(editor, table, blockPos, 4) : null;
}

// a new checklist with one empty item, its caret in that item
export function insertTask(editor: Editor, blockPos?: number): number | null {
  const { taskList, taskItem, paragraph } = editor.schema.nodes;
  if (!taskList || !taskItem || !paragraph) return null;
  const list = taskList.create(null, [taskItem.create({ checked: false }, [paragraph.create()])]);
  return placeBlock(editor, list, blockPos, 3);
}
