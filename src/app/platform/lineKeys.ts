// home and end on windows, which the web view keeps from the page and the desktop side hands over instead.
// the key is given to whatever has focus as if it had arrived itself: the editor moves to the start or end of
// the line on screen, a text field moves its cursor, and anything else scrolls the page to its top or bottom
import { PAGE_SCROLLER } from '../editor/pagePlace';

export interface LineKey {
  key: 'Home' | 'End';
  shift: boolean;
  ctrl: boolean;
}

export function pressLineKey({ key, shift, ctrl }: LineKey): void {
  const focused = document.activeElement as HTMLElement | null;
  const forward = key === 'End';
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
    moveInField(focused, forward, shift, ctrl);
    return;
  }
  const event = new KeyboardEvent('keydown', {
    key,
    code: key,
    shiftKey: shift,
    ctrlKey: ctrl,
    bubbles: true,
    cancelable: true,
  });
  (focused ?? document.body).dispatchEvent(event);
  if (event.defaultPrevented || focused?.isContentEditable) return;
  const scroller =
    focused?.closest<HTMLElement>(PAGE_SCROLLER) ?? document.querySelector<HTMLElement>('.page-scroll');
  scroller?.scrollTo({ top: forward ? scroller.scrollHeight : 0 });
}

// a field's cursor to the start or end of its line, of all of it with ctrl, picking the way there with shift
function moveInField(
  field: HTMLInputElement | HTMLTextAreaElement,
  forward: boolean,
  extend: boolean,
  whole: boolean,
): void {
  const value = field.value;
  const head = field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd;
  const anchor = field.selectionDirection === 'backward' ? field.selectionEnd : field.selectionStart;
  if (head === null || anchor === null) return;
  let target: number;
  if (whole || field instanceof HTMLInputElement) target = forward ? value.length : 0;
  else if (forward) {
    const end = value.indexOf('\n', head);
    target = end === -1 ? value.length : end;
  } else target = value.lastIndexOf('\n', head - 1) + 1;
  if (!extend) {
    field.setSelectionRange(target, target);
    return;
  }
  const from = Math.min(anchor, target);
  const to = Math.max(anchor, target);
  field.setSelectionRange(from, to, target < anchor ? 'backward' : 'forward');
}
