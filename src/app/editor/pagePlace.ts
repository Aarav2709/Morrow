// where a page being written sits on the screen. it can fill the window, or be a part of home or of a canvas

// what scrolls a page, the nearest one around its text is the one it is in
export const PAGE_SCROLLER = '.embedded-scroll, .page-scroll';

// how much larger an element is drawn than it is laid out. a page on a canvas grows and shrinks as the canvas is
// zoomed, so what is measured on the screen is divided by this to put something in its place on the page
export function drawnScale(element: HTMLElement): number {
  const scale = element.getBoundingClientRect().width / element.offsetWidth;
  // a width in part of a pixel is no zoom
  return Number.isFinite(scale) && Math.abs(scale - 1) > 0.005 ? scale : 1;
}
