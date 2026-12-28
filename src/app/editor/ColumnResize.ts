import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { columnWidth } from '../../core/markdown/serialize';
import { t } from '../i18n';
import { columnAt } from './ColumnGrip';
import { drawnScale } from './pagePlace';

// the narrowest a column can be dragged to, in pixels, unless the two columns are narrower together
const MIN_WIDTH = 80;

// each column's share of its row, 1 being an even share, also for a column that was never resized
export function columnShares(columns: PMNode): number[] {
  const shares: number[] = [];
  columns.forEach((column) => shares.push(columnWidth(column.attrs.width) ?? 1));
  return shares;
}

// gives the columns of the row at a position their shares, an even share kept as none so a row dragged back
// to even writes the file as it was. no shares at all makes every column even again
export function setColumnShares(tr: Transaction, at: number, shares: number[] | null): Transaction {
  const columns = tr.doc.nodeAt(at);
  if (columns?.type.name !== 'columns') return tr;
  columns.forEach((column, offset, index) => {
    const width = shares ? columnWidth(shares[index]) : null;
    if (column.attrs.width !== width)
      tr.setNodeMarkup(at + 1 + offset, undefined, { ...column.attrs, width });
  });
  return tr;
}

// the shares once the line between a column and the next one moved by dx pixels: the two share out the room
// they had together and the other columns keep theirs
export function resizedShares(shares: number[], index: number, widths: number[], dx: number): number[] {
  const left = widths[index] ?? 0;
  const right = widths[index + 1] ?? 0;
  const total = left + right;
  if (total <= 0) return shares;
  const min = Math.min(MIN_WIDTH, total / 4);
  const width = Math.min(total - min, Math.max(min, left + dx));
  const pair = (shares[index] ?? 1) + (shares[index + 1] ?? 1);
  const next = [...shares];
  next[index] = (pair * width) / total;
  next[index + 1] = pair - next[index]!;
  return next;
}

// while a line is dragged the columns follow it from decorations alone, so nothing is saved or undone until
// the line is let go
type Preview = { at: number; shares: number[] } | null;
const key = new PluginKey<Preview>('columnResize');

function previewDecorations(doc: PMNode, preview: Preview): DecorationSet {
  const columns = preview ? doc.nodeAt(preview.at) : null;
  if (!preview || columns?.type.name !== 'columns') return DecorationSet.empty;
  const decorations: Decoration[] = [];
  columns.forEach((column, offset, index) => {
    const from = preview.at + 1 + offset;
    // a variable of its own, taking the preview away must leave the column's own width in place
    decorations.push(
      Decoration.node(from, from + column.nodeSize, {
        style: `--column-preview: ${preview.shares[index] ?? 1}`,
      }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

function columnsOf(row: Element): HTMLElement[] {
  return Array.from(row.children).filter(
    (item): item is HTMLElement => item instanceof HTMLElement && item.hasAttribute('data-column'),
  );
}

// a line in the gap between two columns side by side, under the pointer. dragging it gives one column more
// of the row and the other less, the way notion has it, and a double click shares the row out evenly again
function resizePlugin() {
  return new Plugin<Preview>({
    key,
    state: {
      init: () => null,
      apply: (tr, value) => {
        const meta = tr.getMeta(key) as Preview | undefined;
        if (meta !== undefined) return meta;
        // the page changed under a drag, from another window or a sync: the drag lets go of what it had
        return tr.docChanged ? null : value;
      },
    },
    props: {
      decorations: (state) => previewDecorations(state.doc, key.getState(state) ?? null),
    },
    view(view: EditorView) {
      const host = view.dom.parentElement;
      const divider = document.createElement('div');
      divider.className = 'column-divider';
      divider.setAttribute('role', 'separator');
      divider.setAttribute('aria-orientation', 'vertical');
      divider.setAttribute('aria-label', t('editor.resizeColumns'));
      divider.title = t('editor.resizeColumns');
      // right after the page's text and ahead of the handles, so the handle of a block in the next column,
      // drawn over the gap, stays on top
      if (host) view.dom.after(divider);
      let hovered: { row: HTMLElement; index: number } | null = null;
      let drag: {
        at: number;
        index: number;
        startX: number;
        widths: number[];
        shares: number[];
        current: number[];
      } | null = null;

      const place = () => {
        if (!hovered || !host) return;
        const columns = columnsOf(hovered.row);
        const left = columns[hovered.index]?.getBoundingClientRect();
        const right = columns[hovered.index + 1]?.getBoundingClientRect();
        if (!left || !right) return;
        const hostBox = host.getBoundingClientRect();
        const row = hovered.row.getBoundingClientRect();
        const width = divider.offsetWidth || 16;
        const scale = drawnScale(host);
        divider.style.left = `${((left.right + right.left) / 2 - hostBox.left) / scale - width / 2}px`;
        divider.style.top = `${(row.top - hostBox.top) / scale}px`;
        divider.style.height = `${row.height / scale}px`;
        divider.classList.add('is-visible');
      };
      // whether the pointer left the page's text, a drag let go out there leaves no line behind
      let outside = false;
      const hide = () => {
        if (drag) return;
        divider.classList.remove('is-visible');
        hovered = null;
      };
      const onLeave = () => {
        outside = true;
        hide();
      };
      // the gap the pointer is in, between two columns that sit side by side rather than stacked in a narrow
      // pane
      const gapAt = (event: MouseEvent): { row: HTMLElement; index: number } | null => {
        const row = (event.target as Element | null)?.closest?.('[data-columns]');
        if (!(row instanceof HTMLElement) || !view.dom.contains(row)) return null;
        const boxes = columnsOf(row).map((column) => column.getBoundingClientRect());
        for (let index = 0; index < boxes.length - 1; index++) {
          const left = boxes[index]!;
          const right = boxes[index + 1]!;
          if (right.left > left.right && event.clientX >= left.right && event.clientX <= right.left)
            return { row, index };
        }
        return null;
      };
      const onMove = (event: MouseEvent) => {
        outside = false;
        if (drag) return;
        if (event.target instanceof Node && divider.contains(event.target)) return;
        // no line while words are picked across the columns with the button held, it would come between the
        // pointer and the text and the picked words would jump
        if (
          !view.editable ||
          event.buttons !== 0 ||
          document.documentElement.classList.contains('is-dragging-blocks')
        ) {
          hide();
          return;
        }
        hovered = gapAt(event);
        if (hovered) place();
        else hide();
      };

      const onPointerMove = (event: PointerEvent) => {
        if (!drag) return;
        drag.current = resizedShares(drag.shares, drag.index, drag.widths, event.clientX - drag.startX);
        view.dispatch(view.state.tr.setMeta(key, { at: drag.at, shares: drag.current }));
        place();
      };
      const stop = () => {
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', cancel, true);
        window.removeEventListener('keydown', onKeyDown, true);
        document.documentElement.classList.remove('is-resizing-columns');
        divider.classList.remove('is-active');
      };
      const finish = (keep: boolean) => {
        if (!drag) return;
        const state = drag;
        drag = null;
        stop();
        const tr = view.state.tr.setMeta(key, null);
        // one step for the whole drag, saved and undone as one
        const moved = state.current.some((share, index) => share !== state.shares[index]);
        if (keep && moved) setColumnShares(tr, state.at, state.current);
        view.dispatch(tr);
        if (hovered?.row.isConnected && !outside) place();
        else hide();
      };
      const onPointerUp = () => finish(true);
      const cancel = () => finish(false);
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      };
      // the row under the divider and where it starts in the page
      const rowAt = () => {
        if (!hovered) return null;
        const columns = columnsOf(hovered.row);
        const first = columns[0];
        if (!first) return null;
        const found = columnAt(view.state, view.posAtDOM(first, 0) - 1);
        if (!found || found.columns.childCount !== columns.length) return null;
        return { at: found.at, node: found.columns, elements: columns };
      };
      const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0 || !view.editable) return;
        const row = rowAt();
        if (!row || !hovered) return;
        event.preventDefault();
        const shares = columnShares(row.node);
        drag = {
          at: row.at,
          index: hovered.index,
          startX: event.clientX,
          widths: row.elements.map((column) => column.getBoundingClientRect().width),
          shares,
          current: shares,
        };
        view.dispatch(view.state.tr.setMeta(key, { at: row.at, shares }));
        document.documentElement.classList.add('is-resizing-columns');
        divider.classList.add('is-active');
        window.addEventListener('pointermove', onPointerMove, true);
        window.addEventListener('pointerup', onPointerUp, true);
        window.addEventListener('pointercancel', cancel, true);
        window.addEventListener('keydown', onKeyDown, true);
      };
      const onDoubleClick = (event: MouseEvent) => {
        const row = rowAt();
        if (!row || !view.editable) return;
        event.preventDefault();
        const tr = setColumnShares(view.state.tr, row.at, null);
        if (tr.docChanged) view.dispatch(tr);
        place();
      };

      host?.addEventListener('mousemove', onMove);
      host?.addEventListener('mouseleave', onLeave);
      divider.addEventListener('pointerdown', onPointerDown);
      divider.addEventListener('dblclick', onDoubleClick);
      return {
        update() {
          // the preview is gone once the page changed under the drag, the drag ends with nothing kept
          if (drag && !key.getState(view.state)) {
            drag = null;
            stop();
          }
          if (hovered && !hovered.row.isConnected) hide();
        },
        destroy() {
          host?.removeEventListener('mousemove', onMove);
          host?.removeEventListener('mouseleave', onLeave);
          stop();
          drag = null;
          divider.remove();
        },
      };
    },
  });
}

export const ColumnResize = Extension.create({
  name: 'columnResize',
  addProseMirrorPlugins() {
    return [resizePlugin()];
  },
});
