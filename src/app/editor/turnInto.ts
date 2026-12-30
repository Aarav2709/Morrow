import { Extension } from '@tiptap/core';
import type { CommandProps, Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { liftTarget } from '@tiptap/pm/transform';
import { isMac } from '../platform/desktop';
import { getPreferences } from '../platform/preferences';
import { itemAfterMedia } from './listMedia';

export type TurnTarget =
  | { kind: 'paragraph' }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { kind: 'bulletList' | 'orderedList' | 'taskList' | 'blockquote' | 'codeBlock' }
  // a numbered list counted a, b, c
  | { kind: 'letteredList' }
  | { kind: 'callout' | 'equation' }
  // the block, or the blocks picked, laid out side by side
  | { kind: 'columns'; count: 2 | 3 | 4 | 5 }
  // a toggle, with a heading for its title when it has a level
  | { kind: 'toggle'; level?: 1 | 2 | 3 | 4 | 5 | 6 };

const LIST_ITEMS = new Set(['listItem', 'taskItem']);

// a lettered list is a numbered one counted in letters
export const listAttrs = (target: TurnTarget) => (target.kind === 'letteredList' ? { type: 'a' } : null);

// lists of one kind join, a lettered list and a numbered one stay apart
const sameList = (a: PMNode, b: PMNode) =>
  a.type === b.type && (a.type.name !== 'orderedList' || (a.attrs.type ?? null) === (b.attrs.type ?? null));
const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

// the inline content of a line, kept to what the new block can hold. a toggle's title only takes text
export function lineContent(type: Schema['nodes'][string], line: PMNode): Fragment {
  if (type.validContent(line.content)) return line.content;
  const kept: PMNode[] = [];
  line.content.forEach((child) => {
    if (child.isText && type.contentMatch.matchType(child.type)) kept.push(child);
    else if (child.textContent) kept.push(type.schema.text(child.textContent, child.marks));
  });
  return Fragment.from(kept);
}

// what one list item becomes, with whatever was nested under it after it, or folded inside a toggle
function convertItem(schema: Schema, item: PMNode, target: TurnTarget): PMNode[] | null {
  const { nodes } = schema;
  const first = item.firstChild;
  if (!first?.isTextblock) return null;
  const rest = item.content.cut(first.nodeSize);
  const after = (block: PMNode) => {
    const children: PMNode[] = [block];
    rest.forEach((child) => children.push(child));
    return children;
  };
  switch (target.kind) {
    case 'bulletList':
    case 'orderedList':
    case 'letteredList':
    case 'taskList': {
      const itemType = target.kind === 'taskList' ? nodes.taskItem : nodes.listItem;
      const listType = nodes[target.kind === 'letteredList' ? 'orderedList' : target.kind];
      if (!itemType || !listType) return null;
      const attrs = target.kind === 'taskList' ? { checked: item.attrs.checked === true } : null;
      return [listType.create(listAttrs(target), itemType.create(attrs, item.content))];
    }
    case 'paragraph':
      return nodes.paragraph ? after(nodes.paragraph.create(null, first.content)) : null;
    case 'heading':
      return nodes.heading
        ? after(nodes.heading.create({ level: target.level }, lineContent(nodes.heading, first)))
        : null;
    case 'blockquote':
      return nodes.blockquote && nodes.paragraph
        ? after(nodes.blockquote.create(null, nodes.paragraph.create(null, first.content)))
        : null;
    case 'codeBlock': {
      if (!nodes.codeBlock) return null;
      const text = first.textContent;
      return after(
        nodes.codeBlock.create(
          { language: getPreferences().codeLanguage || null },
          text ? schema.text(text) : null,
        ),
      );
    }
    case 'toggle': {
      const { details, detailsSummary, detailsContent, paragraph } = nodes;
      if (!details || !detailsSummary || !detailsContent || !paragraph) return null;
      return [
        details.create({ open: true }, [
          detailsSummary.create(
            target.level ? { level: target.level } : null,
            lineContent(detailsSummary, first),
          ),
          detailsContent.create(null, rest.size ? rest : paragraph.create()),
        ]),
      ];
    }
    default:
      return null;
  }
}

// turns one item of a list into something else the way notion does. the list is cut around it, so the
// items before and after stay as they were, nested lists keep their place under their parent item, and
// an item that becomes a list of another kind joins a list of that kind right next to it
export function turnListItem(editor: Editor, pos: number, target: TurnTarget): boolean {
  const { state } = editor;
  const item = state.doc.nodeAt(pos);
  if (!item || !LIST_ITEMS.has(item.type.name)) return false;
  const $pos = state.doc.resolve(pos);
  const list = $pos.parent;
  if (!LISTS.has(list.type.name)) return false;
  const index = $pos.index();
  const listPos = $pos.before();
  const converted = convertItem(state.schema, item, target);
  if (!converted) return false;

  const before = index > 0 ? list.copy(list.content.cut(0, $pos.parentOffset)) : null;
  const afterStart = $pos.parentOffset + item.nodeSize;
  const after = afterStart < list.content.size ? list.copy(list.content.cut(afterStart)) : null;
  const middle = [...converted];
  let merged: PMNode | null = before;
  let cursorFrom = listPos + (before ? before.nodeSize : 0);
  // a new list next to a list of the same kind becomes part of it
  const head = middle[0]!;
  if (before && LISTS.has(head.type.name) && sameList(head, before)) {
    cursorFrom = listPos + 1 + before.content.size;
    merged = before.copy(before.content.append(head.content));
    middle.shift();
  }
  const blocks = [...(merged ? [merged] : []), ...middle];
  const last = blocks[blocks.length - 1]!;
  if (after && LISTS.has(last.type.name) && sameList(last, after))
    blocks[blocks.length - 1] = last.copy(last.content.append(after.content));
  else if (after) blocks.push(after);

  const tr = state.tr.replaceWith(listPos, listPos + list.nodeSize, blocks);
  const selection = TextSelection.findFrom(tr.doc.resolve(Math.min(cursorFrom, tr.doc.content.size)), 1);
  if (selection) tr.setSelection(selection);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

const WRAPPERS = new Set(['callout', 'blockquote']);

// a callout or a quote turns as a whole, the way an item of a list does. a callout's title is its first line, which
// becomes the new block, and the rest of what it holds comes after it, or stays under an item or in a toggle. says
// whether that is all, or the first line is on the page now and still has to turn
export function turnWrapped(editor: Editor, pos: number, target: TurnTarget): boolean {
  const { state } = editor;
  const { schema } = state;
  const { paragraph, listItem, codeBlock, callout, blockquote } = schema.nodes;
  const wrapper = state.doc.nodeAt(pos);
  if (!wrapper || !WRAPPERS.has(wrapper.type.name) || !paragraph || !listItem) return false;
  if (wrapper.type.name === target.kind) return true;
  const blocks: PMNode[] = [];
  const title = typeof wrapper.attrs.title === 'string' ? wrapper.attrs.title.trim() : '';
  if (title) blocks.push(paragraph.create(null, schema.text(title)));
  wrapper.forEach((child) => blocks.push(child));
  // the empty line of a callout that is only a title
  if (title && blocks.length === 2 && blocks[1]!.isTextblock && !blocks[1]!.content.size) blocks.pop();
  const first = blocks[0]!;
  const wraps = target.kind === 'callout' ? callout : target.kind === 'blockquote' ? blockquote : null;
  let made: PMNode[] | null = null;
  let whole = true;
  if (wraps) made = [wraps.create(null, blocks)];
  else if (target.kind === 'codeBlock' && codeBlock) {
    const text = blocks
      .map((block) =>
        block.textBetween(0, block.content.size, '\n', (leaf) =>
          leaf.type.name === 'hardBreak' || leaf.type.name === 'softBreak' ? '\n' : '',
        ),
      )
      .join('\n');
    made = [
      codeBlock.create({ language: getPreferences().codeLanguage || null }, text ? schema.text(text) : null),
    ];
  } else if (first.isTextblock && target.kind !== 'equation' && target.kind !== 'paragraph') {
    const line = first.type.name === 'paragraph' ? first : paragraph.create(null, first.content);
    made = convertItem(schema, listItem.create(null, [line, ...blocks.slice(1)]), target);
  }
  if (!made) {
    // as text it only opens up, and its lines stay as they are with the links to them
    made = blocks;
    whole = target.kind === 'paragraph';
  }
  const tr = state.tr.replaceWith(pos, pos + wrapper.nodeSize, made);
  // a list beside one of its kind joins it
  const end = pos + made.reduce((size, block) => size + block.nodeSize, 0);
  for (const at of [end, pos]) {
    const { nodeBefore, nodeAfter } = tr.doc.resolve(at);
    if (nodeBefore && nodeAfter && LISTS.has(nodeBefore.type.name) && sameList(nodeBefore, nodeAfter))
      tr.join(at);
  }
  const selection = TextSelection.findFrom(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), 1);
  if (selection) tr.setSelection(selection);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return whole;
}

// the list item the cursor is writing the first line of, so a / command there changes only that item
export function listItemAtCursor(editor: Editor): number | null {
  const { $from, empty } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || $from.depth < 2) return null;
  const item = $from.node($from.depth - 1);
  if (!LIST_ITEMS.has(item.type.name) || $from.index($from.depth - 1) !== 0) return null;
  return $from.before($from.depth - 1);
}

// the list item the cursor starts the first line of, when the item has a list nested under it and an item
// before it. enter at the end of an item with items under it hands them to the new line, these keys keep
// them where they were
function parentItemAtCursor(state: EditorState) {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth < 2 || $from.parent.type.name !== 'paragraph') return null;
  const item = $from.node(-1);
  if (!LIST_ITEMS.has(item.type.name) || $from.index(-1) !== 0 || item.childCount < 2) return null;
  const rest: PMNode[] = [];
  item.forEach((child, _offset, index) => {
    if (index > 0) rest.push(child);
  });
  const listType = rest[0]!.type;
  if (!rest.every((child) => LISTS.has(child.type.name) && sameList(child, rest[0]!))) return null;
  const index = $from.index(-2);
  if (index === 0) return null;
  const list = $from.node(-2);
  const previous = list.child(index - 1);
  const tail = previous.lastChild;
  // the items under it join a list at the end of the item before, or a new one of their kind
  if (tail && LISTS.has(tail.type.name) && !sameList(tail, rest[0]!)) return null;
  const nested = rest.flatMap((child) => {
    const items: PMNode[] = [];
    child.forEach((entry) => items.push(entry));
    return items;
  });
  return {
    item,
    itemPos: $from.before(-1),
    previous,
    previousPos: $from.before(-1) - previous.nodeSize,
    nested,
    // the previous item with these items added to the list at its end
    withNested: (items: PMNode[]) => {
      if (tail && LISTS.has(tail.type.name))
        return previous.copy(
          previous.content.replaceChild(
            previous.childCount - 1,
            tail.copy(tail.content.append(Fragment.from(items))),
          ),
        );
      return previous.copy(previous.content.addToEnd(listType.create(rest[0]!.attrs, items)));
    },
  };
}

// tab on an item with items under it moves only the item in a level. the items under it keep their depth
// and come after it, so the line stays where it is on the page
function indentParentItem(editor: Editor): boolean {
  const { state } = editor;
  const found = parentItemAtCursor(state);
  if (!found) return false;
  const { item, itemPos, previousPos, nested, withNested } = found;
  const offset = state.selection.from - (itemPos + 2);
  const alone = item.copy(Fragment.from(item.firstChild!));
  const next = withNested([alone, ...nested]);
  const tr = state.tr.replaceWith(previousPos, itemPos + item.nodeSize, next);
  // the line is now an item of the list at the end of the item before
  let at = previousPos + 1;
  tr.doc.nodesBetween(previousPos, previousPos + next.nodeSize, (node, pos) => {
    if (node === alone) at = pos + 2 + offset;
    return node !== alone;
  });
  tr.setSelection(TextSelection.create(tr.doc, at));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

// backspace or delete on the empty line enter left above the items under an item takes the line away and
// gives the items back to the item before, at the depth they had
function removeEmptyParentItem(editor: Editor, forward: boolean): boolean {
  const { state } = editor;
  const found = parentItemAtCursor(state);
  if (!found || found.item.firstChild!.content.size > 0) return false;
  const { item, itemPos, previous, previousPos, nested, withNested } = found;
  const next = withNested(nested);
  const tr = state.tr.replaceWith(previousPos, itemPos + item.nodeSize, next);
  // backspace ends up at the end of the line before, delete at the start of the line that came up
  const target = forward
    ? previousPos + previous.nodeSize + 1
    : previousPos + 1 + (previous.firstChild?.nodeSize ?? 2) - 1;
  const selection = forward
    ? TextSelection.findFrom(tr.doc.resolve(Math.min(target, tr.doc.content.size)), 1)
    : TextSelection.create(tr.doc, target);
  if (selection) tr.setSelection(selection);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

// plain lines indented under a list item, the way notion has text blocks under a bullet. enter on one
// writes another at the same depth rather than a new bullet, and enter on an empty last one steps out of
// the list. backspace at the start of a nested item clears its bullet and keeps it where it is, and at the
// start of an indented line moves the line out a level, so tab puts it back. delete at the end of a line
// just above a list takes the first item's text up into it and leaves the rest of the list as it was
export const IndentedLines = Extension.create({
  name: 'indentedLines',
  // ahead of the list's own keys
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const next = itemAfterMedia(editor.state);
        if (next) {
          editor.view.dispatch(next);
          return true;
        }
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.depth < 3 || $from.parent.type.name !== 'paragraph') return false;
        const item = $from.node(-1);
        if (!LIST_ITEMS.has(item.type.name) || $from.index(-1) === 0) return false;
        const list = $from.node(-2);
        const lastLine = $from.indexAfter(-1) === item.childCount;
        const lastItem = $from.indexAfter(-2) === list.childCount;
        if ($from.parent.content.size === 0 && lastLine && lastItem) {
          const { tr } = editor.state;
          const end = $from.after(-2);
          tr.delete($from.before(), $from.after());
          const at = tr.mapping.map(end);
          tr.insert(at, editor.schema.nodes.paragraph!.create());
          tr.setSelection(TextSelection.create(tr.doc, at + 1));
          editor.view.dispatch(tr.scrollIntoView());
          return true;
        }
        return editor.commands.splitBlock();
      },
      Tab: ({ editor }) => indentParentItem(editor),
      Backspace: ({ editor }) => {
        if (removeEmptyParentItem(editor, false)) return true;
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.depth < 3 || !$from.parent.isTextblock) return false;
        const item = $from.node(-1);
        if (!LIST_ITEMS.has(item.type.name)) return false;
        if ($from.index(-1) > 0) {
          if ($from.parent.type.name !== 'paragraph') return false;
          const range = $from.blockRange();
          const target = range && liftTarget(range);
          if (!range || target == null) return false;
          editor.view.dispatch(editor.state.tr.lift(range, target).scrollIntoView());
          return true;
        }
        if ($from.depth < 4 || !LIST_ITEMS.has($from.node(-3).type.name)) return false;
        return turnListItem(editor, $from.before(-1), { kind: 'paragraph' });
      },
      Delete: ({ editor }) => {
        if (removeEmptyParentItem(editor, true)) return true;
        const { $from, empty } = editor.state.selection;
        if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size)
          return false;
        if ($from.depth > 0 && LIST_ITEMS.has($from.node(-1).type.name)) return false;
        const list = editor.state.doc.resolve($from.after()).nodeAfter;
        if (!list || !LISTS.has(list.type.name)) return false;
        const linePos = $from.before();
        if ($from.parent.content.size === 0) {
          const tr = editor.state.tr.delete(linePos, $from.after());
          tr.setSelection(TextSelection.near(tr.doc.resolve(linePos + 2)));
          editor.view.dispatch(tr.scrollIntoView());
          return true;
        }
        const cursor = $from.pos;
        if (!turnListItem(editor, $from.after() + 1, { kind: 'paragraph' })) return false;
        const { state } = editor;
        const tr = state.tr.setSelection(TextSelection.create(state.doc, cursor));
        editor.view.dispatch(tr);
        return editor.commands.joinForward();
      },
    };
  },
});

const isDivider = (node: PMNode | null | undefined) => node?.type.name === 'horizontalRule';

// a divider at the caret, which goes on to an empty line under it the way typing --- leaves it. tiptap's own
// command moves to the block below instead, and picks it whole when it is a list, a callout or a picture, where
// the next letter typed would replace it
export function addDivider({ state, tr, chain }: CommandProps): boolean {
  const { $to } = state.selection;
  // the rest of a line cut in two is what goes on under it
  const rest = $to.parent.isTextblock && $to.parentOffset < $to.parent.content.size;
  return chain()
    .insertContent({ type: 'horizontalRule' })
    .command(({ dispatch }) => {
      const { $to: end } = tr.selection;
      // the divider is right before the selection, or before the line it is in
      const under = end.parent.isTextblock ? end.before() : end.pos;
      const next = tr.doc.resolve(under).nodeAfter;
      if (!dispatch) return true;
      if (!next?.isTextblock || (!rest && next.content.size > 0))
        tr.insert(under, state.schema.nodes.paragraph!.create());
      tr.setSelection(TextSelection.create(tr.doc, under + 1)).scrollIntoView();
      return true;
    })
    .run();
}

// backspace at the start of a line right under a divider takes the divider away and leaves the caret where
// it is. on an empty line prosemirror would take the line instead and pick the divider, and a divider never
// holds the caret. the first line of a list, quote or toggle under a divider still loses its bullet first
function backspaceDivider(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset !== 0 || $from.depth < 1) return false;
  // an empty code block turns back into a line first, as it does anywhere else
  if ($from.parent.type.spec.code && $from.parent.content.size === 0) return false;
  const line = $from.before();
  const divider = editor.state.doc.resolve(line).nodeBefore;
  if (!isDivider(divider)) return false;
  // backspace right after typing --- gives the dashes back
  if (editor.commands.undoInputRule()) return true;
  editor.view.dispatch(editor.state.tr.delete(line - divider!.nodeSize, line).scrollIntoView());
  return true;
}

// delete at the end of a line right above a divider takes the divider away, from a line at any depth. from
// inside a list prosemirror would only pick the divider, and from a quote or callout it pulled it inside
function deleteDivider(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size) return false;
  // where the line's end meets the next block, the way prosemirror's join forward finds it
  if ($from.parent.type.spec.isolating) return false;
  for (let depth = $from.depth - 1; depth >= 0; depth--) {
    const parent = $from.node(depth);
    if ($from.index(depth) + 1 < parent.childCount) {
      const cut = $from.after(depth + 1);
      const divider = editor.state.doc.resolve(cut).nodeAfter;
      if (!isDivider(divider)) return false;
      editor.view.dispatch(editor.state.tr.delete(cut, cut + divider!.nodeSize).scrollIntoView());
      return true;
    }
    if (parent.type.spec.isolating) return false;
  }
  return false;
}

// backspace and delete beside a divider, ahead of block picking's group delete only
export const DividerKeys = Extension.create({
  name: 'dividerKeys',
  priority: 1050,
  addKeyboardShortcuts() {
    const backspace = () => backspaceDivider(this.editor);
    const del = () => deleteDivider(this.editor);
    // the same keys tiptap's own backspace and delete answer to
    return {
      Backspace: backspace,
      'Mod-Backspace': backspace,
      'Shift-Backspace': backspace,
      Delete: del,
      'Mod-Delete': del,
      ...(isMac
        ? {
            'Ctrl-h': backspace,
            'Alt-Backspace': backspace,
            'Ctrl-d': del,
            'Ctrl-Alt-Backspace': del,
            'Alt-Delete': del,
            'Alt-d': del,
          }
        : {}),
    };
  },
});

// tab never leaves the page. where a line can't be indented or outdented any further it stays put, rather
// than the browser moving focus to the next button on the page
export const KeepTab = Extension.create({
  name: 'keepTab',
  priority: 1,
  addKeyboardShortcuts() {
    return { Tab: () => true, 'Shift-Tab': () => true };
  },
});

// home and end move to the start and end of the line on screen, a wrapped line's own part of it, with shift
// to select and ctrl or cmd for the whole page. done here rather than left to the web view, which on
// windows lets the keys go by without moving the cursor
function lineEdge(editor: Editor, forward: boolean, extend: boolean, page: boolean): boolean {
  const { view, state } = editor;
  const { selection } = state;
  let target: number;
  if (page) {
    const edge = forward ? Selection.atEnd(state.doc) : Selection.atStart(state.doc);
    target = forward ? edge.to : edge.from;
  } else {
    const head = selection.head;
    const $head = state.doc.resolve(head);
    if (!$head.parent.isTextblock) return false;
    target =
      visualLineEdge(editor, forward, $head.start(), $head.end()) ?? (forward ? $head.end() : $head.start());
  }
  const anchor = extend ? selection.anchor : target;
  const next = TextSelection.between(state.doc.resolve(anchor), state.doc.resolve(target));
  view.dispatch(state.tr.setSelection(next).scrollIntoView());
  return true;
}

// the middle height of the line the cursor is drawn on. the web view's own cursor knows which of two lines
// a place where a line wraps belongs to, the end of one or the start of the next, so it is asked first
function caretLine(editor: Editor): number | null {
  const { view, state } = editor;
  const head = state.selection.head;
  const dom = view.dom.ownerDocument.getSelection?.();
  if (dom && dom.rangeCount > 0 && dom.isCollapsed && dom.focusNode && view.dom.contains(dom.focusNode)) {
    try {
      if (view.posAtDOM(dom.focusNode, dom.focusOffset) === head) {
        const rects = dom.getRangeAt(0).getClientRects();
        const rect = rects[rects.length - 1];
        if (rect && rect.height > 0) return (rect.top + rect.bottom) / 2;
      }
    } catch {
      // the layout is asked instead
    }
  }
  try {
    const caret = view.coordsAtPos(head, 1);
    return (caret.top + caret.bottom) / 2;
  } catch {
    return null;
  }
}

// where the line on screen the cursor is on starts or ends, found from the layout. lines only go down as the
// text goes on, so the first and last places drawn on the cursor's line are searched for by halves. at the
// end of a line that wraps, the place found is also the start of the next line, and the cursor would be
// drawn there, so it stops just before: before the space the line wraps at, at the end of the words
function visualLineEdge(editor: Editor, forward: boolean, start: number, end: number): number | null {
  const { view, state } = editor;
  const head = state.selection.head;
  const y = caretLine(editor);
  if (y === null) return null;
  const middle = (pos: number, side: -1 | 1) => {
    const box = view.coordsAtPos(pos, side);
    return (box.top + box.bottom) / 2;
  };
  try {
    const line = view.coordsAtPos(head, 1);
    const tolerance = Math.max(2, (line.bottom - line.top) / 2);
    if (!forward) {
      // the first place whose cursor is on this line or below it
      let low = start;
      let high = head;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (middle(mid, 1) >= y - tolerance) high = mid;
        else low = mid + 1;
      }
      return low;
    }
    // the last place whose cursor, drawn at the end of a line, is on this line or above it
    let low = head;
    let high = end;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (middle(mid, -1) <= y + tolerance) low = mid;
      else high = mid - 1;
    }
    if (low < end && middle(low, 1) > y + tolerance && low > start) {
      const before = state.doc.textBetween(low - 1, low, '\n', '\ufffc');
      if (/\s/.test(before) || low - 1 > head) return low - 1;
    }
    return low;
  } catch {
    // no layout to measure, such as a hidden page
    return null;
  }
}

// taken as the key goes down in the page, ahead of every other key handler, so nothing else can let the
// keys through to a web view that ignores them
export const LineEdges = Extension.create({
  name: 'lineEdges',
  priority: 1200,
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('lineEdges'),
        props: {
          handleDOMEvents: {
            keydown: (_view, event) => {
              // a mac has its own keys for this and home and end scroll there
              if (isMac || event.altKey || event.metaKey || event.isComposing) return false;
              if (event.key !== 'Home' && event.key !== 'End') return false;
              const handled = lineEdge(editor, event.key === 'End', event.shiftKey, event.ctrlKey);
              if (handled) event.preventDefault();
              return handled;
            },
          },
        },
      }),
    ];
  },
});
