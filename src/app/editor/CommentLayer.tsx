import { computePosition, flip, offset, shift } from '@floating-ui/dom';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import {
  AtSign,
  Bold,
  Code,
  Italic,
  Link2,
  MessageSquareText,
  Palette,
  Paperclip,
  Sigma,
  Strikethrough,
  Trash2,
  Underline,
} from 'lucide-react';
import katex from 'katex';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Comment } from '../../core/comments';
import { isBlankDoc } from '../../core/doc';
import { displayTitle } from '../../core/model';
import type { DocNode, PageId } from '../../core/model';
import { findPagesByTitle, pageIdByTitle, resolveLinkTarget } from '../../core/search';
import { docToHtml } from '../../core/site';
import { Popover } from '../components/Popover';
import { dateLocale, t, tp } from '../i18n';
import { createPage, openToday } from '../operations';
import { newId, pickFiles } from '../platform/files';
import { navigate, openPage } from '../router';
import { toast } from '../ui';
import { blockText, getSession, getState } from '../workspace';
import { addComment, changeComment, dropWords, holdWords, readComments } from './Comments';
import { ColorPanel, LinkInput, ToolButton, toEquation, useMarks } from './EditorMenus';
import { createExtensions } from './extensions';
import { OwnKeys } from './OwnKeys';
import { insertFiles } from './Media';
import { drawnScale } from './pagePlace';

const PREVIEW_DELAY_MS = 250;

const written = (time: number | null) =>
  time === null
    ? ''
    : new Date(time).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });

interface Mark {
  ids: string[];
  top: number;
}

// null ids is a comment not written yet, on the words that were selected
type Opened = { ids: string[] | null; anchor: DOMRect };

// the comments on a page: an icon at the right of each line that has one, what it says when the pointer rests
// on it or on its words, and the panel they are written in
export function CommentLayer({
  editor,
  pageId,
  editable,
}: {
  editor: Editor;
  pageId: PageId;
  editable: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [preview, setPreview] = useState<{ ids: string[]; anchor: DOMRect } | null>(null);
  const [comments, setComments] = useState(() => readComments(editor));

  // the icons follow their lines as the page is written, folded or made wider
  useEffect(() => {
    let frame = 0;
    let all = readComments(editor);
    const measure = () => {
      const host = layer.current?.getBoundingClientRect();
      if (!host || editor.isDestroyed) return;
      const found: Mark[] = [];
      const scale = drawnScale(editor.view.dom);
      for (const id of all.keys()) {
        const words = editor.view.dom.querySelector(`[data-comment="${CSS.escape(id)}"]`);
        // words folded away in a toggle have no place on the page
        const rect = words?.getClientRects()[0];
        if (!rect?.width) continue;
        const top = Math.round((rect.top + rect.height / 2 - host.top) / scale);
        const near = found.find((mark) => Math.abs(mark.top - top) < 14);
        if (near) near.ids.push(id);
        else found.push({ ids: [id], top });
      }
      setMarks((last) => (JSON.stringify(last) === JSON.stringify(found) ? last : found));
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const read = () => {
      const next = readComments(editor);
      // a page without comments has nothing to draw again
      if (all.size || next.size) setComments(next);
      all = next;
      later();
    };
    const changed = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged) read();
    };
    // the page was put in the editor before this ran
    read();
    editor.on('transaction', changed);
    const watch = new ResizeObserver(later);
    watch.observe(editor.view.dom);
    return () => {
      cancelAnimationFrame(frame);
      editor.off('transaction', changed);
      watch.disconnect();
    };
  }, [editor]);

  // a click that closes the panel is not also the one that opens it again, so the second click on commented
  // words puts the cursor in them
  const justClosed = useRef(false);
  const close = () => {
    justClosed.current = true;
    setTimeout(() => (justClosed.current = false), 400);
    setOpened(null);
    if (editable) editor.commands.focus(undefined, { scrollIntoView: false });
  };

  useEffect(() => {
    const dom = editor.view.dom;
    const idsAt = (target: EventTarget | null): string[] => {
      const known = readComments(editor);
      const ids: string[] = [];
      let element = target instanceof Element ? target.closest<HTMLElement>('[data-comment]') : null;
      while (element && dom.contains(element)) {
        const id = element.dataset.comment!;
        // a part of another page shown here has comments of its own, written there
        if (known.has(id)) ids.push(id);
        element = element.parentElement?.closest<HTMLElement>('[data-comment]') ?? null;
      }
      return ids.reverse();
    };
    let timer = 0;
    const over = (event: PointerEvent) => {
      clearTimeout(timer);
      const ids = event.pointerType === 'mouse' && event.buttons === 0 ? idsAt(event.target) : [];
      if (!ids.length) {
        setPreview(null);
        return;
      }
      const anchor = new DOMRect(event.clientX, event.clientY - 8, 0, 20);
      timer = window.setTimeout(() => setPreview({ ids, anchor }), PREVIEW_DELAY_MS);
    };
    const out = () => {
      clearTimeout(timer);
      setPreview(null);
    };
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      // a link or a page in commented words still opens
      if ((event.target as Element).closest('a, .page-link, .date-mention, button')) return;
      const ids = idsAt(event.target);
      // words being selected are not clicked on. the editor hears of the new selection only after the click
      if (!ids.length || !document.getSelection()?.isCollapsed || justClosed.current) return;
      out();
      setOpened({ ids, anchor: new DOMRect(event.clientX, event.clientY - 10, 0, 20) });
    };
    const write = () => {
      const { from, to } = editor.state.selection;
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to, -1);
      if (!holdWords(editor)) {
        toast(t('editor.comments.nowhere'));
        return;
      }
      const oneLine = end.top - start.top < 4;
      setOpened({
        ids: null,
        anchor: new DOMRect(
          start.left,
          start.top,
          oneLine ? end.left - start.left : 0,
          end.bottom - start.top,
        ),
      });
    };
    dom.addEventListener('pointerover', over);
    dom.addEventListener('pointerleave', out);
    dom.addEventListener('pointerdown', out);
    dom.addEventListener('click', click);
    dom.addEventListener('morrow:comment', write);
    return () => {
      clearTimeout(timer);
      dom.removeEventListener('pointerover', over);
      dom.removeEventListener('pointerleave', out);
      dom.removeEventListener('pointerdown', out);
      dom.removeEventListener('click', click);
      dom.removeEventListener('morrow:comment', write);
    };
  }, [editor]);

  const of = (ids: string[]) => ids.flatMap((id) => comments.get(id) ?? []);
  const shown = opened?.ids ? of(opened.ids) : [];
  return (
    <div ref={layer} className="comment-layer">
      {marks.map((mark) => (
        <button
          key={mark.ids[0]}
          type="button"
          className="comment-icon"
          style={{ top: mark.top }}
          aria-label={tp('editor.comments.open', mark.ids.length, { count: mark.ids.length })}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse' && !opened)
              setPreview({ ids: mark.ids, anchor: event.currentTarget.getBoundingClientRect() });
          }}
          onPointerLeave={() => setPreview(null)}
          onClick={(event) => {
            setPreview(null);
            setOpened({ ids: mark.ids, anchor: event.currentTarget.getBoundingClientRect() });
          }}
        >
          <MessageSquareText size={15} />
          {mark.ids.length > 1 && <span>{mark.ids.length}</span>}
        </button>
      ))}
      {preview && !opened && <CommentPreview comments={of(preview.ids)} anchor={preview.anchor} />}
      {opened && (opened.ids === null || shown.length > 0) && (
        <Popover
          anchor={opened.anchor}
          onClose={close}
          label={t('editor.comments.label')}
          className="comment-popover"
        >
          {opened.ids === null ? (
            <NoteEditor
              pageId={pageId}
              body={[]}
              fresh
              focused
              editable
              onDone={close}
              onKeep={(body) => {
                if (body) addComment(editor, { id: newId().slice(0, 8), time: Date.now(), body });
                else dropWords(editor);
              }}
            />
          ) : (
            shown.map((comment, index) => (
              <section key={comment.id} className="comment">
                <header className="comment-head">
                  <span className="muted small">{written(comment.time)}</span>
                  {editable && (
                    <button
                      type="button"
                      className="icon-button"
                      title={t('editor.comments.remove')}
                      aria-label={t('editor.comments.remove')}
                      // taking the focus here would fold the buttons of the comment above and move this one away
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        changeComment(editor, comment.id, null);
                        if (shown.length < 2) close();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </header>
                <NoteEditor
                  pageId={pageId}
                  body={comment.body}
                  focused={index === 0}
                  editable={editable}
                  onDone={close}
                  onKeep={(body) => changeComment(editor, comment.id, body)}
                />
              </section>
            ))
          )}
        </Popover>
      )}
    </div>
  );
}

function CommentPreview({ comments, anchor }: { comments: Comment[]; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    void computePosition({ getBoundingClientRect: () => anchor }, element, {
      placement: 'bottom-start',
      strategy: 'fixed',
      middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
    }).then(({ x, y }) => {
      Object.assign(element.style, { left: `${x}px`, top: `${y}px`, visibility: 'visible' });
    });
  }, [anchor]);
  return createPortal(
    <div ref={ref} className="popover comment-preview" role="tooltip" style={{ visibility: 'hidden' }}>
      {comments.map((comment) => (
        <section key={comment.id} className="comment">
          <span className="muted small">{written(comment.time)}</span>
          <div className="prose comment-text" dangerouslySetInnerHTML={{ __html: bodyHtml(comment.body) }} />
        </section>
      ))}
    </div>,
    document.querySelector('main') ?? document.body,
  );
}

function bodyHtml(body: DocNode[]): string {
  const { pages } = getState();
  return docToHtml(
    { type: 'doc', content: body },
    {
      href: (id) => (pages[id] ? `#/page/${id}` : null),
      assetPath: (fileId) => getSession().fileUrl(fileId) ?? '',
      titleOf: (id) => (pages[id] ? displayTitle(pages[id]) : null),
      renderMath: (latex, display) =>
        katex.renderToString(latex, { throwOnError: false, displayMode: display }),
    },
  );
}

// what has no place in a small panel: handles to drag blocks, pages inside the text, comments on a comment
const LEFT_OUT = new Set([
  'blockHandle',
  'blockSelect',
  'multiSelect',
  'clickBelow',
  'slashCommand',
  'comment',
  'columnGrip',
  'findReplace',
  'pasteMenu',
]);

const titleOf = (id: PageId) => {
  const page = getState().pages[id];
  return page ? displayTitle(page) : null;
};

const noteExtensions = (pageId: PageId) => [
  ...createExtensions({
    getTitle: titleOf,
    getIcon: (id) => getState().pages[id]?.icon ?? null,
    getBlockText: blockText,
    subscribe: (listener) => getSession().subscribe(listener),
    open: (id, target) => openPage(id, null, target),
    findPages: (query) =>
      findPagesByTitle(getState(), query, 8).map((page) => ({
        id: page.id,
        title: displayTitle(page),
        path: '',
      })),
    createPage: (title) => createPage({ parentId: pageId, title, open: false }),
    resolveTarget: (target) => resolveLinkTarget(getState(), target),
    createFromTarget: (target) => createPage({ title: target.split('/').pop() || target, open: false }),
    openTag: (tag) => navigate({ name: 'tag', tag }),
    renderEmbed: () => null,
    createChild: () => null,
    openDate: (date) => openToday(date),
    onBlockMenu: () => {},
    resolvePage: (title) => pageIdByTitle(getState(), title),
    placeholder: () => t('editor.comments.placeholder'),
  }).filter((extension) => !LEFT_OUT.has(extension.name)),
  OwnKeys,
];

// a comment being written. what it says is kept when the panel closes, however that happens, and one left
// without words goes away
function NoteEditor({
  pageId,
  body,
  fresh = false,
  focused = false,
  editable,
  onKeep,
  onDone,
}: {
  pageId: PageId;
  body: DocNode[];
  // a new comment, whose words are let go of when nothing was written
  fresh?: boolean;
  // where the cursor starts, rather than on a button that takes the comment away
  focused?: boolean;
  editable: boolean;
  onKeep: (body: DocNode[] | null) => void;
  onDone: () => void;
}) {
  const [panel, setPanel] = useState<'link' | 'colour' | null>(null);
  const done = useRef(onDone);
  const keep = useRef(onKeep);
  useEffect(() => {
    done.current = onDone;
    keep.current = onKeep;
  });
  const editor = useEditor({
    extensions: noteExtensions(pageId),
    content: { type: 'doc', content: body.length ? body : [{ type: 'paragraph' }] },
    editable,
    autofocus: focused && editable ? 'end' : false,
    editorProps: {
      attributes: {
        class: 'prose comment-text',
        'aria-label': t('editor.comments.label'),
        'data-autofocus': '',
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          done.current();
          return true;
        }
        if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.stopPropagation();
          setPanel('link');
          return true;
        }
        return false;
      },
    },
  });
  const [first] = useState(() => JSON.stringify(editor.getJSON().content));
  useEffect(
    () => () => {
      const content = (editor.getJSON().content ?? []) as DocNode[];
      if (JSON.stringify(content) === first) {
        // react mounts everything twice while morrow is developed, the panel is only gone once its editor is
        if (fresh) setTimeout(() => editor.isDestroyed && keep.current(null), 50);
        return;
      }
      const blank = isBlankDoc({ type: 'doc', content });
      // the page is changed once the panel is gone, not while react is taking it away
      const save = keep.current;
      queueMicrotask(() => save(blank ? null : content));
    },
    [editor, first, fresh],
  );

  return (
    <div className="comment-editor">
      <EditorContent editor={editor} />
      {editable && (
        <div className="comment-tools" role="toolbar" aria-label={t('editor.formattingAria')}>
          {panel === 'link' ? (
            <LinkInput editor={editor} onDone={() => setPanel(null)} />
          ) : panel === 'colour' ? (
            <ColorPanel editor={editor} onDone={() => setPanel(null)} />
          ) : (
            <NoteTools editor={editor} onPanel={setPanel} onDone={onDone} />
          )}
        </div>
      )}
    </div>
  );
}

function NoteTools({
  editor,
  onPanel,
  onDone,
}: {
  editor: Editor;
  onPanel: (panel: 'link' | 'colour') => void;
  onDone: () => void;
}) {
  const marks = useMarks(editor);
  return (
    <>
      <ToolButton
        label={t('editor.bold')}
        icon={Bold}
        command="write.bold"
        active={marks.bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
      />
      <ToolButton
        label={t('editor.italic')}
        icon={Italic}
        command="write.italic"
        active={marks.italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      />
      <ToolButton
        label={t('editor.underline')}
        icon={Underline}
        command="write.underline"
        active={marks.underline}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      />
      <ToolButton
        label={t('editor.strikethrough')}
        icon={Strikethrough}
        command="write.strike"
        active={marks.strike}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      />
      <ToolButton
        label={t('editor.link')}
        icon={Link2}
        command="write.link"
        active={marks.link}
        onClick={() => onPanel('link')}
      />
      <ToolButton
        label={t('editor.code')}
        icon={Code}
        command="write.code"
        active={marks.code}
        onClick={() => editor.chain().focus().toggleCode().run()}
      />
      <ToolButton label={t('editor.equation')} icon={Sigma} onClick={() => toEquation(editor)} />
      <ToolButton
        label={t('editor.colour')}
        icon={Palette}
        active={marks.colour}
        onClick={() => onPanel('colour')}
      />
      <span className="toolbar-divider" />
      <ToolButton
        label={t('editor.comments.attach')}
        icon={Paperclip}
        onClick={() => void pickFiles('', true).then((files) => insertFiles(editor, files))}
      />
      <ToolButton
        label={t('editor.mentionDateOrPage')}
        icon={AtSign}
        onClick={() => {
          // an @ only opens the list at the start of a word
          const { $from } = editor.state.selection;
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ' ');
          editor
            .chain()
            .focus()
            .insertContent(!before || /\s$/.test(before) ? '@' : ' @')
            .run();
        }}
      />
      <button type="button" className="button small primary comment-done" onClick={onDone}>
        {t('editor.comments.done')}
      </button>
    </>
  );
}
