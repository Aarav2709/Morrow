import { Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';

// pictures and files in a list. an item starts with a line of words, so a picture is never an item by itself, it
// goes under the words of one

const LIST_ITEMS = new Set(['listItem', 'taskItem']);

// pictures and files pasted, or dropped, on a line of an item, null when the place is not in a list. they go under
// the line, or between its words when the cursor is among them, with no empty line after them. an item that is
// still empty gives them to the item above it, or to the one it is nested in, and goes itself
export function mediaInList(
  state: EditorState,
  pos: number,
  media: PMNode[],
  dropped = false,
): Transaction | null {
  const $pos = state.doc.resolve(pos);
  const { parent } = $pos;
  if ($pos.depth < 3 || !parent.isTextblock) return null;
  const item = $pos.node(-1);
  if (!LIST_ITEMS.has(item.type.name)) return null;
  const { tr } = state;
  const size = media.reduce((sum, node) => sum + node.nodeSize, 0);
  if (item.childCount > 1 || parent.content.size > 0) {
    // an empty line under the item's words is what they were pasted for, so they take its place
    if (parent.content.size === 0 && $pos.index(-1) > 0) {
      tr.replaceWith($pos.before(), $pos.after(), media);
      return tr.setSelection(Selection.near(tr.doc.resolve($pos.before()), -1));
    }
    if (dropped || $pos.parentOffset === 0 || $pos.parentOffset === parent.content.size)
      return tr.insert($pos.after(), media);
    tr.split(pos).insert(pos + 1, media);
    return tr.setSelection(TextSelection.create(tr.doc, pos + size + 2));
  }
  const list = $pos.node(-2);
  const [from, to] = [$pos.before(-1), $pos.after(-1)];
  if ($pos.index(-2) > 0) {
    const above = list.child($pos.index(-2) - 1);
    tr.delete(from, to).insert(from - 1, media);
    return tr.setSelection(TextSelection.create(tr.doc, from - above.nodeSize + above.firstChild!.nodeSize));
  }
  const start = $pos.before(-2);
  const alone = list.childCount === 1;
  const outer = $pos.node(-3);
  const nested = LIST_ITEMS.has(outer.type.name);
  if (alone) tr.delete(start, $pos.after(-2));
  else tr.delete(from, to);
  // with no words above them in the list, an empty line under them takes the cursor as it does on the page
  tr.insert(start, alone && !nested ? [...media, parent.type.create()] : media);
  return tr.setSelection(
    nested
      ? TextSelection.create(tr.doc, $pos.before(-3) + outer.firstChild!.nodeSize)
      : Selection.near(tr.doc.resolve(start + size), 1),
  );
}

// enter at the end of an item's words, with pictures or files under them, starts the next item below those. they
// would otherwise go along to the new one
export function itemAfterMedia(state: EditorState): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth < 3 || !$from.parent.isTextblock) return null;
  const item = $from.node(-1);
  if (!LIST_ITEMS.has(item.type.name) || $from.index(-1) > 0) return null;
  if ($from.parentOffset < $from.parent.content.size) return null;
  if (!item.children.some((child) => child.isAtom)) return null;
  const after = $from.after(-1);
  const next = item.type.create(
    item.type.name === 'taskItem' ? { checked: false } : null,
    $from.parent.type.create(),
  );
  const tr = state.tr.insert(after, next);
  return tr.setSelection(TextSelection.create(tr.doc, after + 2)).scrollIntoView();
}
