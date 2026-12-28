// clicking the empty space under the last block starts a new line there, the way notion does. a page keeps
// no empty line at its end otherwise, so the last line can always be deleted
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { PAGE_SCROLLER } from './pagePlace';

// a new empty line at the end, or the one already there, with the cursor in it
function lineAtEnd(view: EditorView, event: MouseEvent): void {
  const { doc, schema } = view.state;
  const end = doc.lastChild;
  const empty = end?.type.name === 'paragraph' && end.content.size === 0;
  let tr = view.state.tr;
  if (!empty) tr = tr.insert(doc.content.size, schema.nodes.paragraph!.create());
  tr = tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).scrollIntoView();
  view.dispatch(tr);
  view.focus();
  event.preventDefault();
}

export function clickBelow(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.target !== view.dom || !view.editable) return false;
  const last = view.dom.lastElementChild;
  if (last && event.clientY <= last.getBoundingClientRect().bottom) return false;
  lineAtEnd(view, event);
  return true;
}

// what under the page keeps its own clicks: buttons and links, and the subpages and backlinks at the bottom
const OWN_CLICKS =
  'button, a, input, textarea, select, label, [contenteditable], .page-section, .page-outline';

// a page longer than the window has no room of its own under its last line, the space there belongs to the
// page around it. a click in it, under the text, starts a new line too
function clickUnderPage(view: EditorView) {
  const onDown = (event: MouseEvent) => {
    if (event.button !== 0 || !view.editable || !(event.target instanceof Element)) return;
    const scroller = view.dom.closest(PAGE_SCROLLER);
    if (!scroller?.contains(event.target) || view.dom.contains(event.target)) return;
    if (event.target.closest(OWN_CLICKS)) return;
    const content = view.dom.getBoundingClientRect();
    if (event.clientY <= content.bottom) return;
    if (event.clientX < content.left - 60 || event.clientX > content.right + 60) return;
    // the space between the text and the sections under it, not below those
    const section = scroller.querySelector('.page-section');
    if (section && event.clientY >= section.getBoundingClientRect().top) return;
    lineAtEnd(view, event);
  };
  document.addEventListener('mousedown', onDown);
  return { destroy: () => document.removeEventListener('mousedown', onDown) };
}

export const ClickBelow = Extension.create({
  name: 'clickBelow',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('clickBelow'),
        props: { handleDOMEvents: { mousedown: clickBelow } },
        view: clickUnderPage,
      }),
    ];
  },
});
