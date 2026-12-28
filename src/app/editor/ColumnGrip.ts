import { Extension } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { ReplaceAroundStep } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { t } from '../i18n';
import { drawnScale } from './pagePlace';
import { wholeList } from './wholeBlocks';
import type { BlockRange } from './wholeBlocks';

// where the column a position is in sits: the columns block, its position and the column's place in it
export function columnAt(
  state: EditorState,
  pos: number,
): { columns: PMNode; at: number; index: number } | null {
  const $pos = state.doc.resolve(Math.min(pos + 1, state.doc.content.size));
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === 'column' && $pos.node(depth - 1).type.name === 'columns')
      return { columns: $pos.node(depth - 1), at: $pos.before(depth - 1), index: $pos.index(depth - 1) };
  }
  return null;
}

// a column taken out of its place and put back at another, the others keeping their order
export function moveColumn(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
  pos: number,
  to: number,
): boolean {
  const found = columnAt(state, pos);
  if (!found) return false;
  const { columns, at, index } = found;
  const target = Math.max(0, Math.min(columns.childCount - 1, to));
  if (target === index) return false;
  const children: PMNode[] = [];
  columns.forEach((child) => children.push(child));
  const [moved] = children.splice(index, 1);
  children.splice(target, 0, moved!);
  const tr = state.tr.replaceWith(at, at + columns.nodeSize, columns.type.create(columns.attrs, children));
  // the cursor goes along with the column
  let start = at + 1;
  for (let i = 0; i < target; i++) start += children[i]!.nodeSize;
  const selection = TextSelection.findFrom(tr.doc.resolve(start + 1), 1);
  if (selection) tr.setSelection(selection);
  dispatch(tr.scrollIntoView());
  return true;
}

// takes some columns out of the layout at a position. a single column left over is no layout any more, its
// blocks take the layout's place the way notion has it, and with none left the layout goes as a whole.
// prosemirror on its own refills a layout or a column with empty ones, so they could never be removed
function dropColumns(tr: Transaction, at: number, drop: (index: number) => boolean): void {
  const columns = tr.doc.nodeAt(at);
  if (columns?.type.name !== 'columns') return;
  const kept: number[] = [];
  columns.forEach((_column, _offset, index) => {
    if (!drop(index)) kept.push(index);
  });
  if (kept.length === columns.childCount) return;
  if (kept.length === 0) {
    tr.delete(at, at + columns.nodeSize);
    return;
  }
  if (kept.length === 1) {
    let start = at + 1;
    for (let index = 0; index < kept[0]!; index++) start += columns.child(index).nodeSize;
    const end = start + columns.child(kept[0]!).nodeSize;
    // a step around the column's blocks, so the caret and anything else in them keeps its place
    tr.step(new ReplaceAroundStep(at, at + columns.nodeSize, start + 1, end - 1, Slice.empty, 0));
    return;
  }
  // the last first, so the places of the ones before stay the same
  let end = at + columns.nodeSize - 1;
  for (let index = columns.childCount - 1; index >= 0; index--) {
    const size = columns.child(index).nodeSize;
    if (drop(index)) tr.delete(end - size, end);
    end -= size;
  }
}

// deletes whole blocks, picked in the margin or from the block menu. columns taken in whole, all the blocks of
// a column and all the items of a list take the columns or the list away too rather than leaving them behind
// empty
export function removeBlocks(tr: Transaction, start: number, end: number): Transaction {
  const { from, to } = wholeList(tr.doc, { from: start, to: end });
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if ($from.depth > 0 && $from.sameParent($to)) {
    const parent = $from.parent;
    if (parent.type.name === 'columns') {
      const first = $from.index();
      const last = $to.index();
      dropColumns(tr, $from.before(), (index) => index >= first && index < last);
      return tr;
    }
    if (
      parent.type.name === 'column' &&
      $from.node(-1).type.name === 'columns' &&
      from === $from.start() &&
      to === $from.end()
    ) {
      const column = $from.index(-1);
      dropColumns(tr, $from.before(-1), (index) => index === column);
      return tr;
    }
  }
  return tr.delete(from, to);
}

// the last first, so the places of the ones before stay as they are. a layout that opens up into plain blocks
// is the exception
function eachFromEnd(
  tr: Transaction,
  ranges: BlockRange[],
  change: (from: number, to: number) => unknown,
): Transaction {
  const start = tr.steps.length;
  for (const { from, to } of [...ranges].reverse()) {
    const moved = tr.mapping.slice(start);
    change(moved.map(from, 1), moved.map(to, -1));
  }
  return tr;
}

export function removeAll(tr: Transaction, ranges: BlockRange[]): Transaction {
  return eachFromEnd(tr, ranges, (from, to) => removeBlocks(tr, from, to));
}

// blocks taken away to be put somewhere else. a column they were all in stays, empty, for others
export function takeOut(tr: Transaction, ranges: BlockRange[]): Transaction {
  return eachFromEnd(tr, ranges, (from, to) => {
    if (tr.doc.resolve(from).parent.type.name === 'columns') return removeBlocks(tr, from, to);
    const whole = wholeList(tr.doc, { from, to });
    return tr.delete(whole.from, whole.to);
  });
}

// backspace or delete in the empty line that is all a column holds takes the column away, the caret going
// to the end of the column before or the start of the one after. columns keep the caret inside them, so
// prosemirror's own keys did nothing there. an empty heading or code block turns into a line first
function removeEmptyColumn(state: EditorState, dispatch: (tr: Transaction) => void, back: boolean): boolean {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth < 3 || $from.parent.type.name !== 'paragraph' || $from.parent.content.size)
    return false;
  const column = $from.node(-1);
  const columns = $from.node(-2);
  if (column.type.name !== 'column' || column.childCount !== 1 || columns.type.name !== 'columns')
    return false;
  const index = $from.index(-2);
  const before = back ? index > 0 : index === columns.childCount - 1;
  const target = before ? $from.before(-1) - 1 : $from.after(-1) + 1;
  const tr = state.tr;
  dropColumns(tr, $from.before(-2), (other) => other === index);
  const bias = before ? -1 : 1;
  tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(target, bias)), bias));
  dispatch(tr.scrollIntoView());
  return true;
}

// a selection of words that takes in whole columns takes those columns away, and a layout taken in whole
// goes as a whole, where prosemirror only emptied them and left the layout on the page
function deleteSelectedColumns(state: EditorState, dispatch: (tr: Transaction) => void): boolean {
  const { selection, doc } = state;
  if (selection.empty || !(selection instanceof TextSelection)) return false;
  const { from, to } = selection;
  const layouts: Array<{ at: number; node: PMNode; drop: Set<number> }> = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'columns') return !node.isTextblock;
    const drop = new Set<number>();
    node.forEach((column, offset, index) => {
      const start = pos + 1 + offset;
      const end = start + column.nodeSize;
      // where the words of the column start and end, a column of pictures alone is taken in by its edges
      const first = Selection.findFrom(doc.resolve(start + 1), 1, true);
      const last = Selection.findFrom(doc.resolve(end - 1), -1, true);
      const low = first && first.from < end ? first.from : start;
      const high = last && last.to > start ? last.to : end;
      // words picked inside one column, all of them too, are only words, the column stays
      const inside = from > start && to < end;
      if (!inside && from <= low && to >= high) drop.add(index);
    });
    if (drop.size) layouts.push({ at: pos, node, drop });
    return false;
  });
  if (!layouts.length) return false;
  const tr = state.tr;
  if (layouts.every((layout) => layout.drop.size === layout.node.childCount)) {
    // the selection reaches out to the edges of the layouts it starts or ends in
    let start = from;
    let end = to;
    for (const { at, node } of layouts) {
      if (start > at && start < at + node.nodeSize) start = at;
      if (end > at && end < at + node.nodeSize) end = at + node.nodeSize;
    }
    tr.delete(start, end);
  } else {
    // some of the columns of one layout: the words picked in the others are deleted as usual
    if (layouts.length !== 1) return false;
    const { at, node, drop } = layouts[0]!;
    if (from < at || to > at + node.nodeSize) return false;
    let end = at + node.nodeSize - 1;
    for (let index = node.childCount - 1; index >= 0; index--) {
      const size = node.child(index).nodeSize;
      const start = end - size;
      const low = Math.max(from, start + 1);
      const high = Math.min(to, end - 1);
      if (!drop.has(index) && low < high) tr.delete(low, high);
      end = start;
    }
    dropColumns(tr, at, (index) => drop.has(index));
  }
  tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(from, -1)), -1));
  dispatch(tr.scrollIntoView());
  return true;
}

// backspace and delete take columns away once nothing is left in them
export const ColumnKeys = Extension.create({
  name: 'columnKeys',
  // ahead of tiptap's own keys, which cannot get out of a column
  priority: 1000,
  addKeyboardShortcuts() {
    const key = (back: boolean) => () => {
      const { state, view } = this.editor;
      return deleteSelectedColumns(state, view.dispatch) || removeEmptyColumn(state, view.dispatch, back);
    };
    return { Backspace: key(true), 'Shift-Backspace': key(true), Delete: key(false) };
  },
});

const GRIP = `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="5" r="1.2"/><circle cx="7" cy="5" r="1.2"/><circle cx="11" cy="5" r="1.2"/><circle cx="3" cy="9" r="1.2"/><circle cx="7" cy="9" r="1.2"/><circle cx="11" cy="9" r="1.2"/></g></svg>`;

// a grip on top of the column under the pointer. dragging it left or right puts the column in another
// place among the others, a line shows where
function gripPlugin() {
  return new Plugin({
    key: new PluginKey('columnGrip'),
    view(view: EditorView) {
      const host = view.dom.parentElement;
      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'column-grip';
      grip.tabIndex = -1;
      grip.setAttribute('aria-label', t('editor.dragColumn'));
      grip.title = t('editor.dragColumn');
      grip.innerHTML = GRIP;
      host?.appendChild(grip);
      let column: HTMLElement | null = null;
      let drag: { from: number; target: number; columns: HTMLElement[] } | null = null;

      const place = () => {
        if (!column || !host) return;
        const box = column.getBoundingClientRect();
        const hostBox = host.getBoundingClientRect();
        const scale = drawnScale(host);
        grip.style.left = `${(box.left + box.width / 2 - hostBox.left) / scale - 11}px`;
        grip.style.top = `${(box.top - hostBox.top) / scale - 16}px`;
        grip.classList.add('is-visible');
      };
      const hide = () => {
        if (drag) return;
        grip.classList.remove('is-visible');
        column = null;
      };
      const onMove = (event: MouseEvent) => {
        if (!view.editable || drag) return;
        if (event.target instanceof Node && grip.contains(event.target)) return;
        // no grip to move a column while the columns are being resized
        if (document.documentElement.classList.contains('is-resizing-columns')) return;
        const found = (event.target as Element | null)?.closest?.('.column');
        if (found instanceof HTMLElement && view.dom.contains(found)) {
          column = found;
          place();
        } else hide();
      };
      const clearMarks = () =>
        drag?.columns.forEach((item) =>
          item.classList.remove('is-column-drop-before', 'is-column-drop-after'),
        );
      const onPointerMove = (event: PointerEvent) => {
        if (!drag) return;
        clearMarks();
        let target = drag.columns.length - 1;
        for (let index = 0; index < drag.columns.length; index++) {
          const box = drag.columns[index]!.getBoundingClientRect();
          if (event.clientX < box.left + box.width / 2) {
            target = index;
            break;
          }
        }
        drag.target = target;
        const mark = drag.columns[target]!;
        mark.classList.add(
          event.clientX < mark.getBoundingClientRect().left + mark.getBoundingClientRect().width / 2
            ? 'is-column-drop-before'
            : 'is-column-drop-after',
        );
      };
      const finish = (event: PointerEvent) => {
        if (!drag) return;
        const state = drag;
        clearMarks();
        drag = null;
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', finish, true);
        document.documentElement.classList.remove('is-dragging-blocks');
        const box = state.columns[state.target]!.getBoundingClientRect();
        const before = event.clientX < box.left + box.width / 2;
        // the place among the others once the column is taken out of its own
        let to = before ? state.target : state.target + 1;
        if (to > state.from) to -= 1;
        const first = column ? view.posAtDOM(column, 0) : null;
        if (first !== null && to !== state.from) moveColumn(view.state, view.dispatch, first - 1, to);
        hide();
      };
      const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0 || !column) return;
        event.preventDefault();
        const columns = Array.from(column.parentElement?.children ?? []).filter(
          (item): item is HTMLElement => item instanceof HTMLElement && item.classList.contains('column'),
        );
        drag = { from: columns.indexOf(column), target: columns.indexOf(column), columns };
        document.documentElement.classList.add('is-dragging-blocks');
        window.addEventListener('pointermove', onPointerMove, true);
        window.addEventListener('pointerup', finish, true);
      };
      host?.addEventListener('mousemove', onMove);
      host?.addEventListener('mouseleave', hide);
      grip.addEventListener('pointerdown', onPointerDown);
      return {
        update() {
          if (column && !column.isConnected) hide();
        },
        destroy() {
          host?.removeEventListener('mousemove', onMove);
          host?.removeEventListener('mouseleave', hide);
          window.removeEventListener('pointermove', onPointerMove, true);
          window.removeEventListener('pointerup', finish, true);
          grip.remove();
        },
      };
    },
  });
}

export const ColumnGrip = Extension.create({
  name: 'columnGrip',
  addProseMirrorPlugins() {
    return [gripPlugin()];
  },
});
