// what a canvas and a mind map have in common: the cards being changed with undo and saving, the view that
// is panned and zoomed over them, and the picture of it all
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { canvasDoc, canvasFromDoc } from '../../core/canvas';
import type { CanvasData, CanvasNode } from '../../core/canvas';
import { docToPlainText } from '../../core/doc';
import { displayTitle } from '../../core/model';
import type { DocNode, PageId } from '../../core/model';
import { safeFileName } from '../../core/portability';
import { isImagePath } from '../../core/vault/paths';
import { drawCanvas, takeCanvasImageRequest } from '../canvasImage';
import { registerCommit } from '../editor/commits';
import { fileUrl } from '../platform/attachments';
import { desktop } from '../platform/desktop';
import { saveFile } from '../platform/files';
import { toast } from '../ui';
import { getState, run } from '../workspace';
import { t } from '../i18n';

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;
const SAVE_DELAY_MS = 400;
const MAX_HISTORY = 100;
// as much of the page as a card could ever show, the card's size decides how much of it is seen
export const PAGE_CARD_CHARS = 20_000;

// `busy` holds something while a card is being dragged, when a change from elsewhere has to wait
export function useCanvasData(pageId: PageId, doc: DocNode | undefined, busy: RefObject<unknown>) {
  const [data, setData] = useState<CanvasData>(() => canvasFromDoc(doc));
  const saved = useRef<DocNode | undefined>(doc);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<CanvasData | null>(null);
  const history = useRef<{ past: CanvasData[]; future: CanvasData[] }>({ past: [], future: [] });
  const dataRef = useRef(data);
  useLayoutEffect(() => {
    dataRef.current = data;
  }, [data]);

  const save = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    const nextDoc = canvasDoc(next);
    saved.current = nextDoc;
    run({ type: 'page.setDoc', id: pageId, doc: nextDoc, now: Date.now() });
  }, [pageId]);

  useEffect(() => () => save(), [save]);
  // whoever needs the pages as they are right now, such as files being put on this canvas from the sidebar
  useEffect(() => registerCommit(save), [save]);

  // the canvas was changed elsewhere, for example in another app, while nothing is waiting to be saved
  useEffect(() => {
    if (doc === saved.current || pending.current || busy.current) return;
    saved.current = doc;
    setData(canvasFromDoc(doc));
  }, [doc, busy]);

  // a step to go back to, how everything is right now unless something else is given
  const remember = useCallback((before: CanvasData = dataRef.current) => {
    history.current = { past: [...history.current.past.slice(-MAX_HISTORY + 1), before], future: [] };
  }, []);
  // leaves out the last step to go back to, or the last one to go forward to again
  const forget = (forward = false) => {
    if (forward) history.current.future.pop();
    else history.current.past.pop();
  };

  const commit = useCallback(
    (next: CanvasData, record = true) => {
      if (record) remember();
      setData(next);
      pending.current = next;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, SAVE_DELAY_MS);
    },
    [save, remember],
  );

  // a card growing to fit its text, changed from the newest state: it runs while the card is rendering, before
  // dataRef has caught up with a change made a moment ago, such as the text that made it grow
  const growNode = (id: string, height: number, persist = false) =>
    setData((current) => {
      const next = {
        ...current,
        nodes: current.nodes.map((item) =>
          item.id === id && item.height < height ? { ...item, height } : item,
        ),
      };
      dataRef.current = next;
      if (persist) {
        pending.current = next;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(save, SAVE_DELAY_MS);
      }
      return next;
    });

  const undo = () => {
    const previous = history.current.past.pop();
    if (!previous) return;
    history.current.future.push(dataRef.current);
    commit(previous, false);
  };
  const redo = () => {
    const next = history.current.future.pop();
    if (!next) return;
    history.current.past.push(dataRef.current);
    commit(next, false);
  };

  return { data, setData, dataRef, pending, remember, forget, commit, growNode, undo, redo };
}

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

// a canvas on another one is a picture of it, drawn as part of a card
const onAnother = (root: HTMLElement) => !!root.parentElement?.closest('.canvas-view');

// how long the wheel rests before the next turn of it is a new one
const WHEEL_REST_MS = 250;

// whether a page on the canvas, or something on it such as a wide table, scrolls the way the wheel was turned
function scrollsUnder(event: WheelEvent, root: HTMLElement): boolean {
  const target = event.target instanceof Element ? event.target : null;
  const page = target?.closest('.canvas-page-body');
  if (!page || !root.contains(page)) return false;
  const across = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
  for (let at = target; at; at = at.parentElement) {
    const room = across ? at.scrollWidth - at.clientWidth : at.scrollHeight - at.clientHeight;
    const { overflowX, overflowY } = getComputedStyle(at);
    if (room > 1 && /auto|scroll/.test(across ? overflowX : overflowY)) return true;
    if (at === page) return false;
  }
  return false;
}

export function useCanvasViewport(
  rootRef: RefObject<HTMLDivElement | null>,
  data: CanvasData,
  embedded: boolean,
) {
  const [view, setView] = useState<Viewport>({ x: 80, y: 80, zoom: 1 });

  const toWorld = (clientX: number, clientY: number) => {
    const rect = rootRef.current!.getBoundingClientRect();
    return { x: (clientX - rect.left - view.x) / view.zoom, y: (clientY - rect.top - view.y) / view.zoom };
  };

  const center = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  const fitTo = (nodes: CanvasNode[]) => {
    const root = rootRef.current;
    // laid out rather than drawn, a canvas on another one is drawn as large as that one is zoomed
    const rect = root && { width: root.clientWidth, height: root.clientHeight };
    if (!rect || nodes.length === 0) {
      setView({ x: 80, y: 80, zoom: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((node) => node.x));
    const minY = Math.min(...nodes.map((node) => node.y));
    const maxX = Math.max(...nodes.map((node) => node.x + node.width));
    const maxY = Math.max(...nodes.map((node) => node.y + node.height));
    const zoom = Math.min(
      MAX_ZOOM,
      Math.max(
        MIN_ZOOM,
        Math.min((rect.width - 120) / (maxX - minX || 1), (rect.height - 120) / (maxY - minY || 1), 1.2),
      ),
    );
    setView({
      zoom,
      x: rect.width / 2 - ((minX + maxX) / 2) * zoom,
      y: rect.height / 2 - ((minY + maxY) / 2) * zoom,
    });
  };
  const fit = () => fitTo(data.nodes);

  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const rect = rootRef.current!.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    setView((current) => {
      const zoom = clampZoom(current.zoom * factor);
      return {
        zoom,
        x: px - ((px - current.x) / current.zoom) * zoom,
        y: py - ((py - current.y) / current.zoom) * zoom,
      };
    });
  };

  // the wheel over a page scrolls that page and leaves the canvas where it is. while the canvas is being moved a
  // page that comes under the pointer lets it go on
  const movedAt = useRef(-Infinity);

  // wheel listener is attached by hand so it can prevent the page from scrolling
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const zooming = event.ctrlKey || event.metaKey;
      if (embedded && !zooming && !element.contains(document.activeElement)) return;
      const moving = event.timeStamp - movedAt.current < WHEEL_REST_MS;
      if (!zooming && !moving && scrollsUnder(event, element)) return;
      event.preventDefault();
      movedAt.current = event.timeStamp;
      // a mouse wheel notch is about 100, a trackpad pinch sends many small steps: each is capped so one notch
      // zooms a little rather than leaping
      if (event.ctrlKey || event.metaKey)
        zoomAt(Math.exp(-Math.max(-40, Math.min(40, event.deltaY)) / 250), event.clientX, event.clientY);
      else setView((current) => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  });

  // on another canvas it stays fitted to its card
  const refit = useRef(fit);
  useEffect(() => {
    refit.current = fit;
  });
  useEffect(() => {
    const element = rootRef.current;
    if (!element || !onAnother(element)) return;
    const watch = new ResizeObserver(() => refit.current());
    watch.observe(element);
    return () => watch.disconnect();
  }, [rootRef]);

  return { view, setView, toWorld, center, fit, fitTo, zoomAt };
}

// waits until a canvas shows all it has: two frames for the fitted view and the hidden toolbar, then its pages,
// which are drawn one after another, and their pictures. one with very many is taken as far as it got
const PICTURE_WAIT_MS = 5000;
async function whenDrawn(root: HTMLElement): Promise<void> {
  const until = performance.now() + PICTURE_WAIT_MS;
  const seen = root.getBoundingClientRect();
  const waitedFor = (element: Element) => {
    // a canvas shown on this one keeps to the words of its pages
    if (element.closest('.canvas-view') !== root) return false;
    const at = element.getBoundingClientRect();
    return at.right > seen.left && at.left < seen.right && at.bottom > seen.top && at.top < seen.bottom;
  };
  const missing = () =>
    [...root.querySelectorAll('.canvas-page-text, .canvas-page-content:empty')].some(waitedFor) ||
    [...root.querySelectorAll('img')].some((image) => !image.complete && image.loading !== 'lazy');
  do await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  while (missing() && performance.now() < until);
}

export function useCanvasPicture({
  pageId,
  rootRef,
  data,
  embedded,
  viewport: { view, setView, fit },
  clear,
}: {
  pageId: PageId;
  rootRef: RefObject<HTMLDivElement | null>;
  data: CanvasData;
  embedded: boolean;
  viewport: ReturnType<typeof useCanvasViewport>;
  // puts away the selection and what is being written
  clear: () => void;
}) {
  // everything on the canvas fitted into view and saved as a picture, without the toolbar, the selection
  // or the dots for joining cards
  const [capturing, setCapturing] = useState(false);
  const saveImage = async () => {
    const root = rootRef.current;
    if (!root) return;
    // a system whose window can't be photographed gets the canvas drawn by morrow instead
    if (!desktop?.exportPng) {
      await drawnImage();
      return;
    }
    const before = view;
    clear();
    setCapturing(true);
    fit();
    await whenDrawn(root);
    const rect = root.getBoundingClientRect();
    const title = displayTitle(getState().pages[pageId]);
    const result = await desktop
      .exportPng(title, { x: rect.left, y: rect.top, width: rect.width, height: rect.height })
      .catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    setCapturing(false);
    setView(before);
    if (result.ok) toast(t('canvas.savedImage'));
    else if (result.error) toast(result.error, { tone: 'error' });
  };

  const drawnImage = async () => {
    // the pictures on file cards are loaded first, so they are in the picture
    const pictures = new Map<string, HTMLImageElement>();
    for (const node of data.nodes) {
      if (node.type !== 'file' || !isImagePath(node.file) || pictures.has(node.file)) continue;
      const url = await fileUrl(node.file);
      if (!url) continue;
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        pictures.set(node.file, image);
      } catch {
        // its name shows instead
      }
    }
    const pages = getState().pages;
    const drawn = drawCanvas(data, {
      pageTitle: (id) => (pages[id] ? displayTitle(pages[id]!) : id),
      // as much as the card could show, the card's size decides how much is drawn
      pageText: (id) => docToPlainText(getState().docs[id] ?? { type: 'doc' }).slice(0, PAGE_CARD_CHARS),
      picture: (path) => pictures.get(path) ?? null,
      dark: document.documentElement.dataset.theme === 'dark',
    });
    const blob = await new Promise<Blob | null>((resolve) => drawn.toBlob(resolve, 'image/png'));
    if (!blob) {
      toast(t('canvas.imageFailed'), { tone: 'error' });
      return;
    }
    saveFile(`${safeFileName(displayTitle(pages[pageId]))}.png`, await blob.arrayBuffer(), 'image/png');
  };

  // the page's menu asks for the picture too, taken by the canvas open as its page rather than one
  // shown inside another page
  useEffect(() => {
    if (embedded) return;
    const take = () => {
      if (takeCanvasImageRequest(pageId)) void saveImage();
    };
    take();
    window.addEventListener('morrow:canvas-image', take);
    return () => window.removeEventListener('morrow:canvas-image', take);
  });

  return { capturing, saveImage };
}
