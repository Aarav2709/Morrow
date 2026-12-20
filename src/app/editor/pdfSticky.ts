// sticky notes on the pages of a pdf, an icon that opens to what is written on it, the way other apps show them.
// pdf.js has no tool for these and shows the ones in a file as its own viewer's pictures, so morrow lays its own
// over each page. they are saved into the pdf with the rest, see core/pdfNote.ts
import { AnnotationEditorType } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { EventBus } from 'pdfjs-dist/web/pdf_viewer.mjs';
import type { PageViewport } from 'pdfjs-dist/types/src/display/page_viewport';
import { standInCorners } from '../../core/pdfNote';
import { t } from '../i18n';
import type { PdfNotes } from './pdfNotes';

export type Rgb = [number, number, number];
export const NOTE_COLOR: Rgb = [255, 216, 77];

// the size of an icon on the screen whatever the pages are zoomed to, and of a note's place in the pdf
const ICON = 24;
const SIZE = 20;
// a press that moves less than this opens the note rather than moving it
const MOVED = 4;
// the start pdf.js looks for in the names of what it writes into a pdf
const KEY = 'pdfjs_internal_editor_morrow_note_';

const PICTURE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="paper" d="M4 3h16a1 1 0 0 1 1 1v11l-6 6H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path class="fold" d="M21 15h-5a1 1 0 0 0-1 1v5"/><path class="lines" d="M7.5 8.5h9M7.5 12.5h5"/></svg>';

interface Sticky {
  key: string;
  page: number;
  // its own object in the file and its window's, null for one written here
  id: string | null;
  popup: string | null;
  // the top left corner in the pdf's measure, which an icon keeps to however the page is turned
  x: number;
  y: number;
  color: Rgb;
  text: string;
  replies: { id: string; popup: string | null; words: string }[];
}

interface PageView {
  div: HTMLElement;
  viewport: PageViewport;
}

// the parts of pdf.js's annotations read here
interface Annotation {
  id: string;
  subtype: string;
  rect: number[];
  color: ArrayLike<number> | null;
  contentsObj?: { str: string };
  titleObj?: { str: string };
  inReplyTo?: string | null;
  popupRef?: string | null;
}

export interface PdfStickies {
  // a click on a page puts a note there while this is on
  setPlacing(on: boolean): void;
  // the notes the file had whose words are changed
  rewritten(): string[];
  destroy(): void;
}

export function pdfStickies(options: {
  pdf: PDFDocumentProxy;
  eventBus: EventBus;
  notes: PdfNotes;
  editable: boolean;
  changed: () => void;
  // a note was put on a page
  placed: () => void;
}): PdfStickies {
  const { pdf, eventBus, notes, editable, changed, placed } = options;
  const store = pdf.annotationStorage;
  const pages = new Map<number, { view: PageView; layer: HTMLElement; list: Sticky[] }>();
  const rewritten = new Set<string>();
  let placing = false;
  let gone = false;
  let made = 0;

  const read = async (page: number): Promise<Sticky[]> => {
    const all = (await (await pdf.getPage(page + 1)).getAnnotations()) as unknown as Annotation[];
    const texts = all.filter((item) => item.subtype === 'Text');
    // an answer to a note, or to an answer to it, belongs to that note rather than having an icon of its own
    const answers = (id: string): Annotation[] =>
      texts
        .filter((item) => item.inReplyTo === id && item.id !== id)
        .flatMap((item) => [item, ...answers(item.id)]);
    return texts
      .filter((item) => !item.inReplyTo)
      .map((item) => ({
        key: `${KEY}${item.id}`,
        page,
        id: item.id,
        popup: item.popupRef ?? null,
        x: item.rect[0]!,
        y: item.rect[3]!,
        color: item.color?.length === 3 ? [item.color[0]!, item.color[1]!, item.color[2]!] : NOTE_COLOR,
        text: item.contentsObj?.str.replace(/\r\n?/g, '\n') ?? '',
        replies: answers(item.id).map((answer) => ({
          id: answer.id,
          popup: answer.popupRef ?? null,
          words: [answer.titleObj?.str, answer.contentsObj?.str].filter(Boolean).join(': '),
        })),
      }));
  };

  const save = (note: Sticky) => {
    const rect = [note.x, note.y - SIZE, note.x + SIZE, note.y];
    const popup = {
      contents: note.text,
      rect: [note.x + SIZE, note.y - 120, note.x + SIZE + 200, note.y],
      deleted: false,
    };
    // pdf.js changes nothing of a note in the file but its place, words and date when it is told it is a stamp
    store.setValue(
      note.key,
      note.id
        ? {
            annotationType: AnnotationEditorType.STAMP,
            id: note.id,
            popupRef: note.popup,
            pageIndex: note.page,
            rect,
            popup,
          }
        : {
            annotationType: AnnotationEditorType.HIGHLIGHT,
            pageIndex: note.page,
            rotation: 0,
            rect,
            quadPoints: standInCorners(),
            popup,
          },
    );
    changed();
  };

  const remove = (note: Sticky) => {
    const list = pages.get(note.page)?.list;
    list?.splice(list.indexOf(note), 1);
    draw(note.page);
    if (note.id)
      for (const { id, popup } of [{ id: note.id, popup: note.popup }, ...note.replies])
        store.setValue(`${KEY}${id}`, {
          annotationType: AnnotationEditorType.STAMP,
          id,
          popupRef: popup,
          pageIndex: note.page,
          deleted: true,
        });
    else store.remove(note.key);
    changed();
  };

  const said = (note: Sticky) =>
    [note.text, ...note.replies.map((reply) => reply.words)].filter(Boolean).join('\n\n');

  const write = (note: Sticky, icon: HTMLElement) => {
    const { left, bottom } = icon.getBoundingClientRect();
    if (!editable) {
      notes.show(said(note), left, bottom);
      return;
    }
    const fresh = !note.id && !store.has(note.key);
    icon.classList.add('is-open');
    notes.write(
      {
        get comment() {
          return note.text;
        },
        set comment(words) {
          note.text = String(words ?? '');
          if (note.id) rewritten.add(note.id);
          save(note);
          draw(note.page);
        },
      },
      left,
      bottom,
      {
        replies: note.replies.map((reply) => reply.words).filter(Boolean),
        remove: fresh ? null : () => remove(note),
        // one put on the page and left empty was not meant
        closed: () => {
          icon.classList.remove('is-open');
          if (fresh && !note.text) {
            const list = pages.get(note.page)?.list;
            list?.splice(list.indexOf(note), 1);
            draw(note.page);
          }
        },
      },
    );
  };

  // an icon is pulled to another place on its page
  const dragging = (icon: HTMLElement, note: Sticky, view: PageView) => {
    icon.addEventListener('pointerdown', (down) => {
      if (down.button !== 0) return;
      const start = icon.getBoundingClientRect();
      const frame = view.div.getBoundingClientRect();
      let to: { x: number; y: number } | null = null;
      const move = (event: PointerEvent) => {
        const [dx, dy] = [event.clientX - down.clientX, event.clientY - down.clientY];
        if (!to && Math.hypot(dx, dy) < MOVED) return;
        notes.hide();
        const inside = (value: number, room: number) => Math.min(Math.max(value, 0), room - ICON);
        to = {
          x: inside(start.left - frame.left + dx, frame.width),
          y: inside(start.top - frame.top + dy, frame.height),
        };
        icon.style.left = `${to.x}px`;
        icon.style.top = `${to.y}px`;
      };
      const stop = (event: PointerEvent) => {
        icon.removeEventListener('pointermove', move);
        icon.removeEventListener('pointerup', stop);
        icon.removeEventListener('pointercancel', stop);
        if (!to) return;
        if (event.type === 'pointerup') {
          // the click that follows would open it
          icon.addEventListener('click', (click) => click.stopImmediatePropagation(), {
            capture: true,
            once: true,
          });
          [note.x, note.y] = pointAt(view, to.x, to.y);
          save(note);
        }
        setTimeout(() => draw(note.page));
      };
      icon.setPointerCapture(down.pointerId);
      icon.addEventListener('pointermove', move);
      icon.addEventListener('pointerup', stop);
      icon.addEventListener('pointercancel', stop);
    });
  };

  // a place on a page as it shows, in the pdf's own measure. the page has a border the viewport doesn't count
  const pointAt = (view: PageView, x: number, y: number): [number, number] => {
    const [a, b] = view.viewport.convertToPdfPoint(
      (x / view.div.clientWidth) * view.viewport.width,
      (y / view.div.clientHeight) * view.viewport.height,
    );
    return [a as number, b as number];
  };

  function draw(page: number) {
    const shown = pages.get(page);
    if (!shown) return;
    const { view, layer, list } = shown;
    if (layer.parentElement !== view.div) view.div.append(layer);
    layer.replaceChildren(
      ...list.map((note) => {
        const icon = document.createElement('button');
        icon.type = 'button';
        icon.className = 'pdf-sticky';
        icon.innerHTML = PICTURE;
        icon.style.setProperty('--paper', `rgb(${note.color.join(' ')})`);
        const [x, y] = view.viewport.convertToViewportPoint(note.x, note.y) as [number, number];
        icon.style.left = `${(x / view.viewport.width) * 100}%`;
        icon.style.top = `${(y / view.viewport.height) * 100}%`;
        const words = said(note);
        icon.setAttribute('aria-label', words ? `${t('editor.pdf.note')}: ${words}` : t('editor.pdf.note'));
        icon.addEventListener('pointerenter', () => {
          const { left, bottom } = icon.getBoundingClientRect();
          if (words) notes.show(words, left, bottom);
        });
        icon.addEventListener('pointerleave', () => notes.hide());
        icon.addEventListener('click', (event) => {
          event.stopPropagation();
          write(note, icon);
        });
        if (editable) dragging(icon, note, view);
        return icon;
      }),
    );
  }

  const rendered = async ({ pageNumber, source }: { pageNumber: number; source: PageView }) => {
    const page = pageNumber - 1;
    const shown = pages.get(page);
    if (shown) shown.view = source;
    else {
      const list = await read(page).catch(() => []);
      if (gone || pages.has(page)) return;
      const layer = document.createElement('div');
      layer.className = 'pdf-stickies';
      layer.classList.toggle('is-placing', placing);
      layer.addEventListener('click', (event) => {
        const { view, list } = pages.get(page)!;
        if (!placing || event.target !== layer) return;
        const frame = view.div.getBoundingClientRect();
        const inside = (value: number, room: number) => Math.min(Math.max(value - ICON / 2, 0), room - ICON);
        const [x, y] = pointAt(
          view,
          inside(event.clientX - frame.left, frame.width),
          inside(event.clientY - frame.top, frame.height),
        );
        const note: Sticky = {
          key: `${KEY}new_${++made}`,
          page,
          id: null,
          popup: null,
          x,
          y,
          color: NOTE_COLOR,
          text: '',
          replies: [],
        };
        list.push(note);
        draw(page);
        placed();
        write(note, layer.lastElementChild as HTMLElement);
      });
      pages.set(page, { view: source, layer, list });
    }
    draw(page);
  };
  const onRendered = (event: { pageNumber: number; source: PageView }) => void rendered(event);
  eventBus.on('pagerendered', onRendered);

  return {
    setPlacing(on) {
      placing = on;
      for (const { layer } of pages.values()) layer.classList.toggle('is-placing', on);
    },
    rewritten: () => [...rewritten],
    destroy() {
      gone = true;
      eventBus.off('pagerendered', onRendered);
      for (const { layer } of pages.values()) layer.remove();
    },
  };
}
