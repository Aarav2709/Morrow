// a pdf shown by morrow itself rather than the system's viewer, which differs on every system and can't be
// added to. text can be highlighted, and the highlights are saved into the pdf as ordinary pdf highlights, so
// other apps show them too. this module, and pdf.js with it, only loads once a page shows a pdf
import { AnnotationEditorType, getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import viewerCss from 'pdfjs-dist/web/pdf_viewer.css?inline';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { writePdfNotes } from '../../core/pdfNote';
import { t } from '../i18n';
import { getSession } from '../workspace';
import { toast } from '../ui';
import { pdfNotes } from './pdfNotes';
import { NOTE_COLOR, pdfStickies } from './pdfSticky';

GlobalWorkerOptions.workerSrc = workerUrl;

// pdf.js's styles have rules for its own .sidebar and .dialog, which morrow's sidebar and Settings share a
// name with, so they took its borders and colours once a pdf showed. those two are renamed, the rest is its own
const viewerStyle = document.createElement('style');
viewerStyle.dataset.pdfViewer = '';
viewerStyle.textContent = viewerCss.replace(/\.(sidebar|dialog)(?![\w-])/g, '.pdfjs-$1');
document.head.prepend(viewerStyle);

// highlights are saved a moment after the last change, not after every stroke
const SAVE_DELAY_MS = 1500;
const HIGHLIGHT_COLORS = 'yellow=#FFF06A,green=#7CEBA5,blue=#8FD3FF,pink=#FFB3D9,red=#FF8A80';

// pdf.js fetches its own translations by default. morrow keeps everything on the computer, so the few words
// highlighting shows, the names of its buttons and colours, come from morrow's own translations
type Label = { name: () => string; as: 'label' | 'text' };
const LABELS: Record<string, Label> = {
  'pdfjs-highlight-floating-button1': { name: () => t('editor.pdf.highlight'), as: 'label' },
  'pdfjs-highlight-floating-button-label': { name: () => t('editor.pdf.highlight'), as: 'text' },
  'pdfjs-editor-highlight-editor': { name: () => t('editor.pdf.highlight'), as: 'label' },
  'pdfjs-editor-remove-highlight-button': { name: () => t('editor.pdf.removeHighlight'), as: 'label' },
  'pdfjs-editor-colorpicker-button': { name: () => t('editor.pdf.colour'), as: 'label' },
  'pdfjs-editor-colorpicker-dropdown': { name: () => t('editor.pdf.colour'), as: 'label' },
  'pdfjs-editor-colorpicker-yellow': { name: () => t('editor.pdf.yellow'), as: 'label' },
  'pdfjs-editor-colorpicker-green': { name: () => t('editor.pdf.green'), as: 'label' },
  'pdfjs-editor-colorpicker-blue': { name: () => t('editor.pdf.blue'), as: 'label' },
  'pdfjs-editor-colorpicker-pink': { name: () => t('editor.pdf.pink'), as: 'label' },
  'pdfjs-editor-colorpicker-red': { name: () => t('editor.pdf.red'), as: 'label' },
  'pdfjs-editor-highlight-added-alert': { name: () => t('editor.pdf.added'), as: 'text' },
  'pdfjs-editor-add-comment-button': { name: () => t('editor.pdf.addNote'), as: 'label' },
  'pdfjs-show-comment-button': { name: () => t('editor.pdf.showNote'), as: 'label' },
  'pdfjs-comment-floating-button-label': { name: () => t('editor.pdf.addNote'), as: 'text' },
  'pdfjs-free-text2': { name: () => t('editor.pdf.text'), as: 'label' },
  'pdfjs-editor-remove-freetext-button': { name: () => t('editor.pdf.deleteText'), as: 'label' },
  'pdfjs-editor-freetext-added-alert': { name: () => t('editor.pdf.textAdded'), as: 'text' },
};

function label(element: Element) {
  const found = LABELS[element.getAttribute('data-l10n-id') ?? ''];
  if (!found) return;
  const name = found.name();
  if (found.as === 'text') element.textContent = name;
  else {
    element.setAttribute('aria-label', name);
    element.setAttribute('title', name);
  }
}

function labelAll(root: Element) {
  if (root.hasAttribute('data-l10n-id')) label(root);
  for (const element of root.querySelectorAll('[data-l10n-id]')) label(element);
}

const morrowL10n = {
  getLanguage: () => document.documentElement.lang || 'en',
  getDirection: () => 'ltr',
  get: async (ids: string | string[]) => {
    const one = (id: string) => LABELS[id]?.name() ?? '';
    return Array.isArray(ids) ? ids.map(one) : one(ids);
  },
  translate: async (element: Element) => labelAll(element),
  translateOnce: async (element: Element) => labelAll(element),
  destroy: async () => {},
  pause: () => {},
  resume: () => {},
};

export interface PdfViewHandle {
  // saves what is left to save and lets the pdf go
  destroy(): Promise<void>;
}

export async function mountPdf(
  shell: HTMLElement,
  fileId: string,
  editable: boolean,
): Promise<PdfViewHandle> {
  const session = getSession();
  const stored = await session.getFile(fileId);
  if (!stored) throw new Error('missing');
  // character maps, standard fonts and picture decoders are files of morrow's own, read only when a pdf needs
  // them, see pdfjsData in vite.config.ts. the worker resolves them from its own address, so they are whole urls
  const dataUrl = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href;
  const loading = getDocument({
    // pdf.js takes the bytes it is given to its worker, the copy keeps the stored ones intact
    data: new Uint8Array(stored.data.slice(0)),
    enableXfa: false,
    cMapUrl: dataUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: dataUrl('standard_fonts'),
    wasmUrl: dataUrl('wasm'),
  });
  const pdf: PDFDocumentProxy = await loading.promise;

  const bar = document.createElement('div');
  bar.className = 'pdf-bar';
  const frame = document.createElement('div');
  frame.className = 'pdf-frame';
  const container = document.createElement('div');
  container.className = 'pdf-scroll';
  const viewerElement = document.createElement('div');
  viewerElement.className = 'pdfViewer';
  container.append(viewerElement);
  frame.append(container);
  shell.prepend(bar, frame);
  // pdf.js names some buttons as it makes them and some only later, so anything new in the frame is named
  const labeller = new MutationObserver((records) => {
    for (const record of records)
      for (const added of record.addedNodes) if (added instanceof Element) labelAll(added);
  });
  labeller.observe(frame, { childList: true, subtree: true });

  // highlights need a pdf that can be written back, which a page only being read can't do
  const canHighlight = editable && session.canReplaceFiles;
  // set once saving is ready below, notes written before that are saved with the next change
  let noteChanged = () => {};
  const notes = pdfNotes(() => noteChanged());
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const viewer = new PDFViewer({
    container,
    viewer: viewerElement,
    eventBus,
    linkService,
    l10n: morrowL10n as never,
    annotationEditorMode: canHighlight ? AnnotationEditorType.NONE : AnnotationEditorType.DISABLE,
    annotationEditorHighlightColors: HIGHLIGHT_COLORS,
    // text selected without turning highlighting on offers a highlight button beside it. pdf.js reads this
    // option but leaves it out of its types
    ...({ enableHighlightFloatingButton: canHighlight } as object),
    ...(canHighlight ? { commentManager: notes.manager as never } : {}),
  });
  linkService.setViewer(viewer);
  // sticky notes stand on the pages themselves, and one is put there with a click while their button is on
  let placing = (_on: boolean) => {};
  const stickies = pdfStickies({
    pdf,
    eventBus,
    notes,
    editable: canHighlight,
    changed: () => noteChanged(),
    placed: () => placing(false),
  });
  // the pages fit the block's width. a block not yet in the window, or on a page being left, has none, and
  // fitting to that fails, so it waits until it has one
  const fit = () => {
    if (viewer.pagesCount && container.offsetParent && container.clientWidth > 0)
      viewer.currentScaleValue = 'page-width';
  };
  eventBus.on('pagesinit', fit);
  viewer.setDocument(pdf);
  linkService.setDocument(pdf, null);
  // and again when the window or a split pane changes its width
  const resize = new ResizeObserver(fit);
  resize.observe(container);

  // saving: the pdf with its highlights written over the stored one
  let timer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<void> | null = null;
  let dirty = false;
  const status = document.createElement('span');
  status.className = 'pdf-status';
  const save = async () => {
    timer = null;
    if (saving) await saving;
    if (!dirty) return;
    dirty = false;
    status.textContent = t('editor.pdf.saving');
    saving = (async () => {
      // cleared before saving, so a highlight made while this save runs is noticed and saved after it
      pdf.annotationStorage.resetModified();
      // the pdf as it was opened, plus every highlight there is now. with none left, as after the only one is
      // deleted, that is the pdf as it was opened
      const bytes =
        pdf.annotationStorage.size > 0
          ? writePdfNotes(await pdf.saveDocument(), stored.data.byteLength, NOTE_COLOR, stickies.rewritten())
          : await pdf.getData();
      const result = await session.replaceFile(fileId, bytes.slice().buffer);
      if (result.ok) {
        status.textContent = t('editor.pdf.saved');
      } else {
        dirty = true;
        status.textContent = '';
        toast(result.error, { tone: 'error' });
      }
    })().finally(() => (saving = null));
    await saving;
  };
  const changed = () => {
    dirty = true;
    status.textContent = t('editor.pdf.edited');
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void save(), SAVE_DELAY_MS);
  };
  noteChanged = changed;

  if (canHighlight) {
    const storage = pdf.annotationStorage as unknown as {
      onSetModified: () => void;
      remove(key: string): void;
      has(key: string): boolean;
    };
    storage.onSetModified = changed;
    // pdf.js counts a new highlight deleted again as no change at all, but it may already be in the saved pdf
    const remove = storage.remove.bind(storage);
    storage.remove = (key) => {
      const had = storage.has(key);
      remove(key);
      if (had) changed();
    };
    // highlighting picks text to mark, text is written straight on a page, and a note is an icon that opens to its
    // words. the first two are pdf.js's own, a note has no mode there
    const modes = [
      { mode: AnnotationEditorType.HIGHLIGHT, name: 'highlight', help: 'highlightHelp' },
      { mode: AnnotationEditorType.FREETEXT, name: 'text', help: 'textHelp' },
      { mode: null, name: 'note', help: 'noteHelp' },
    ] as const;
    const buttons = modes.map(({ mode, name, help }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `button small pdf-mode pdf-${name}`;
      button.setAttribute('aria-pressed', 'false');
      button.textContent = t(`editor.pdf.${name}`);
      button.title = t(`editor.pdf.${help}`);
      button.addEventListener('click', () => {
        const on = button.getAttribute('aria-pressed') !== 'true';
        viewer.annotationEditorMode = { mode: (on && mode) || AnnotationEditorType.NONE };
        placing(on && mode === null);
      });
      return { mode, button };
    });
    // escape puts the note away that was about to be placed, before it closes full view or anything else
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      placing(false);
    };
    placing = (on) => {
      stickies.setPlacing(on);
      buttons.at(-1)!.button.setAttribute('aria-pressed', String(on));
      window.removeEventListener('keydown', onEscape, true);
      if (on) window.addEventListener('keydown', onEscape, true);
    };
    // pdf.js changes mode itself too: the button beside selected text turns highlighting on, and escape or
    // clicking an existing highlight asks for a mode. its own viewer app answers these, here morrow does
    eventBus.on('showannotationeditorui', ({ mode }: { mode: number }) => {
      viewer.annotationEditorMode = { mode };
    });
    eventBus.on('switchannotationeditormode', (request: { mode: number }) => {
      viewer.annotationEditorMode = request;
    });
    eventBus.on('annotationeditormodechanged', ({ mode }: { mode: number }) => {
      for (const { mode: own, button } of buttons)
        if (own !== null) button.setAttribute('aria-pressed', String(mode === own));
      if (mode !== AnnotationEditorType.NONE) placing(false);
      shell.classList.toggle('is-highlighting', mode === AnnotationEditorType.HIGHLIGHT);
      shell.classList.toggle('is-writing', mode === AnnotationEditorType.FREETEXT);
    });
    bar.append(...buttons.map(({ button }) => button));
  }
  // full view: the pdf over the whole window, its bar and pages moved there and back, so what is highlighted
  // or written in one is the same in the other
  const name = document.createElement('span');
  name.className = 'pdf-name';
  name.textContent = stored.meta.name;
  const full = document.createElement('button');
  full.type = 'button';
  full.className = 'button small pdf-full-button';
  full.setAttribute('aria-pressed', 'false');
  full.textContent = t('editor.pdf.fullView');
  let overlay: HTMLElement | null = null;
  let mode: number = AnnotationEditorType.NONE;
  eventBus.on('annotationeditormodechanged', (changed: { mode: number }) => (mode = changed.mode));
  const onKey = (event: KeyboardEvent) => {
    // escape first leaves highlighting or writing text, then full view
    if (event.key !== 'Escape') return;
    // a note being written, or a highlight's own bar, takes escape for itself
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('.pdf-note-dialog, .freeTextEditor, .editToolbar')
    )
      return;
    event.preventDefault();
    if (mode !== AnnotationEditorType.NONE) viewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    else leave();
  };
  const enter = () => {
    overlay = document.createElement('div');
    overlay.className = 'media-pdf pdf-full';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', stored.meta.name);
    for (const kind of ['is-highlighting', 'is-writing'])
      overlay.classList.toggle(kind, shell.classList.contains(kind));
    overlay.append(bar, frame);
    document.body.append(overlay);
    full.textContent = t('editor.pdf.exitFullView');
    full.setAttribute('aria-pressed', 'true');
    window.addEventListener('keydown', onKey, true);
    container.focus({ preventScroll: true });
  };
  const leave = () => {
    if (!overlay) return;
    window.removeEventListener('keydown', onKey, true);
    shell.prepend(bar, frame);
    overlay.remove();
    overlay = null;
    full.textContent = t('editor.pdf.fullView');
    full.setAttribute('aria-pressed', 'false');
  };
  // the classes for what mode is on follow the pdf into full view
  const mirror = new MutationObserver(() => {
    if (!overlay) return;
    for (const kind of ['is-highlighting', 'is-writing'])
      overlay.classList.toggle(kind, shell.classList.contains(kind));
  });
  mirror.observe(shell, { attributes: true, attributeFilter: ['class'] });
  full.addEventListener('click', () => (overlay ? leave() : enter()));
  container.tabIndex = -1;
  bar.prepend(name);
  bar.append(status, full);

  return {
    async destroy() {
      leave();
      mirror.disconnect();
      placing(false);
      stickies.destroy();
      notes.destroy();
      resize.disconnect();
      labeller.disconnect();
      if (timer) {
        clearTimeout(timer);
        await save().catch(() => undefined);
      } else if (saving) await saving;
      // a viewer let go of before its first page was read would report the pdf as broken
      await viewer.firstPagePromise?.catch(() => undefined);
      // the viewer listens to the whole window for text being selected, which has to stop with it
      viewer.setDocument(null as never);
      linkService.setDocument(null, null);
      await loading.destroy();
    },
  };
}
