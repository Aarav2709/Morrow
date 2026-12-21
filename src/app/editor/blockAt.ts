import type { EditorView } from '@tiptap/pm/view';

// position of the block a handle element stands for, at any depth
export function blockPosition(view: EditorView, element: Element, topLevel: boolean): number | null {
  try {
    const pos = view.posAtDOM(element, 0);
    if (view.nodeDOM(pos) === element) return pos;
    const $pos = view.state.doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--)
      if (view.nodeDOM($pos.before(depth)) === element) return $pos.before(depth);
    if (!topLevel) return null;
    return $pos.depth === 0 ? pos : $pos.before(1);
  } catch {
    return null;
  }
}

function contains(element: Element, y: number): boolean {
  const rect = element.getBoundingClientRect();
  return y >= rect.top && y < rect.bottom;
}

// every item of a list, every block under the words of an item, every line inside an open toggle and every
// block in a column is a block of its own, the way notion has it, so the handle picks the innermost one under
// the pointer rather than the whole list, toggle or row of columns
function innerBlock(element: HTMLElement, y: number, x: number): HTMLElement {
  if (element.hasAttribute('data-columns')) {
    const column = Array.from(element.children).find((child): child is HTMLElement => {
      if (!(child instanceof HTMLElement) || !child.hasAttribute('data-column')) return false;
      const rect = child.getBoundingClientRect();
      return x >= rect.left && x <= rect.right;
    });
    if (!column) return element;
    const child = Array.from(column.children).find(
      (candidate): candidate is HTMLElement => candidate instanceof HTMLElement && contains(candidate, y),
    );
    return child ? innerBlock(child, y, x) : element;
  }
  if (element.tagName === 'UL' || element.tagName === 'OL') {
    const item = Array.from(element.children).find(
      (child): child is HTMLElement => child.tagName === 'LI' && contains(child, y),
    );
    if (!item) return element;
    // a checklist item keeps its blocks in a box beside the checkbox
    const [, ...under] = Array.from((item.querySelector(':scope > label + div') ?? item).children);
    const inside = under.find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && !child.matches('.ProseMirror-widget') && contains(child, y),
    );
    return inside ? innerBlock(inside, y, x) : item;
  }
  if (element.dataset.type === 'details') {
    const content = Array.from(element.querySelectorAll<HTMLElement>('[data-type="detailsContent"]')).find(
      (candidate) => candidate.parentElement?.closest('[data-type="details"]') === element,
    );
    if (!content || content.hidden || !contains(content, y)) return element;
    const child = Array.from(content.children).find(
      (candidate): candidate is HTMLElement => candidate instanceof HTMLElement && contains(candidate, y),
    );
    return child ? innerBlock(child, y, x) : element;
  }
  return element;
}

// the block at a place on the screen, the one its handle is for
export function blockAt(
  view: EditorView,
  x: number,
  y: number,
): { element: HTMLElement; top: HTMLElement; pos: number } | null {
  const top = (Array.from(view.dom.children) as HTMLElement[]).find((child) => {
    if (child.classList.contains('ProseMirror-gapcursor')) return false;
    const rect = child.getBoundingClientRect();
    return y >= rect.top - 4 && y <= rect.bottom + 4;
  });
  if (!top) return null;
  const inner = innerBlock(top, y, x);
  const pos = blockPosition(view, inner, inner === top);
  if (pos !== null) return { element: inner, top, pos };
  const whole = blockPosition(view, top, true);
  return whole === null ? null : { element: top, top, pos: whole };
}
