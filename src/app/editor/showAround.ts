// tabs and the code behind a preview keep what they show to themselves, not in the page. this asks the ones
// around a place to show it, for a match of the find bar in there
export const SHOW_EVENT = 'morrow:show';

export function showAround(element: Element): void {
  element.dispatchEvent(new Event(SHOW_EVENT, { bubbles: true }));
}
