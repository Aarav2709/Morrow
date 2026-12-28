import { Extension, mergeAttributes, Node } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as ProseNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { FileMeta } from '../../core/model';
import { fileBlocks, withoutExtension, writtenAlt } from '../../core/files';
import { mimeType } from '../../core/importer';
import { pageIdFromHref } from '../../core/links';
import { carriesFiles, copiedNames, draggedFiles, vaultFilesIn } from '../fileDrag';
import { downloadFile, fileUrl, formatBytes, storeFiles, storePasted } from '../platform/attachments';
import { desktop, nativeFileUrl, openExternal, vaultFileAt } from '../platform/desktop';
import { activeRoute } from '../router';
import { BlocksSelection } from './BlocksSelection';
import { getSession } from '../workspace';
import { t } from '../i18n';
import type { PdfViewHandle } from './PdfView';
import { mediaInList } from './listMedia';
import { drawnScale, PAGE_SCROLLER } from './pagePlace';
import { getPreferences } from '../platform/preferences';
import { toast } from '../ui';

export const Image = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      fileId: { default: null, parseHTML: (element) => element.getAttribute('data-file-id') },
      // an image on the web or at a path morrow could not find, kept as written
      src: { default: null, parseHTML: (element) => element.getAttribute('data-src') },
      alt: { default: '', parseHTML: (element) => element.getAttribute('alt') ?? '' },
      // the words under the picture
      caption: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-caption') ??
          element.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ??
          '',
        renderHTML: (attributes) => (attributes.caption ? { 'data-caption': attributes.caption } : {}),
      },
      // where a picture narrower than the page sits, null for the middle
      align: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-align');
          return value === 'left' || value === 'right' ? value : null;
        },
        renderHTML: (attributes) => (attributes.align ? { 'data-align': attributes.align } : {}),
      },
      // the page or website a click on it opens
      link: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-link') ?? linkAround(element),
        renderHTML: (attributes) => (attributes.link ? { 'data-link': attributes.link } : {}),
      },
      // the width the picture was dragged to, null to fit the page
      width: {
        default: null,
        parseHTML: (element) => Number(element.getAttribute('width')) || null,
        renderHTML: (attributes) => (attributes.width ? { width: String(attributes.width) } : {}),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'img[data-file-id]' },
      { tag: 'img[data-src]' },
      // a picture pasted from the web or another app, such as notion, saved into the vault once it lands. one
      // that is in the vault already is shown from there
      {
        tag: 'img',
        getAttrs: (element) => {
          const fileId = vaultFileAt(element.getAttribute('src') ?? '');
          const src = fileId ? null : pastedImageSrc(element);
          const caption = element.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ?? '';
          return fileId || src
            ? { fileId, src, alt: element.getAttribute('alt') ?? '', caption, link: linkAround(element) }
            : false;
        },
      },
    ];
  },

  // a picture from the web keeps its address when copied, so other apps can show it too. the vault's own
  // pictures are put in the copy by copyWithImages
  renderHTML({ node, HTMLAttributes }) {
    const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        'data-file-id': node.attrs.fileId,
        'data-src': node.attrs.src,
        ...(!node.attrs.fileId && /^https?:\/\//i.test(src) ? { src } : {}),
        alt: node.attrs.alt,
      }),
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('figure');
      dom.className = 'image-block is-loading';
      dom.contentEditable = 'false';
      const img = document.createElement('img');
      img.alt = String(node.attrs.alt ?? '');
      img.draggable = false;
      if (node.attrs.fileId) dom.dataset.fileId = String(node.attrs.fileId);
      // a double click shows the picture over the whole window, see Lightbox
      img.addEventListener('dblclick', (event) => {
        event.preventDefault();
        dom.dispatchEvent(new CustomEvent('morrow:lightbox', { bubbles: true, detail: dom }));
      });
      const frame = document.createElement('span');
      frame.className = 'image-frame';
      frame.appendChild(img);
      dom.appendChild(frame);
      const src = typeof node.attrs.src === 'string' ? node.attrs.src : null;
      const video = src && !node.attrs.fileId ? youtubeId(src) : null;
      const post = src && !node.attrs.fileId ? postId(src) : null;
      if (video || post) {
        const content = document.createElement('div');
        content.className = 'media-content';
        frame.classList.add('media-frame');
        frame.replaceChildren(content);
        dom.className = `image-block media-block media-${video ? 'youtube' : 'post'}`;
        if (video) youtubeEmbed(content, video);
        else postEmbed(content, src!, post!);
        const place = sizeAndPlace(
          { dom, frame, sized: frame, least: 240, ...(post ? { most: POST_WIDTH } : {}) },
          node,
          getPos,
          editor,
        );
        const words = captionUnder(dom, node, getPos, editor);
        return {
          dom,
          // moved, made wider or given a caption, it stays as it is rather than being loaded again
          update: (updated) => {
            if (updated.type !== node.type || updated.attrs.src !== src || updated.attrs.fileId) return false;
            place(updated);
            words.show(updated);
            return true;
          },
          stopEvent: () => true,
          ignoreMutation: () => true,
          destroy: words.destroy,
        };
      }
      const local = src && !node.attrs.fileId ? localMediaUrl(src) : null;
      const kind = local ? mediaKind(src!) : null;
      const place =
        kind === 'audio'
          ? null
          : sizeAndPlace(
              { dom, frame, sized: kind === 'video' ? frame : img, least: 60 },
              node,
              getPos,
              editor,
            );
      // set to a side, given a caption or linked to, it stays as it is rather than being loaded again
      const updates = (show: (node: ProseNode) => void) => (updated: ProseNode) => {
        const { attrs } = updated;
        if (updated.type !== node.type || attrs.src !== node.attrs.src || attrs.fileId !== node.attrs.fileId)
          return false;
        place?.(updated);
        show(updated);
        return true;
      };
      const picture = () => {
        const notes = pictureNotes(dom, frame, img, node, getPos, editor);
        return { dom, ...notes.view, update: updates(notes.show) };
      };
      if (local) {
        dom.classList.remove('is-loading');
        if (kind === 'audio' || kind === 'video') {
          const player = document.createElement(kind);
          player.controls = true;
          player.preload = 'metadata';
          player.src = local;
          player.addEventListener('error', () => dom.classList.add('is-missing'));
          if (kind === 'video') img.replaceWith(player);
          else frame.replaceWith(player);
          const words = captionUnder(dom, node, getPos, editor);
          return {
            dom,
            update: updates(words.show),
            stopEvent: (event) => event.target === player || words.owns(event.target),
            ignoreMutation: () => true,
            destroy: words.destroy,
          };
        }
        img.src = local;
        img.addEventListener('error', () => {
          dom.classList.add('is-missing');
          dom.textContent = t('editor.imageNotFound', { src: src! });
        });
        return picture();
      }
      if (!node.attrs.fileId && src) {
        // pictures from the web are only fetched when asked, opening a page never contacts anyone
        dom.classList.remove('is-loading');
        const remote = /^https:\/\//i.test(src);
        const box = document.createElement('div');
        box.className = 'image-remote';
        const label = document.createElement('span');
        label.textContent = remote
          ? t('editor.imageFrom', { host: safeHost(src) })
          : t('editor.imageNotFound', { src });
        box.append(label);
        if (remote) {
          const load = document.createElement('button');
          load.type = 'button';
          load.className = 'button small';
          load.textContent = t('editor.loadImage');
          load.addEventListener('click', (event) => {
            event.preventDefault();
            img.src = src;
            box.remove();
          });
          box.append(load);
        }
        dom.prepend(box);
        return picture();
      }
      img.addEventListener('error', () => {
        dom.classList.add('is-missing');
        dom.textContent = t('editor.imageMissing');
      });
      void fileUrl(String(node.attrs.fileId ?? '')).then((url) => {
        dom.classList.remove('is-loading');
        if (url) img.src = url;
        else {
          dom.classList.add('is-missing');
          dom.textContent = t('editor.imageMissing');
        }
      });
      return picture();
    };
  },
});

// the website a pasted picture was linked to. one that only opens itself larger has no link worth keeping
function linkAround(element: Element): string | null {
  const href = element.closest('a')?.getAttribute('href') ?? '';
  return /^https?:/i.test(href) && !/\.(png|jpe?g|gif|webp|svg|avif)([?#]|$)/i.test(href) ? href : null;
}

type NodePos = () => number | undefined;

interface Sizes {
  // the block, as wide as the page
  dom: HTMLElement;
  // what the bars sit on
  frame: HTMLElement;
  // what gets the width, a picture itself or the frame around a video
  sized: HTMLElement;
  least: number;
  most?: number;
}

// x draws a post no wider than this
const POST_WIDTH = 550;

// what is known about a picture, a video, a post, a website or the caption of code, changed from its own view
const CHANGED_HERE = new Set(['image', 'codeBlock', 'webEmbed']);
function saveImage(editor: Editor, getPos: NodePos, attrs: Record<string, unknown>): void {
  const pos = getPos();
  const current = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
  if (typeof pos !== 'number' || !current || !CHANGED_HERE.has(current.type.name)) return;
  if (Object.entries(attrs).every(([key, value]) => current.attrs[key] === value)) return;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }));
}

// where a picture, a video or a post sits in the page and how wide it is, with a bar at each side that drags it
// smaller or larger. a centred one grows both ways, one set to a side grows from that side. gives back what
// shows a later version of the same block
export function sizeAndPlace(
  { dom, frame, sized, least, most = Infinity }: Sizes,
  node: ProseNode,
  getPos: NodePos,
  editor: Editor,
): (node: ProseNode) => void {
  let align: 'left' | 'right' | null = null;
  const show = ({ attrs }: ProseNode) => {
    sized.style.width = typeof attrs.width === 'number' ? `${attrs.width}px` : '';
    align = attrs.align === 'left' || attrs.align === 'right' ? attrs.align : null;
    for (const side of ['left', 'right']) dom.classList.toggle(`is-align-${side}`, align === side);
  };
  show(node);
  if (!editor.isEditable) return show;
  for (const side of ['left', 'right'] as const) {
    const handle = document.createElement('span');
    handle.className = `image-resize is-${side}`;
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const scale = drawnScale(dom);
      const start = sized.getBoundingClientRect().width / scale;
      const widest = Math.min(most, dom.getBoundingClientRect().width / scale);
      let next = start;
      // a website in the frame would take the pointer while it passes over it
      dom.classList.add('is-resizing');
      const onMove = (move: PointerEvent) => {
        const delta = ((move.clientX - startX) / scale) * (side === 'right' ? 1 : -1) * (align ? 1 : 2);
        next = Math.round(Math.min(widest, Math.max(Math.min(least, widest), start + delta)));
        sized.style.width = `${next}px`;
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        dom.classList.remove('is-resizing');
        // as wide as it can be is the same as no width at all
        if (next !== start) saveImage(editor, getPos, { width: next >= widest - 2 ? null : next });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    frame.appendChild(handle);
  }
  return show;
}

// the words under a picture, a video, a post or a block of code, shown when there are some or when they are asked for from the
// block's menu
export function captionUnder(dom: HTMLElement, node: ProseNode, getPos: NodePos, editor: Editor) {
  const caption = document.createElement('figcaption');
  caption.className = 'image-caption';
  caption.textContent = String(node.attrs.caption ?? '');
  caption.dataset.placeholder = t('editor.captionPlaceholder');
  caption.hidden = !node.attrs.caption;
  if (editor.isEditable) {
    caption.contentEditable = 'plaintext-only';
    caption.spellcheck = true;
    caption.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        caption.blur();
      }
    });
    caption.addEventListener('blur', () => {
      const words = (caption.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!words) caption.hidden = true;
      saveImage(editor, getPos, { caption: words });
    });
  }
  dom.appendChild(caption);
  // the block's menu asks for a caption on this picture
  const onAsk = (event: Event) => {
    if (!dom.isConnected || !(event.target instanceof globalThis.Node) || !event.target.contains(dom)) return;
    if ((event as CustomEvent<number>).detail !== getPos()) return;
    caption.hidden = false;
    requestAnimationFrame(() => {
      caption.focus();
      const range = document.createRange();
      range.selectNodeContents(caption);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  };
  document.addEventListener('morrow:caption', onAsk);
  return {
    show: ({ attrs }: ProseNode) => {
      const words = String(attrs.caption ?? '');
      if (caption.contains(document.activeElement) || caption.textContent === words) return;
      caption.textContent = words;
      caption.hidden = !words;
    },
    owns: (target: EventTarget | null) => target instanceof globalThis.Node && caption.contains(target),
    destroy: () => document.removeEventListener('morrow:caption', onAsk),
  };
}

// a picture's caption and its alt text, which describes it to someone who can't see it, behind a small ALT badge
function pictureNotes(
  dom: HTMLElement,
  frame: HTMLElement,
  img: HTMLImageElement,
  node: ProseNode,
  getPos: NodePos,
  editor: Editor,
) {
  // the caption lines up with the sides of the picture rather than of the page
  const holder = document.createElement('div');
  holder.className = 'image-holder';
  frame.replaceWith(holder);
  holder.append(frame);
  const caption = captionUnder(holder, node, getPos, editor);
  let link = '';
  const showLink = ({ attrs }: ProseNode) => {
    link = String(attrs.link ?? '');
    dom.classList.toggle('is-linked', !!link);
    img.title = pageIdFromHref(link) ? t('editor.openLink') : link;
  };
  showLink(node);
  img.addEventListener('click', (event) => {
    if (!link || event.button !== 0) return;
    event.preventDefault();
    dom.dispatchEvent(new CustomEvent('morrow:picture-open', { bubbles: true, detail: { link, event } }));
  });
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'image-alt-badge';
  badge.textContent = 'ALT';
  let alt = '';
  const showAlt = (updated: ProseNode) => {
    const { attrs } = updated;
    alt = writtenAlt(updated.attrs.alt, updated.attrs.fileId);
    img.alt = String(attrs.alt ?? '');
    badge.classList.toggle('has-alt', !!alt);
    badge.title = alt || t('editor.altAdd');
  };
  showAlt(node);
  let box: HTMLElement | null = null;
  const close = () => {
    box?.remove();
    box = null;
  };
  const openAlt = () => {
    if (box) return close();
    box = document.createElement('div');
    box.className = 'image-alt-box';
    const input = document.createElement('textarea');
    input.rows = 2;
    input.value = alt;
    input.placeholder = t('editor.altPlaceholder');
    input.readOnly = !editor.isEditable;
    input.addEventListener('keydown', (key) => {
      if (key.key === 'Enter' && !key.shiftKey) {
        key.preventDefault();
        input.blur();
      } else if (key.key === 'Escape') {
        key.preventDefault();
        input.value = alt;
        input.blur();
      }
    });
    input.addEventListener('blur', () => {
      const words = input.value.replace(/\s+/g, ' ').trim();
      if (editor.isEditable && words !== alt) saveImage(editor, getPos, { alt: words });
      close();
    });
    box.appendChild(input);
    frame.appendChild(box);
    input.focus();
  };
  badge.addEventListener('mousedown', (event) => event.preventDefault());
  badge.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openAlt();
  });
  // the block's menu asks to describe this picture
  const onAsk = (event: Event) => {
    if (!dom.isConnected || !(event.target instanceof globalThis.Node) || !event.target.contains(dom)) return;
    if ((event as CustomEvent<number>).detail === getPos()) requestAnimationFrame(openAlt);
  };
  document.addEventListener('morrow:alt', onAsk);
  frame.appendChild(badge);
  const own = (target: EventTarget | null) =>
    caption.owns(target) ||
    (target instanceof globalThis.Node && (badge.contains(target) || !!box?.contains(target)));
  return {
    show: (updated: ProseNode) => {
      caption.show(updated);
      showAlt(updated);
      showLink(updated);
    },
    view: {
      stopEvent: (event: Event) => own(event.target),
      // a picture has nothing the editor reads back from it, the caption and alt text are saved by themselves.
      // reading its changes rebuilt the picture each time it loaded
      ignoreMutation: () => true,
      destroy: () => {
        caption.destroy();
        document.removeEventListener('morrow:alt', onAsk);
      },
    },
  };
}

// another picture in the place of one, which keeps its width, its side, its caption and its link
export async function replacePicture(editor: Editor, pos: number, file: File): Promise<void> {
  const before = editor.state.doc.nodeAt(pos);
  const [stored] = await storeFiles([file]);
  if (!stored || editor.isDestroyed) return;
  const node = editor.state.doc.nodeAt(pos);
  // the page changed above it while the picture was being picked
  if (node?.type.name !== 'image' || node.attrs.fileId !== before?.attrs.fileId) {
    toast(t('editor.replaceMoved'), { tone: 'error' });
    return;
  }
  const alt = writtenAlt(node.attrs.alt, node.attrs.fileId) || withoutExtension(stored.name);
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, fileId: stored.id, src: null, alt }),
  );
}

export const FileAttachment = Node.create({
  name: 'fileAttachment',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      fileId: { default: null, parseHTML: (element) => element.getAttribute('data-file-id') },
      name: { default: 'file', parseHTML: (element) => element.textContent ?? 'file' },
      size: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-file-attachment]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-file-attachment': '', 'data-file-id': node.attrs.fileId }),
      String(node.attrs.name ?? 'file'),
    ];
  },

  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'file-block';
      dom.contentEditable = 'false';
      const name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = String(node.attrs.name ?? 'file');
      const meta = document.createElement('span');
      meta.className = 'file-meta';
      const showSize = ({ attrs }: ProseNode) => {
        meta.textContent = typeof attrs.size === 'number' ? formatBytes(attrs.size) : '';
      };
      showSize(node);
      // a pdf stays where it was read to and a song plays on while the block is linked to
      const update = (updated: ProseNode) => {
        const { attrs } = updated;
        if (
          updated.type !== node.type ||
          attrs.fileId !== node.attrs.fileId ||
          attrs.name !== node.attrs.name
        )
          return false;
        showSize(updated);
        return true;
      };
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'file-save';
      save.textContent = t('editor.saveACopy');
      save.addEventListener('click', (event) => {
        event.preventDefault();
        void downloadFile(String(node.attrs.fileId ?? ''));
      });
      dom.append(name, meta, save);
      // sound, video and pdfs play right on the page
      const kind = mediaKind(String(node.attrs.name ?? ''));
      if (!kind) return { dom, update };
      if (kind === 'pdf')
        return { ...pdfView(dom, String(node.attrs.fileId ?? ''), editor.isEditable), update };
      const shell = document.createElement('div');
      shell.className = `media-block media-${kind}`;
      shell.contentEditable = 'false';
      const player = document.createElement(kind === 'audio' ? 'audio' : 'video');
      player.controls = true;
      player.preload = 'metadata';
      dom.classList.add('is-compact');
      shell.append(player, dom);
      void fileUrl(String(node.attrs.fileId ?? '')).then((url) => {
        if (url) player.src = url;
        else shell.classList.add('is-missing');
      });
      return {
        dom: shell,
        update,
        stopEvent: (event) => event.target === player,
        ignoreMutation: () => true,
      };
    };
  },
});

// a pdf shown by morrow, where its text can be highlighted. the viewer loads with pdf.js the first time a page
// shows a pdf, and anything it still has to save is saved when the block goes away
function pdfView(dom: HTMLElement, fileId: string, editable: boolean) {
  const shell = document.createElement('div');
  shell.className = 'media-block media-pdf is-loading';
  shell.contentEditable = 'false';
  dom.classList.add('is-compact');
  shell.append(dom);
  // the editor lets a block be dragged anywhere on it, which in a pdf would carry the block off rather than
  // select the text to highlight. pressed on the pdf it can't be dragged, from its name row it still can
  shell.addEventListener('pointerdown', (event) => {
    if (event.target instanceof globalThis.Node && dom.contains(event.target)) return;
    const draggable = shell.draggable;
    shell.draggable = false;
    const restore = () => {
      shell.draggable = draggable;
      window.removeEventListener('pointerup', restore, true);
      window.removeEventListener('pointercancel', restore, true);
    };
    window.addEventListener('pointerup', restore, true);
    window.addEventListener('pointercancel', restore, true);
  });
  let handle: PdfViewHandle | null = null;
  let gone = false;
  void import('./PdfView')
    .then(({ mountPdf }) => mountPdf(shell, fileId, editable))
    .then((mounted) => {
      shell.classList.remove('is-loading');
      if (gone) void mounted.destroy();
      else handle = mounted;
    })
    .catch(() => {
      shell.classList.remove('is-loading');
      shell.classList.add('is-missing');
    });
  return {
    dom: shell,
    // the viewer takes its own clicks, keys and selections, the name and save button stay the editor's
    stopEvent: (event: Event) => event.target instanceof globalThis.Node && !dom.contains(event.target),
    ignoreMutation: () => true,
    destroy: () => {
      gone = true;
      void handle?.destroy();
    },
  };
}

// a youtube video written as a picture, ![](https://www.youtube.com/watch?v=…), the way obsidian embeds one
const YOUTUBE =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i;

export function youtubeId(src: string): string | null {
  return YOUTUBE.exec(src)?.[1] ?? null;
}

// like pictures from the web, the video only loads once asked, so opening a page never contacts anyone
// a youtube video shows as its picture with a play button, and plays in the page when clicked. it is a
// real link to the video, so a page exported to pdf keeps it clickable
function youtubeEmbed(dom: HTMLElement, id: string): void {
  const card = document.createElement('a');
  card.className = 'youtube-card';
  card.href = `https://www.youtube.com/watch?v=${id}`;
  card.title = t('editor.playVideo');
  card.setAttribute('aria-label', t('editor.videoFrom', { host: 'YouTube' }));
  const thumb = document.createElement('img');
  thumb.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  thumb.alt = '';
  thumb.draggable = false;
  thumb.addEventListener('error', () => card.classList.add('no-thumbnail'));
  const play = document.createElement('span');
  play.className = 'youtube-play';
  play.innerHTML =
    '<svg viewBox="0 0 68 48" width="68" height="48" aria-hidden="true"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.4 34 .4 34 .4s-21.2 0-26.5 1.3a8.5 8.5 0 0 0-6 6C.2 13 .2 24 .2 24s0 11 1.3 16.3a8.5 8.5 0 0 0 6 6c5.3 1.3 26.5 1.3 26.5 1.3s21.2 0 26.5-1.3a8.5 8.5 0 0 0 6-6c1.3-5.3 1.3-16.3 1.3-16.3s0-11-1.3-16.3z" fill="#f00"/><path d="M45 24 27 14v20" fill="#fff"/></svg>';
  card.append(thumb, play);
  card.addEventListener('click', (event) => {
    event.preventDefault();
    // ctrl or cmd click opens it on youtube instead
    if (event.ctrlKey || event.metaKey) {
      openExternal(card.href);
      return;
    }
    const player = document.createElement('iframe');
    loadFrame(player, `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`);
    player.title = 'YouTube';
    player.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    player.allowFullscreen = true;
    player.referrerPolicy = 'strict-origin-when-cross-origin';
    dom.replaceChildren(player);
  });
  dom.append(card);
}

// a frame of a website loads once the window has been told to let it in. the window stops every page that
// isn't morrow, and on a mac it is asked about frames too, which left a video or a post a blank box there
function loadFrame(frame: HTMLIFrameElement, src: string): void {
  const go = () => {
    frame.src = src;
  };
  if (desktop?.allowFrame) void desktop.allowFrame(src).then(go, go);
  else go();
}

// a post on x, or twitter as it was, written as a picture, ![](https://x.com/name/status/…), the way obsidian
// embeds one
const POST =
  /^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/(?:\w{1,15}|i\/web|i)\/status(?:es)?\/(\d{1,20})/i;

export function postId(src: string): string | null {
  return POST.exec(src)?.[1] ?? null;
}

// a post shows as a link to it, and loads from x by itself unless web content waits to be asked for in Settings.
// x's own embed tells the page how tall the post is, so the frame fits it
function postEmbed(dom: HTMLElement, src: string, id: string): void {
  const card = document.createElement('a');
  card.className = 'post-card';
  card.href = src;
  card.setAttribute('aria-label', t('editor.postOnX'));
  const label = document.createElement('span');
  label.className = 'post-card-label';
  label.textContent = t('editor.postOnX');
  const link = document.createElement('span');
  link.className = 'post-card-link';
  link.textContent = src.replace(/^https?:\/\//i, '');
  const load = document.createElement('span');
  load.className = 'button small';
  load.textContent = t('editor.showPost');
  card.append(label, link, load);
  const show = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const frame = document.createElement('iframe');
    frame.className = 'post-frame';
    loadFrame(
      frame,
      `https://platform.twitter.com/embed/Tweet.html?id=${id}&dnt=true&theme=${dark ? 'dark' : 'light'}`,
    );
    frame.title = t('editor.postOnX');
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    // the frame is made as tall as the post, as x's own widget does, so it never scrolls inside the page
    frame.setAttribute('scrolling', 'no');
    const resize = (message: MessageEvent) => {
      if (!frame.isConnected) {
        window.removeEventListener('message', resize);
        return;
      }
      if (message.source !== frame.contentWindow || message.origin !== 'https://platform.twitter.com') return;
      const data: unknown = typeof message.data === 'string' ? safeJson(message.data) : message.data;
      const embed = (
        data as { 'twttr.embed'?: { method?: string; params?: Array<{ height?: number }> } } | null
      )?.['twttr.embed'];
      const height = embed?.method === 'twttr.private.resize' ? embed.params?.[0]?.height : undefined;
      if (typeof height === 'number' && height > 0) frame.style.height = `${Math.ceil(height)}px`;
    };
    window.addEventListener('message', resize);
    dom.replaceChildren(frame);
  };
  card.addEventListener('click', (event) => {
    event.preventDefault();
    // ctrl or cmd click opens it on x instead
    if (event.ctrlKey || event.metaKey) {
      openExternal(src);
      return;
    }
    show();
  });
  dom.append(card);
  // shown straight away unless web content waits to be asked for in Settings
  if (getPreferences().webContent) show();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// a picture, sound or video elsewhere on the computer, shown from where it is: a file:// address, a full path
// or one relative to the page, like ../Videos/talk.mp4
function localMediaUrl(src: string): string | null {
  const value = src.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^file:/i.test(value) && !/^[a-z]:[\\/]/i.test(value))
    return null;
  let absolute: string;
  if (/^file:/i.test(value)) {
    try {
      absolute = decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  } else if (value.startsWith('/') || /^[a-z]:[\\/]/i.test(value)) absolute = value;
  else if (/^\.{1,2}[\\/]/.test(value)) {
    const session = getSession();
    const route = activeRoute();
    const page = route.name === 'page' ? session.pathOf(route.id) : null;
    if (!session.location) return null;
    absolute = `${session.location}/${page ? page.split('/').slice(0, -1).join('/') : ''}/${value}`;
  } else return null;
  const parts: string[] = [];
  for (const part of absolute.replace(/\\/g, '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  // a windows drive keeps its colon, C:/Videos/talk.mp4
  const path = parts
    .map(encodeURIComponent)
    .join('/')
    .replace(/^([a-z])%3A/i, '$1:');
  return nativeFileUrl('local', path);
}

export function mediaKind(name: string): 'audio' | 'video' | 'pdf' | null {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba'].includes(extension)) return 'audio';
  if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(extension)) return 'video';
  if (extension === 'pdf') return 'pdf';
  return null;
}

function safeHost(src: string): string {
  try {
    return new URL(src).host;
  } catch {
    return 'the web';
  }
}

// stores the files first and only then inserts blocks that point at them
export async function insertFiles(
  editor: Editor,
  files: File[],
  at?: number,
  dropped = false,
): Promise<void> {
  insertStored(editor, await storeFiles(files), at, dropped);
}

// blocks that show files kept in the vault
export function insertStored(editor: Editor, stored: FileMeta[], at?: number, dropped = false): void {
  if (stored.length === 0 || editor.isDestroyed) return;
  const position = Math.min(at ?? editor.state.selection.to, editor.state.doc.content.size);
  const blocks = fileBlocks(stored);
  const media = blocks.map((node) => editor.schema.nodeFromJSON(node));
  const inList = mediaInList(editor.state, position, media, dropped);
  if (inList) {
    editor.view.dispatch(inList.scrollIntoView());
    editor.commands.focus();
    return;
  }
  // the empty line after the media takes the cursor, so typing never replaces the new block
  editor
    .chain()
    .focus()
    .insertContentAt(position, [...blocks, { type: 'paragraph' }])
    .run();
}

function filesFrom(data: DataTransfer | null): File[] {
  return data ? Array.from(data.files) : [];
}

// pictures pasted by address: on the web, held in the address itself, or a file on this computer the way
// word and libreoffice put the pictures among the words they copy
const PASTED_IMAGE = /^(https?:\/\/|data:image\/|file:\/\/)/i;

// an address as pasted, made whole: //host/path, which a web page means as https, gets it written out
export function pastedSrc(src: string): string {
  const trimmed = src.trim();
  return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
}

// the address of a pasted picture. pages that load pictures as they scroll keep a tiny stand in as its src
// and the real one in data-src, and a picture in several sizes may have only srcset, its first is taken
const LAZY_SOURCES = ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc'];
export function pastedImageSrc(element: HTMLElement): string | null {
  const src = pastedSrc(element.getAttribute('src') ?? '');
  const placeholder = !src || /^data:image\/(gif|svg)/i.test(src);
  const lazy = LAZY_SOURCES.map((name) => pastedSrc(element.getAttribute(name) ?? '')).find((value) =>
    /^https?:\/\//i.test(value),
  );
  const sets = [
    element.getAttribute('srcset'),
    ...Array.from(element.parentElement?.matches('picture') ? element.parentElement.children : [])
      .filter((child) => child.tagName === 'SOURCE')
      .map((child) => child.getAttribute('srcset')),
  ];
  const fromSet = sets
    .map((set) => pastedSrc(set?.split(',')[0]?.trim().split(/\s+/)[0] ?? ''))
    .find((value) => /^https?:\/\//i.test(value));
  const chosen = placeholder ? (lazy ?? fromSet ?? src) : src;
  return chosen && PASTED_IMAGE.test(chosen) ? chosen : null;
}

// notion shows pictures through an address of its own, notion.so/image/ with the picture's real address
// inside it. the real one is tried first, the outer one only answers people signed in to notion
export function innerImageUrl(src: string): string | null {
  const found = /^https:\/\/(?:www\.)?notion\.so\/image\/([^?#]+)/i.exec(src);
  if (!found) return null;
  try {
    const inner = decodeURIComponent(found[1]!);
    return /^https?:\/\//i.test(inner) ? inner : null;
  } catch {
    return null;
  }
}

// the bytes of a picture pasted by its address, or held in the address itself
async function pastedImage(src: string): Promise<File | null> {
  try {
    const inline = /^data:(image\/[\w.+-]+);base64,(.*)$/is.exec(src);
    if (inline) {
      const binary = atob(inline[2]!.replace(/\s+/g, ''));
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const type = inline[1]!.toLowerCase();
      return new File([bytes], `image.${type.split('/')[1]!.replace('svg+xml', 'svg')}`, { type });
    }
    if (src.startsWith('data:')) return null;
    if (/^file:/i.test(src)) {
      const bytes = await desktop?.readPastedPicture?.(src);
      if (!bytes) return null;
      const name = decodeURIComponent(src.split(/[\\/]/).pop() ?? '') || 'image.png';
      return new File([bytes.slice().buffer as ArrayBuffer], name, { type: mimeType(name) });
    }
    const inner = innerImageUrl(src);
    for (const address of inner ? [inner, src] : [src]) {
      const fetched = desktop?.fetchImage ? await desktop.fetchImage(address).catch(() => null) : null;
      if (!fetched) continue;
      // named after the picture itself, not the address it came through
      const name = decodeURIComponent(new URL(inner ?? address).pathname.split('/').pop() ?? '') || 'image';
      return new File([fetched.data], name, { type: fetched.type });
    }
    return null;
  } catch {
    return null;
  }
}

// pictures that came in by address are saved into the vault and pointed at there. one that cannot be
// fetched stays as a link to the web, with its button to load it
async function adoptPastedImages(editor: Editor, sources: string[]): Promise<void> {
  for (const src of sources) {
    const file = await pastedImage(src);
    const stored = file ? await storeFiles([file]) : [];
    if (!stored[0] || editor.isDestroyed) continue;
    const { tr } = editor.state;
    tr.doc.descendants((node, pos) => {
      if (node.type.name === 'image' && !node.attrs.fileId && node.attrs.src === src)
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, fileId: stored[0]!.id, src: null });
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  // a picture that stayed as a data address would fill the page's markdown with it
  if (editor.isDestroyed) return;
  const { tr } = editor.state;
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'image' && !node.attrs.fileId && String(node.attrs.src ?? '').startsWith('data:'))
      tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + node.nodeSize));
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

function pastedSources(slice: Slice): string[] {
  const sources = new Set<string>();
  slice.content.descendants((node) => {
    if (node.type.name === 'image' && !node.attrs.fileId && PASTED_IMAGE.test(String(node.attrs.src ?? '')))
      sources.add(String(node.attrs.src));
  });
  return [...sources];
}

function bytesToBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function pictureSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size.width && size.height ? size : null;
  } catch {
    return null;
  }
}

// the browser copies pictures as references only morrow understands. once the copy is done the clipboard is
// written again with the pictures inside it, so pasting into another app brings them along with the words
async function copyWithImages(view: EditorView, slice: Slice): Promise<void> {
  const images: ProseNode[] = [];
  slice.content.descendants((node) => {
    if (node.type.name === 'image' && node.attrs.fileId) images.push(node);
  });
  const lone = slice.content.childCount === 1 && slice.content.firstChild?.type.name === 'image';
  if (images.length === 0 || lone) return;
  // the same html and text the browser was given, so pasting back into morrow still works as before
  const { dom: container, text } = view.serializeForClipboard(slice);
  for (const img of container.querySelectorAll<HTMLImageElement>('img[data-file-id]')) {
    const file = await getSession().getFile(img.dataset.fileId ?? '');
    if (!file) continue;
    img.src = `data:${file.meta.type};base64,${bytesToBase64(file.data)}`;
    // a size in the html of its own, apps that read only the width drew the picture as a thin line
    const size = await pictureSize(new Blob([file.data], { type: file.meta.type }));
    if (size) {
      const width = Math.min(Number(img.getAttribute('width')) || size.width, size.width, 720);
      const height = Math.round((size.height * width) / size.width);
      img.setAttribute('width', String(width));
      img.setAttribute('height', String(height));
      img.style.width = `${width}px`;
      img.style.height = `${height}px`;
    }
  }
  if (desktop?.copyRich) await desktop.copyRich(text, container.innerHTML);
  else
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([container.innerHTML], { type: 'text/html' }),
      }),
    ]);
}

// picked blocks are copied whole, wherever on the page they are. pictures then go to other apps as part of the
// copied html
function copyBlocks(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const { selection } = view.state;
  if (selection.empty) return false;
  const picked = selection instanceof BlocksSelection;
  const slice = selection.content();
  let pictures = false;
  slice.content.descendants((node) => {
    if (node.type.name === 'image' && node.attrs.fileId) pictures = true;
    return !pictures;
  });
  // picked blocks, or words with pictures among them, are written here rather than left to the web view, so the
  // copy with the pictures inside it that follows is the only other write
  if ((picked || pictures) && event.clipboardData) {
    const { dom, text } = view.serializeForClipboard(slice);
    event.clipboardData.clearData();
    event.clipboardData.setData('text/html', dom.innerHTML);
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    if (cut) {
      const { tr } = view.state;
      if (picked) tr.deleteSelection();
      else tr.delete(selection.from, selection.to);
      view.dispatch(tr.scrollIntoView());
    }
  }
  if (pictures) setTimeout(() => void copyWithImages(view, slice).catch(() => {}), 0);
  return picked || pictures;
}

// files copied in the file manager. their names are held back while morrow asks the system for the files, and go in
// as text if there are none
function pasteCopiedFiles(editor: Editor, event: ClipboardEvent): boolean {
  const names = event.clipboardData ? copiedNames(event.clipboardData) : [];
  if (names.length === 0) return false;
  event.preventDefault();
  const at = editor.state.selection.from;
  void desktop!.clipboardFiles!()
    .catch(() => [])
    .then((copied) => {
      if (editor.isDestroyed) return;
      if (copied.length) void insertFiles(editor, copied, at);
      else editor.chain().focus().insertContent(names.join('\n')).run();
    });
  return true;
}

// where files let go on a page around its text go: beside the text to the line there, under it to the end and over
// it to the top. null when they are not for this text
function placeAround(view: EditorView, event: DragEvent): number | null {
  if (event.defaultPrevented || !view.editable || !(event.target instanceof Element)) return null;
  if (!event.dataTransfer || !carriesFiles(event.dataTransfer)) return null;
  const scroller = view.dom.closest(PAGE_SCROLLER);
  if (event.target.closest(PAGE_SCROLLER) !== scroller || view.dom.contains(event.target)) return null;
  // a block with a text of its own is a part of the page's
  if (!scroller || view.dom.parentElement?.closest('.ProseMirror')) return null;
  const { left, right, top, bottom } = view.dom.getBoundingClientRect();
  const end = view.state.doc.content.size;
  if (event.clientY <= top) return 0;
  if (event.clientY >= bottom) return end;
  const beside = Math.min(Math.max(event.clientX, left + 1), right - 1);
  return view.posAtCoords({ left: beside, top: event.clientY })?.pos ?? end;
}

export const FileDrop = Extension.create({
  name: 'fileDrop',
  addProseMirrorPlugins() {
    const editor = this.editor;
    const drop = (event: DragEvent, position: number | undefined): boolean => {
      const files = filesFrom(event.dataTransfer);
      const own = event.dataTransfer ? draggedFiles(event.dataTransfer) : [];
      if (files.length + own.length === 0) return false;
      event.preventDefault();
      if (own.length > 0) insertStored(editor, own, position, true);
      else void insertFiles(editor, files, position, true);
      return true;
    };
    return [
      new Plugin({
        key: new PluginKey('fileDrop'),
        props: {
          // pictures in what was pasted are saved once the paste is in
          transformPasted(slice: Slice) {
            const sources = pastedSources(slice);
            if (sources.length) setTimeout(() => void adoptPastedImages(editor, sources), 0);
            return slice;
          },
          handleDOMEvents: {
            copy: (view: EditorView, event: ClipboardEvent) => copyBlocks(view, event, false),
            cut: (view: EditorView, event: ClipboardEvent) => copyBlocks(view, event, true),
          },
          handlePaste(view: EditorView, event: ClipboardEvent) {
            const own = event.clipboardData ? vaultFilesIn(event.clipboardData) : [];
            // code stays exactly as pasted
            if (own.length > 0 && !view.state.selection.$from.parent.type.spec.code) {
              event.preventDefault();
              insertStored(editor, own);
              return true;
            }
            const files = filesFrom(event.clipboardData);
            if (files.length === 0) return pasteCopiedFiles(editor, event);
            // words and pictures copied together come as html, files alongside it are only copies of the pictures
            const html = event.clipboardData?.getData('text/html') ?? '';
            if (html && new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim())
              return false;
            event.preventDefault();
            void storePasted(files).then((stored) => insertStored(editor, stored));
            return true;
          },
          handleDrop(view: EditorView, event: DragEvent, _slice, moved: boolean) {
            if (moved) return false;
            return drop(event, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
          },
        },
        view(view: EditorView) {
          const onOver = (event: DragEvent) => {
            if (placeAround(view, event) === null) return;
            event.preventDefault();
            event.dataTransfer!.dropEffect = 'copy';
          };
          const onDrop = (event: DragEvent) => {
            const position = placeAround(view, event);
            if (position !== null) drop(event, position);
          };
          document.addEventListener('dragover', onOver);
          document.addEventListener('drop', onDrop);
          return {
            destroy: () => {
              document.removeEventListener('dragover', onOver);
              document.removeEventListener('drop', onDrop);
            },
          };
        },
      }),
    ];
  },
});
