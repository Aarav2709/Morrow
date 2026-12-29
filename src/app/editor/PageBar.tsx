import { posToDOMRect } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/react/menus';
import type { BubbleMenuProps } from '@tiptap/react/menus';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

const between = (least: number, most: number, value: number) => Math.min(Math.max(value, least), most);

// the part of it that shows in its card, nothing at all once it is scrolled past the edge
function insideOf(card: DOMRect, rect: DOMRect): DOMRect {
  const x = between(card.left, card.right, rect.left);
  const y = between(card.top, card.bottom, rect.top);
  const right = between(card.left, card.right, rect.right);
  return new DOMRect(x, y, right - x, between(card.top, card.bottom, rect.bottom) - y);
}

function pickedWords(editor: Editor): DOMRect {
  const { ranges } = editor.state.selection;
  const from = Math.min(...ranges.map(({ $from }) => $from.pos));
  return posToDOMRect(editor.view, from, Math.max(...ranges.map(({ $to }) => $to.pos)));
}

const cardOf = (editor: Editor) => (editor.isDestroyed ? null : editor.view.dom.closest('.canvas-page-body'));
const never = () => () => {};

// the bar over picked words, a link or a table. on an ordinary page it scrolls along with that. on a canvas it lies
// over the canvas, since a card would cut it off and draw it as small as the canvas is zoomed, and it follows what
// it belongs to as the canvas moves or the page is scrolled
export function PageBar({
  editor,
  pluginKey,
  options,
  around,
  ...props
}: Pick<BubbleMenuProps, 'options' | 'shouldShow' | 'children'> & {
  editor: Editor;
  pluginKey: string;
  // what the bar is for, the picked words when it is left out
  around?: (editor: Editor) => DOMRect | null;
}) {
  const bar = useRef<HTMLDivElement>(null);
  // a page that opens to be written in has no place yet the first time this is asked, react asks again once it does
  const card = useSyncExternalStore(never, () => cardOf(editor));

  useEffect(() => {
    const world = card?.closest('.canvas-world');
    if (!world) return;
    const follow = () => {
      if (!bar.current?.isConnected || editor.isDestroyed) return;
      editor.view.dispatch(editor.state.tr.setMeta(pluginKey, 'updatePosition'));
    };
    const moved = new MutationObserver(follow);
    moved.observe(world, { attributeFilter: ['style'] });
    document.addEventListener('scroll', follow, true);
    return () => {
      moved.disconnect();
      document.removeEventListener('scroll', follow, true);
    };
  }, [card, editor, pluginKey]);

  const place = useMemo((): Partial<BubbleMenuProps> => {
    const canvas = card?.closest('.canvas-view');
    const view = canvas?.closest<HTMLElement>('.view');
    const reference =
      (find: (editor: Editor) => DOMRect | null, inCard = (rect: DOMRect) => rect) =>
      () => {
        const rect = find(editor);
        return rect && { getBoundingClientRect: () => inCard(rect) };
      };
    if (!card || !canvas || !view)
      return { options, getReferencedVirtualElement: around && reference(around) };
    // a canvas inside a page leaves the bar the whole of that page
    const boundary = canvas.closest('.page-scroll') ?? canvas;
    return {
      appendTo: view,
      options: {
        ...options,
        flip: { boundary },
        shift: { boundary, padding: 8 },
        hide: { boundary: [card, canvas, boundary] },
      },
      getReferencedVirtualElement: reference(around ?? pickedWords, (rect) =>
        insideOf(card.getBoundingClientRect(), rect),
      ),
    };
  }, [card, editor, options, around]);

  return (
    <BubbleMenu
      key={card ? 'canvas' : 'page'}
      ref={bar}
      editor={editor}
      pluginKey={pluginKey}
      {...props}
      {...place}
    />
  );
}
