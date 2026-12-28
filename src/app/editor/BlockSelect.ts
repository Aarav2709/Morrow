import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { isMac } from '../platform/desktop';
import { blockAt } from './blockAt';
import {
  BlocksSelection,
  blocksBetween,
  pick,
  sameBlocks,
  selectedBlocks,
  selectionAsBlocks,
  withOrWithout,
} from './BlocksSelection';
import { allPieces } from './MultiSelect';
import { PAGE_SCROLLER } from './pagePlace';
import { blockStarts, joinBlocks } from './wholeBlocks';
import type { BlockRange } from './wholeBlocks';

// the key that picks more on top of what is picked, cmd on a mac
export const withModifier = (event: MouseEvent): boolean => (isMac ? event.metaKey : event.ctrlKey);

// picks these blocks in place of what was selected, or none of them, with the cursor where they were
export function selectBlocks(view: EditorView, blocks: BlockRange[]): void {
  const { tr, doc, selection } = view.state;
  view.dispatch(tr.setSelection(pick(doc, blocks) ?? Selection.near(selection.$head, -1)));
}

export function clearBlockSelection(editor: Editor): void {
  if (selectedBlocks(editor.state).length) selectBlocks(editor.view, []);
}

// what is selected before more blocks are picked, words as the blocks they are in
interface Before {
  blocks: BlockRange[];
  // blocks rather than words
  whole: boolean;
}

const before = (state: EditorState): Before => ({
  blocks: selectionAsBlocks(state, allPieces(state)),
  whole: selectedBlocks(state).length > 0,
});

// a click on a block with ctrl held picks it along with what is selected, or lets go of it when it is picked
export function pickAlso(view: EditorView, pos: number, { blocks, whole } = before(view.state)): void {
  const { doc } = view.state;
  selectBlocks(
    view,
    whole ? withOrWithout(doc, blocks, pos) : joinBlocks([...blocks, blocksBetween(doc, pos, pos)]),
  );
}

interface Band {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// blocks that hold other blocks, which a drag can reach inside to pick some of them
const CONTAINERS = new Set([
  'bulletList',
  'orderedList',
  'taskList',
  'listItem',
  'taskItem',
  'details',
  'detailsContent',
  'columns',
  'column',
  'tabs',
  'tab',
  'blockquote',
  'callout',
]);
// a callout, quote or row of columns is picked whole once the drag takes in all of it, so the layout itself
// can be deleted rather than only what is in its columns
const BOXES = new Set(['blockquote', 'callout', 'columns']);
// a list item or toggle is picked whole once the drag takes in its first line, its title
const LED_BY_FIRST = new Set(['listItem', 'taskItem', 'details']);

function crosses(view: EditorView, pos: number, band: Band): boolean {
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return false;
  const rect = dom.getBoundingClientRect();
  // thin blocks like dividers get a few pixels of slack so they can be caught, others have to be crossed
  const slack = rect.height < 8 ? 6 : -2;
  return (
    rect.bottom + slack >= band.top &&
    rect.top - slack <= band.bottom &&
    rect.right >= band.left &&
    rect.left <= band.right
  );
}

// the blocks a box drawn from the margin passes over. while it passes over one block that holds others it
// reaches inside, so items of a list, lines in a toggle and blocks in a column can be picked on their own
export function blocksIn(view: EditorView, band: Band): BlockRange | null {
  const { doc } = view.state;
  let parent = doc;
  let parentPos = -1;
  for (;;) {
    const hits: Array<{ pos: number; size: number; index: number; node: typeof parent }> = [];
    parent.forEach((child, offset, index) => {
      const pos = parentPos + 1 + offset;
      if (crosses(view, pos, band)) hits.push({ pos, size: child.nodeSize, index, node: child });
    });
    const first = hits[0];
    const last = hits[hits.length - 1];
    if (!first || !last) return null;
    const whole =
      parent !== doc &&
      ((LED_BY_FIRST.has(parent.type.name) && first.index === 0) ||
        (BOXES.has(parent.type.name) && hits.length === parent.childCount));
    if (whole) return { from: parentPos, to: parentPos + parent.nodeSize };
    if (hits.length === 1 && CONTAINERS.has(first.node.type.name)) {
      parent = first.node;
      parentPos = first.pos;
      continue;
    }
    return { from: first.pos, to: last.pos + last.size };
  }
}

// things in the margin that keep their own clicks
const OWN_CLICKS = 'button, a, input, textarea, select, label, .block-handle, .page-outline, .page-icon-row';

// near the top or bottom of the page it keeps scrolling, so long stretches can be picked
const edgeSpeed = (scroller: Element, y: number): number => {
  const { top, bottom } = scroller.getBoundingClientRect();
  return y < top + 40 ? -12 : y > bottom - 40 ? 12 : 0;
};

function marginDrag(view: EditorView) {
  const onDown = (event: MouseEvent) => {
    if (event.button !== 0 || !view.editable || !(event.target instanceof Element)) return;
    const scroller = view.dom.closest(PAGE_SCROLLER);
    if (!scroller?.contains(event.target) || event.target.closest(OWN_CLICKS)) return;
    if (view.dom.contains(event.target)) return;
    const content = view.dom.getBoundingClientRect();
    // only beside the text, not above the title or below the last line
    if (event.clientX >= content.left && event.clientX <= content.right) return;
    if (event.clientY < content.top || event.clientY > content.bottom) return;
    event.preventDefault();
    const more = withModifier(event);
    const had = more ? before(view.state).blocks : [];
    const startY = event.clientY + scroller.scrollTop;
    const startX = event.clientX;
    let lastY = event.clientY;
    let lastX = event.clientX;
    let frame = 0;
    // moves are taken once a frame, measuring every block on each move of the mouse made the box lag
    let moved = false;
    let dragged = false;
    // a video's player would take the mouse's moves for itself while the box passes over it
    document.documentElement.classList.add('is-picking-blocks');
    // the box being drawn, so it is clear what the drag takes in
    const box = document.createElement('div');
    box.className = 'block-select-box';
    const update = () => {
      const top = Math.min(startY, lastY + scroller.scrollTop) - scroller.scrollTop;
      const bottom = Math.max(startY, lastY + scroller.scrollTop) - scroller.scrollTop;
      const left = Math.min(startX, lastX);
      const right = Math.max(startX, lastX);
      Object.assign(box.style, {
        top: `${top}px`,
        left: `${left}px`,
        width: `${right - left}px`,
        height: `${bottom - top}px`,
      });
      if (!box.isConnected) document.body.append(box);
      const content = view.dom.getBoundingClientRect();
      // a box kept in the margin takes in the whole width of the page, one reaching into the text only
      // what it covers, so it can pick blocks in one column
      const across = right < content.left || left > content.right;
      const range = blocksIn(view, {
        top,
        bottom,
        left: across ? content.left : left,
        right: across ? content.right : right,
      });
      const blocks = range && joinBlocks([...had, range]);
      if (blocks && !sameBlocks(blocks, selectedBlocks(view.state))) selectBlocks(view, blocks);
    };
    const scroll = () => {
      const speed = edgeSpeed(scroller, lastY);
      if (speed) scroller.scrollTop += speed;
      if (speed || moved) update();
      moved = false;
      frame = requestAnimationFrame(scroll);
    };
    const onMove = (move: MouseEvent) => {
      lastY = move.clientY;
      lastX = move.clientX;
      if (Math.abs(lastY + scroller.scrollTop - startY) > 4 || dragged) moved = dragged = true;
    };
    const onUp = () => {
      cancelAnimationFrame(frame);
      if (moved) update();
      document.documentElement.classList.remove('is-picking-blocks');
      box.remove();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      // a click beside a block with ctrl is a click on it
      const beside = more && !dragged ? blockAt(view, content.left + 1, startY - scroller.scrollTop) : null;
      if (beside) pickAlso(view, beside.pos);
      if (selectedBlocks(view.state).length) view.focus();
    };
    if (!more && selectedBlocks(view.state).length) selectBlocks(view, []);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    frame = requestAnimationFrame(scroll);
  };
  document.addEventListener('mousedown', onDown);
  return { destroy: () => document.removeEventListener('mousedown', onDown) };
}

// a press of the mouse in the text with ctrl held
interface Press {
  view: EditorView;
  x: number;
  y: number;
  // the block it went down on, and what was selected by then
  start: number;
  had: Before;
  // whole blocks are being picked. words are as long as it stays in the block it went down on
  picking: boolean;
}

// a click on one of these with ctrl is theirs, it opens a link or a tag for example
const OPENS = 'a, button, input, textarea, select, label, .tag-chip, [data-type$="-math"]';

// ctrl, or cmd on a mac, with a click on a block picks it along with what is picked, or lets go of it, and a
// drag over blocks picks all of those. the web view goes on selecting text under it, which isn't taken
function withCtrl() {
  let press: Press | null = null;
  const reach = (event: MouseEvent) => {
    if (!press) return;
    // let go of outside the window
    if (!(event.buttons & 1)) {
      end();
      return;
    }
    const { view, start, had } = press;
    const over = blockAt(view, event.clientX, event.clientY)?.pos;
    if (over === undefined || (over === start && !press.picking)) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
    press.picking = true;
    const blocks = joinBlocks([...had.blocks, blocksBetween(view.state.doc, start, over)]);
    if (!sameBlocks(blocks, selectedBlocks(view.state))) selectBlocks(view, blocks);
  };
  const end = () => {
    window.removeEventListener('mousemove', reach);
    window.removeEventListener('mouseup', end);
    // what the web view selected is put right once the press is over, until then it still reports it
    setTimeout(() => {
      const view = press?.view;
      press = null;
      if (view && !view.isDestroyed && selectedBlocks(view.state).length) view.focus();
    }, 0);
  };
  return {
    down(view: EditorView, event: MouseEvent) {
      const found =
        event.button === 0 && view.editable && withModifier(event)
          ? blockAt(view, event.clientX, event.clientY)
          : null;
      if (!found) return;
      const had = before(view.state);
      press = { view, x: event.clientX, y: event.clientY, start: found.pos, had, picking: had.whole };
      window.addEventListener('mousemove', reach);
      window.addEventListener('mouseup', end);
    },
    click(view: EditorView, event: MouseEvent): boolean {
      if (!press || (event.target instanceof Element && event.target.closest(OPENS))) return false;
      pickAlso(view, press.start, press.had);
      return true;
    },
    // the web view still has words selected under picked blocks and would drag those along. words picked as
    // words, and pictures, are its own to drag, and then no mouseup comes
    drag(event: Event): boolean {
      if (!press) return false;
      if (press.picking) event.preventDefault();
      else end();
      return press.picking;
    },
    // the blocks stay picked whatever the web view selects meanwhile
    held: (view: EditorView): Selection | null =>
      press?.picking && selectedBlocks(view.state).length ? view.state.selection : null,
  };
}

// dragging up or down in the margin beside the text picks whole blocks, the way notion does, so they can
// be turned into something else, copied, moved to the trash or deleted together. with ctrl held, clicks and
// drags in the margin or over the blocks themselves pick more of them, anywhere on the page
export const BlockSelect = Extension.create({
  name: 'blockSelect',
  // ahead of the other backspace keys, which would only take one character
  priority: 1100,
  addKeyboardShortcuts() {
    // not with tiptap's own command, which deletes the ranges itself and leaves emptied columns behind
    const remove = ({ editor }: { editor: Editor }) => {
      const { state, view } = editor;
      if (!selectedBlocks(state).length) return false;
      view.dispatch(state.tr.deleteSelection().scrollIntoView());
      return true;
    };
    // the cursor goes to the end of the last of them
    const leave = ({ editor }: { editor: Editor }) => {
      if (!selectedBlocks(editor.state).length) return false;
      clearBlockSelection(editor);
      return true;
    };
    return {
      Backspace: remove,
      'Mod-Backspace': remove,
      'Shift-Backspace': remove,
      Delete: remove,
      'Mod-Delete': remove,
      Escape: leave,
      Enter: leave,
    };
  },
  addProseMirrorPlugins() {
    const ctrl = withCtrl();
    return [
      new Plugin({
        key: new PluginKey('blockSelect'),
        props: {
          decorations({ doc, selection }) {
            const blocks = selection instanceof BlocksSelection ? selection.blocks : [];
            return DecorationSet.create(
              doc,
              blocks
                .flatMap((range) => blockStarts(doc, range))
                .map((pos) =>
                  Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { class: 'is-block-selected' }),
                ),
            );
          },
          createSelectionBetween: (view) => ctrl.held(view),
          handleClick: (view, _pos, event) => ctrl.click(view, event),
          // typed over picked blocks, the words start a line in their place
          handleTextInput(view, _from, _to, text) {
            if (!selectedBlocks(view.state).length) return false;
            view.dispatch(view.state.tr.insertText(text).scrollIntoView());
            return true;
          },
          handleDOMEvents: {
            mousedown: (view, event) => {
              ctrl.down(view, event);
              return false;
            },
            dragstart: (_view, event) => ctrl.drag(event),
            // an input method writes where the web view's own selection is, so the line is made first
            compositionstart: (view) => {
              const [first] = selectedBlocks(view.state);
              const { tr, schema } = view.state;
              if (!first) return false;
              tr.replaceSelectionWith(schema.nodes.paragraph!.create());
              const line = TextSelection.findFrom(tr.doc.resolve(first.from), 1, true);
              view.dispatch(line ? tr.setSelection(line) : tr);
              return false;
            },
          },
        },
        view: marginDrag,
      }),
    ];
  },
});
