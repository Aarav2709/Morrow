import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
  ArchiveRestore,
  ArrowUpRight,
  BookPlus,
  Columns2,
  FileWarning,
  Image as ImageIcon,
  ListPlus,
  Text,
  TableOfContents,
  RotateCcw,
  Smile,
  Trash2,
  ChevronRight,
  FileText,
  LayoutTemplate,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { docToPlainText, findUnknownTypes, isDocEmpty } from '../../core/doc';
import { backlinksTo, unlinkedMentions } from '../../core/links';
import { displayTitle, emptyDoc } from '../../core/model';
import type { DocNode, PageId, PageMeta } from '../../core/model';
import { childrenOf, isEffectivelyTrashed } from '../../core/tree';
import { findTemplatesPage, listTemplates, templateDatabase } from '../../core/templates';
import { RepeatBar } from './RepeatBar';
import { findDatabaseOf } from '../../core/database';
import { basename, conflictOriginal, stripExtension } from '../../core/vault/paths';
import { opensAtPlace, PageEditor } from '../editor/PageEditor';
import { SourceEditor } from './SourceEditor';
import { CoverBanner, CoverPicker } from './Cover';
import { DailyNav, MadeThisDay } from './DailyNav';
import { Emoji } from './Emoji';
import { LockedPage } from './EncryptDialog';
import { PageProperties } from './PageProperties';
import { updateDatabase } from './database/data';
import { DatabaseDescription } from './database/DatabaseDescription';
import { PageTags } from './TagsView';
import { applyTemplateTo, deleteForever, restorePage, setArchived, trashPage } from '../operations';
import { outlineShown, usePreferences } from '../platform/preferences';
import type { FooterSection } from '../platform/preferences';
import { readingPlace, rememberPlace } from '../readingPlace';
import { navigate, openPage, routeHash } from '../router';
import { openSide, usePane } from '../tabs';
import { getUi, openDialog, setUi, useUi } from '../ui';
import { getSession, getState, run, useWorkspace } from '../workspace';
import { desktop } from '../platform/desktop';
import { forgetSpelling, misspelledIn, ownSpelling, subscribeSpelling } from '../editor/Spelling';
import { Menu } from './Menu';
import type { MenuEntry } from './Menu';
import { getLocale, t } from '../i18n';
import { pageMenuEntries } from './pageMenu';
import { exactTime, relativeTime, useShowMore } from './primitives';
import { PageIcon } from './Sidebar';
import { TopBar } from './TopBar';

const EMPTY_DOC = emptyDoc();

// canvases and database views load the first time one is opened
const CanvasView = lazy(() => import('./CanvasView').then((module) => ({ default: module.CanvasView })));
const DatabaseView = lazy(() =>
  import('./database/DatabaseView').then((module) => ({ default: module.DatabaseView })),
);
const BasePage = lazy(() => import('./bases/BasePage').then((module) => ({ default: module.BasePage })));
const BaseSource = lazy(() =>
  import('./bases/BaseSource').then((module) => ({ default: module.BaseSource })),
);

// focuses right away, tiptap's own focus waits a frame and fast typing would land in the title
function focusStart(editor: Editor) {
  if (editor.isDestroyed) return;
  const { state, view } = editor;
  view.dispatch(state.tr.setSelection(TextSelection.atStart(state.doc)));
  view.focus();
}

// enter in the title starts a new line at the top of the page, taking any title text after the cursor
function openFirstLine(editor: Editor, text: string) {
  if (editor.isDestroyed) return;
  const { state, view } = editor;
  const first = state.doc.firstChild;
  if (!text && first?.type.name === 'paragraph' && first.content.size === 0) return focusStart(editor);
  const paragraph = state.schema.nodes.paragraph!.create(null, text ? state.schema.text(text) : null);
  const tr = state.tr.insert(0, paragraph);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 1)).scrollIntoView());
  view.focus();
}

// the first page shown after morrow opens also gets its cursor back, the way a document reopens
let firstPage = true;

// puts the page back where it was left: scrolled as far down, the cursor where it was. the page can still be
// growing as images load, so the scroll is set again for a moment until it holds
function restorePlace(editor: Editor, scroller: HTMLElement | null, id: string, focus: boolean): void {
  // the second side of a split has a place of its own, the same page open on both sides keeps both
  const place = readingPlace(id) ?? readingPlace(id.replace(/@side$/, ''));
  if (!place || editor.isDestroyed) return;
  const { doc, tr } = editor.state;
  const size = doc.content.size;
  editor.view.dispatch(
    tr.setSelection(
      TextSelection.between(doc.resolve(Math.min(place.from, size)), doc.resolve(Math.min(place.to, size))),
    ),
  );
  if (focus) editor.view.dom.focus({ preventScroll: true });
  if (!scroller) return;
  // at start the page can be filled in again after it was put back, the same page open on both sides of a
  // split is, so the scroll is held until it has stayed put for a while. scrolling by hand lets go at once
  restoring.add(scroller);
  let frames = 0;
  let held = 0;
  const done = () => {
    restoring.delete(scroller);
    for (const type of STOP_RESTORING) scroller.removeEventListener(type, done);
  };
  for (const type of STOP_RESTORING) scroller.addEventListener(type, done, { passive: true, once: true });
  const apply = () => {
    if (!scroller.isConnected || !restoring.has(scroller)) return done();
    if (Math.abs(scroller.scrollTop - place.scroll) > 2) {
      scroller.scrollTop = place.scroll;
      held = 0;
    } else held++;
    if (held < 20 && ++frames < 180) requestAnimationFrame(apply);
    else done();
  };
  apply();
}

// pages being scrolled back to where they were left, their scrolling until then isn't a new place
const restoring = new WeakSet<HTMLElement>();
const STOP_RESTORING = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

export function PageView({ id, find, anchor }: { id: PageId; find: string | null; anchor?: string | null }) {
  const state = useWorkspace();
  const page = state.pages[id];
  const [editing, setEditing] = useState(false);
  const [coverPicker, setCoverPicker] = useState<HTMLElement | null>(null);
  // the page whose header asked for a first property, so the request does not follow to another page
  const [addingFor, setAddingFor] = useState<PageId | null>(null);
  const [describing, setDescribing] = useState<PageId | null>(null);
  // a database with text of its own keeps showing it above its views, even once that text is cleared
  const [databaseTextFor, setDatabaseTextFor] = useState<PageId | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<Editor | null>(null);
  // enter in the title can arrive before the editor exists, focus it once it does
  const focusWhenReady = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pane = usePane();
  const placeKey = pane === 'main' ? id : `${id}@${pane}`;
  // the place is only written down once it has been put back, the empty page loading first is not it
  const placed = useRef(false);
  const prefs = usePreferences();
  const reading = prefs.readingMode;
  const ui = useUi();

  useEffect(() => {
    if (state.pages[id]) run({ type: 'page.markOpened', id, now: Date.now() });
    // only when a different page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!page) {
    return (
      <div className="view">
        <TopBar />
        <div className="empty-state">
          <FileWarning size={28} strokeWidth={1.5} />
          <h1>{t('page.pageNotFoundTitle')}</h1>
          <p>{t('page.pageNotFoundBody')}</p>
          <button type="button" className="button" onClick={() => navigate({ name: 'home' })}>
            {t('page.goHome')}
          </button>
        </div>
      </div>
    );
  }

  const trashed = isEffectivelyTrashed(state.pages, id);
  const unreadable = getSession().unreadable.has(id);
  const isTemplate = page.parentId !== null && page.parentId === findTemplatesPage(state)?.id;
  const templateFor = isTemplate ? templateDatabase(state, page) : null;
  const templateDatabasePage = templateFor ? state.pages[templateFor] : null;
  const doc = state.docs[id] ?? EMPTY_DOC;

  const menu = (): MenuEntry[] => {
    const words = docToPlainText(doc).split(/\s+/).filter(Boolean).length;
    const info: MenuEntry = {
      heading: t('pageMenu.infoHeading', {
        words: words.toLocaleString(getLocale()),
        time: relativeTime(page.createdAt),
      }),
      title: [
        t('topBar.created', { time: exactTime(page.createdAt) }),
        t('topBar.edited', { time: exactTime(page.updatedAt) }),
      ].join('\n'),
    };
    if (trashed) return [info];
    return [info, ...pageMenuEntries(id, () => titleRef.current?.focus())];
  };

  const hasText = page.kind === 'database' && !isDocEmpty(doc);
  if (hasText && databaseTextFor !== id) setDatabaseTextFor(id);
  const isBase = page.kind === 'base';
  const showText = !isBase && (page.kind !== 'database' || hasText || databaseTextFor === id);

  const database = findDatabaseOf(state, page);
  // rows and pages that already show properties add more from that list instead
  const canDescribe =
    page.kind === 'database' &&
    !unreadable &&
    !reading &&
    describing !== id &&
    (!page.database?.description || page.database.hideDescription === true);
  const hasSide =
    !!database?.database?.layout &&
    database.database.properties.some((prop) => database.database!.layout![prop.id] === 'side');
  const canAddProperty =
    page.kind === 'page' &&
    !database &&
    !unreadable &&
    Object.keys(page.extra).length === 0 &&
    addingFor !== id;

  if (page.kind === 'canvas') {
    return (
      <div className="view">
        <TopBar page={page} editing={editing} menu={menu} />
        {trashed && (
          <div className="banner" role="note">
            <span>{t('page.canvasInTrash')}</span>
            <button
              type="button"
              className="button small"
              onClick={() => restorePage(findTrashedAncestor(state.pages, id) ?? id)}
            >
              <RotateCcw size={14} /> {t('page.restore')}
            </button>
          </div>
        )}
        {unreadable ? (
          <div className="banner is-error" role="alert">
            {t('page.canvasUnreadable')}
          </div>
        ) : (
          <Suspense fallback={<div className="canvas-view" aria-busy="true" />}>
            <CanvasView pageId={id} doc={state.docs[id]} editable={!trashed} />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div className="view">
      <TopBar page={page} editing={editing} menu={menu} />
      <div
        className="page-scroll"
        ref={scrollRef}
        onScroll={(event) =>
          placed.current &&
          !restoring.has(event.currentTarget) &&
          rememberPlace(placeKey, { scroll: event.currentTarget.scrollTop })
        }
      >
        {trashed && (
          <div className="banner" role="note">
            <span>{t('page.pageInTrash')}</span>
            <button
              type="button"
              className="button small"
              onClick={() => restorePage(findTrashedAncestor(state.pages, id) ?? id)}
            >
              <RotateCcw size={14} /> {t('page.restore')}
            </button>
            <button
              type="button"
              className="button small danger"
              onClick={() => deleteForever(findTrashedAncestor(state.pages, id) ?? id)}
            >
              <Trash2 size={14} /> {t('page.deleteForever')}
            </button>
          </div>
        )}
        {!trashed && page.archivedAt !== null && (
          <div className="banner" role="note">
            <span>{t('page.pageArchived')}</span>
            <button type="button" className="button small" onClick={() => setArchived(id, false)}>
              <ArchiveRestore size={14} /> {t('page.unarchive')}
            </button>
          </div>
        )}
        {page.kind !== 'database' && !isBase && !unreadable && outlineShown(prefs, page.id) && (
          <Outline doc={doc} />
        )}
        <CoverBanner page={page} editable={!trashed && !reading} />
        <article
          className={`page font-${prefs.font} width-${prefs.pageWidths[page.id] ?? prefs.width}${page.cover ? ' has-cover' : ''}${hasSide && !unreadable ? ' has-side' : ''}`}
        >
          {!trashed && <ConflictBanner id={id} />}
          {page.icon && (
            <div className="page-icon-row">
              <button
                type="button"
                className="page-icon"
                aria-label={t('page.changeIcon')}
                disabled={trashed}
                onClick={() => openDialog({ kind: 'icon', pageId: id })}
              >
                <Emoji emoji={page.icon} />
              </button>
            </div>
          )}
          {!trashed && (!page.icon || (!page.cover && !isBase) || canAddProperty || canDescribe) && (
            <div className="page-header-actions">
              {!page.icon && (
                <button
                  type="button"
                  className="add-icon"
                  onClick={() => openDialog({ kind: 'icon', pageId: id })}
                >
                  <Smile size={14} /> {t('page.addIcon')}
                </button>
              )}
              {!page.cover && !isBase && (
                <button
                  type="button"
                  className="add-icon"
                  onClick={(event) => setCoverPicker(event.currentTarget)}
                >
                  <ImageIcon size={14} /> {t('page.addCover')}
                </button>
              )}
              {canDescribe && (
                <button
                  type="button"
                  className="add-icon"
                  onClick={() => {
                    if (!page.database?.description) return setDescribing(id);
                    updateDatabase(id, ({ hideDescription: _old, ...rest }) => rest);
                  }}
                >
                  <Text size={14} />{' '}
                  {t(page.database?.description ? 'database.showDescription' : 'database.addDescription')}
                </button>
              )}
              {canAddProperty && (
                <button type="button" className="add-icon" onClick={() => setAddingFor(id)}>
                  <ListPlus size={14} /> {t('page.addProperty')}
                </button>
              )}
            </div>
          )}
          {coverPicker && (
            <CoverPicker page={page} anchor={coverPicker} onClose={() => setCoverPicker(null)} />
          )}
          {page.dailyDate && <DailyNav page={page} />}
          <h1 className="page-title-heading">
            <TitleField
              page={page}
              readOnly={trashed || reading}
              inputRef={titleRef}
              onEnter={(rest) => {
                const editor = editorRef.current;
                if (!editor) focusWhenReady.current = true;
                else if (rest === null || !editor.isEditable) focusStart(editor);
                else openFirstLine(editor, rest);
              }}
            />
          </h1>
          {page.kind === 'database' && page.database && !unreadable && (
            <DatabaseDescription
              key={id}
              page={page}
              editable={!trashed && !reading}
              adding={describing === id}
              onDone={() => setDescribing(null)}
            />
          )}
          {page.kind !== 'database' && !isBase && (
            <PageTags page={page} editable={!trashed && !unreadable && !reading} />
          )}
          {isTemplate && <RepeatBar page={page} editable={!trashed && !unreadable && !reading} />}
          {!unreadable && !isBase && (
            <PageProperties
              page={page}
              database={database?.database ? { id: database.id, database: database.database } : null}
              template={
                templateDatabasePage?.database
                  ? { name: displayTitle(templateDatabasePage), database: templateDatabasePage.database }
                  : null
              }
              editable={!trashed && !reading}
              adding={addingFor === id}
              onAdded={() => setAddingFor(null)}
            />
          )}
          {unreadable && page.encrypted ? (
            <LockedPage page={page} />
          ) : unreadable ? (
            <div className="banner is-error" role="alert">
              {t('page.contentUnreadable')}
            </div>
          ) : ui.sourceMode === id && (page.kind === 'page' || isBase) ? (
            <>
              <div className="banner source-banner" role="note">
                <span>{t(isBase ? 'bases.editingText' : 'page.editingAsMarkdown')}</span>
                <button type="button" className="button small" onClick={() => setUi({ sourceMode: null })}>
                  {t(isBase ? 'bases.backToViews' : 'page.backToEditor')}
                </button>
              </div>
              {isBase ? (
                <Suspense fallback={null}>
                  <BaseSource key={id} pageId={id} editable={!trashed && !reading} />
                </Suspense>
              ) : (
                <SourceEditor pageId={id} doc={doc} editable={!trashed && !reading} />
              )}
            </>
          ) : isBase ? (
            <Suspense fallback={<div className="database" aria-busy="true" />}>
              <BasePage key={id} pageId={id} editable={!trashed && !reading} />
            </Suspense>
          ) : (
            showText && (
              <>
                {!trashed && !reading && <TemplateStart pageId={id} doc={doc} />}
                <PageBody
                  id={id}
                  doc={doc}
                  editable={!trashed && !reading}
                  find={find}
                  anchor={anchor ?? null}
                  onDirty={setEditing}
                  onExitTop={(text) => {
                    const title = titleRef.current;
                    if (!title) return;
                    const end = title.value.length;
                    if (text && !trashed) {
                      const joined = title.value + text;
                      run({ type: 'page.rename', id, title: joined, now: Date.now() });
                      // the textarea is controlled, set it now so the cursor lands between the two parts
                      title.value = joined;
                    }
                    title.focus();
                    title.setSelectionRange(end, end);
                  }}
                  onReady={(editor) => {
                    editorRef.current = editor;
                    editor.on('selectionUpdate', ({ editor: current }) => {
                      if (!placed.current) return;
                      const { from, to } = current.state.selection;
                      rememberPlace(placeKey, { from, to });
                    });
                    const startup = firstPage;
                    firstPage = false;
                    if (!focusWhenReady.current) {
                      requestAnimationFrame(() => {
                        if (!find && !anchor && !opensAtPlace(editor))
                          restorePlace(editor, scrollRef.current, placeKey, startup);
                        placed.current = true;
                      });
                      return;
                    }
                    placed.current = true;
                    focusWhenReady.current = false;
                    requestAnimationFrame(() => focusStart(editor));
                  }}
                />
              </>
            )
          )}
          {page.kind === 'database' && (
            <Suspense fallback={<div className="database" aria-busy="true" />}>
              <DatabaseView page={page} editable={!trashed && !unreadable} />
            </Suspense>
          )}
          {page.kind !== 'database' && !isBase && prefs.subpagesSection !== 'hidden' && (
            <Subpages parentId={id} folded={prefs.subpagesSection === 'folded'} />
          )}
          {page.dailyDate && <MadeThisDay dailyDate={page.dailyDate} />}
          <Backlinks id={id} mode={prefs.backlinksSection} mentions={prefs.mentionsButton} />
        </article>
      </div>
    </div>
  );
}

// a copy a sync app kept because this page changed on two computers at once, next to the page it copies
// the app that kept a conflicted copy, named in the reader's language when it is a description, not a name
function syncAppName(app: string): string {
  if (app === 'your sync app') return t('page.yourSyncApp');
  if (app === 'Morrow sync') return t('page.morrowSync');
  return app;
}

function ConflictBanner({ id }: { id: PageId }) {
  const state = useWorkspace();
  const session = getSession();
  const path = session.pathOf(id);
  const conflict = path ? conflictOriginal(path) : null;
  if (!conflict) return null;
  const wanted = conflict.original.toLowerCase();
  const original = Object.keys(state.pages).find(
    (other) => other !== id && session.pathOf(other)?.toLowerCase() === wanted,
  );
  const title = original ? displayTitle(state.pages[original]) : basename(stripExtension(conflict.original));
  return (
    <div className="banner conflict-banner" role="note">
      <span>{t('page.conflictCopy', { app: syncAppName(conflict.app), title })}</span>
      {original && (
        <button
          type="button"
          className="button small"
          onClick={() => openSide(routeHash({ name: 'page', id: original, find: null }))}
        >
          <Columns2 size={14} /> {t('page.compareSideBySide')}
        </button>
      )}
      <button type="button" className="button small" onClick={() => trashPage(id)}>
        <Trash2 size={14} /> {t('page.moveCopyToTrash')}
      </button>
    </div>
  );
}

function findTrashedAncestor(pages: Record<PageId, PageMeta>, id: PageId): PageId | null {
  let current = pages[id];
  for (let guard = 0; current && guard < 256; guard++) {
    if (current.trashedAt !== null) return current.id;
    current = current.parentId ? pages[current.parentId] : undefined;
  }
  return null;
}

function PageBody(props: {
  id: PageId;
  doc: typeof EMPTY_DOC;
  editable: boolean;
  find: string | null;
  anchor: string | null;
  onDirty: (dirty: boolean) => void;
  onExitTop: (text?: string) => void;
  onReady: (editor: Editor) => void;
}) {
  const unknown = useMemo(() => findUnknownTypes(props.doc), [props.doc]);
  if (unknown.length > 0) {
    return (
      <>
        <div className="banner" role="note">
          {t('page.newerVersion', { types: unknown.join(', ') })}
        </div>
        <pre className="readonly-text">{docToPlainText(props.doc)}</pre>
      </>
    );
  }
  return (
    <PageEditor
      pageId={props.id}
      doc={props.doc}
      editable={props.editable}
      find={props.find}
      anchor={props.anchor}
      onDirty={props.onDirty}
      onExitTop={props.onExitTop}
      onReady={props.onReady}
    />
  );
}

function TitleField({
  page,
  readOnly,
  inputRef,
  onEnter,
}: {
  page: PageMeta;
  readOnly: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  // the title text after the cursor when enter was pressed, null when the cursor only moves down
  onEnter: (rest: string | null) => void;
}) {
  const ui = useUi();

  // measured only when the title changes. measuring lays out the whole page again, which on every save
  // while typing made webkit stall for a frame or two
  useLayoutEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
  }, [page.title, inputRef]);

  // a narrower side of a split wraps the title onto more lines, so it is measured again
  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      element.style.height = '0px';
      element.style.height = `${element.scrollHeight}px`;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [inputRef]);

  useEffect(() => {
    if (ui.focusTitle !== page.id) return;
    inputRef.current?.focus();
    if (getUi().focusTitle === page.id) setUi({ focusTitle: null });
  }, [ui.focusTitle, page.id, inputRef]);

  // on windows morrow checks spelling itself in every language picked, which the web view does only in the
  // body. the title's text is drawn again behind it, clear but for a red line under each word none knows
  const [, setChecked] = useState(0);
  useEffect(() => subscribeSpelling(() => setChecked((count) => count + 1)), []);
  usePreferences();
  const own = ownSpelling();
  const wrong = own && !readOnly ? misspelledIn(page.title) : [];
  const [spellMenu, setSpellMenu] = useState<{
    word: string;
    from: number;
    to: number;
    rect: DOMRect;
    suggestions: string[] | null;
  } | null>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const pieces: React.ReactNode[] = [];
  let at = 0;
  for (const item of wrong) {
    pieces.push(page.title.slice(at, item.from));
    pieces.push(
      <span key={item.from} className="spell-error" data-from={item.from}>
        {page.title.slice(item.from, item.to)}
      </span>,
    );
    at = item.to;
  }
  pieces.push(page.title.slice(at));

  return (
    <div className="page-title-wrap">
      {wrong.length > 0 && (
        <div ref={mirrorRef} className="page-title page-title-spelling" dir="auto" aria-hidden="true">
          {pieces}
        </div>
      )}
      <textarea
        ref={inputRef}
        className="page-title"
        // a title in arabic or hebrew reads from the right, like the page under it
        dir="auto"
        rows={1}
        placeholder={t('page.untitled')}
        aria-label={t('page.titleAria')}
        value={page.title}
        readOnly={readOnly}
        // the web view's own check stays off where morrow checks, or a word would be marked twice
        spellCheck={!own}
        onContextMenu={(event) => {
          // a right click on a word marked as misspelled offers what it might have meant
          const hit = Array.from(mirrorRef.current?.querySelectorAll<HTMLElement>('.spell-error') ?? []).find(
            (span) =>
              Array.from(span.getClientRects()).some(
                (rect) =>
                  event.clientX >= rect.left &&
                  event.clientX <= rect.right &&
                  event.clientY >= rect.top &&
                  event.clientY <= rect.bottom,
              ),
          );
          const item = hit ? wrong.find((entry) => String(entry.from) === hit.dataset.from) : undefined;
          if (!item) return;
          event.preventDefault();
          setSpellMenu({ ...item, rect: new DOMRect(event.clientX, event.clientY, 0, 0), suggestions: null });
          void desktop
            ?.spellSuggest?.(item.word)
            .then((suggestions) =>
              setSpellMenu((current) =>
                current?.from === item.from ? { ...current, suggestions } : current,
              ),
            );
        }}
        onChange={(event) =>
          run({ type: 'page.rename', id: page.id, title: event.target.value, now: Date.now() })
        }
        onKeyDown={(event) => {
          const target = event.currentTarget;
          const atEnd =
            target.selectionStart === target.value.length && target.selectionEnd === target.value.length;
          if (event.key === 'ArrowDown' && atEnd) {
            event.preventDefault();
            onEnter(null);
          } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (readOnly) return onEnter(null);
            const rest = target.value.slice(target.selectionEnd).trim();
            if (rest)
              run({
                type: 'page.rename',
                id: page.id,
                title: target.value.slice(0, target.selectionStart).trimEnd(),
                now: Date.now(),
              });
            onEnter(rest);
          }
        }}
      />
      {spellMenu && (
        <Menu
          anchor={spellMenu.rect}
          label={t('editor.spelling.menu')}
          onClose={() => setSpellMenu(null)}
          entries={[
            ...(spellMenu.suggestions === null
              ? [{ label: t('editor.spelling.looking'), disabled: true, onSelect: () => {} }]
              : spellMenu.suggestions.length === 0
                ? [{ label: t('editor.spelling.none'), disabled: true, onSelect: () => {} }]
                : spellMenu.suggestions.map((suggestion) => ({
                    label: suggestion,
                    onSelect: () => {
                      const { from, to, word } = spellMenu;
                      const title = getState().pages[page.id]?.title ?? '';
                      if (title.slice(from, to).replace(/’/g, "'") !== word) return;
                      run({
                        type: 'page.rename',
                        id: page.id,
                        title: title.slice(0, from) + suggestion + title.slice(to),
                        now: Date.now(),
                      });
                    },
                  }))),
            { separator: true as const },
            {
              label: t('editor.spelling.add', { word: spellMenu.word }),
              icon: BookPlus,
              onSelect: () =>
                void desktop?.spellAdd?.(spellMenu.word).then(() => forgetSpelling(spellMenu.word)),
            },
          ]}
        />
      )}
    </div>
  );
}

// a list at the bottom of a page folds under its heading. whether it starts folded comes from settings,
// a click on the heading is remembered for that page while morrow is open
const foldedSections = new Map<string, boolean>();
function useFold(key: string, start: boolean): [boolean, () => void] {
  const [, redraw] = useState(0);
  const folded = foldedSections.get(key) ?? start;
  return [
    folded,
    () => {
      foldedSections.set(key, !folded);
      redraw((n) => n + 1);
    },
  ];
}

function FoldHeading({
  folded,
  onToggle,
  children,
}: {
  folded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <h2 className="section-label">
      <button type="button" className="section-fold" aria-expanded={!folded} onClick={onToggle}>
        <ChevronRight size={13} className={`section-fold-chevron${folded ? '' : ' is-open'}`} />
        {children}
      </button>
    </h2>
  );
}

function Subpages({ parentId, folded: startFolded }: { parentId: PageId; folded: boolean }) {
  const state = useDeferredValue(useWorkspace());
  const children = useMemo(() => childrenOf(state.pages, parentId), [state.pages, parentId]);
  const [folded, toggle] = useFold(`subpages:${parentId}`, startFolded);
  if (children.length === 0) return null;
  return (
    <section className="page-section" aria-label={t('page.subpages')}>
      <FoldHeading folded={folded} onToggle={toggle}>
        {t('page.subpages')} <span className="section-count">{children.length}</span>
      </FoldHeading>
      {!folded && (
        <ul className="link-list">
          {children.map((child) => {
            return (
              <li key={child.id}>
                <button
                  type="button"
                  className="link-row"
                  data-page-id={child.id}
                  onClick={() => openPage(child.id)}
                >
                  <span className="tree-icon">
                    <PageIcon page={child} />
                  </span>
                  <span className="link-row-title">{displayTitle(child)}</span>
                  <span className="link-row-meta">{relativeTime(child.updatedAt)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Backlinks({
  id,
  mode,
  mentions: findMentions,
}: {
  id: PageId;
  mode: FooterSection;
  mentions: boolean;
}) {
  // links from other pages are worked out after typing, never in its way
  const state = useDeferredValue(useWorkspace());
  const backlinks = useMemo(() => backlinksTo(state, id), [state, id]);
  const linked = useShowMore(backlinks, 30);
  const [showMentions, setShowMentions] = useState(false);
  const mentions = useMemo(
    () => (showMentions ? unlinkedMentions(state, id) : []),
    [state, id, showMentions],
  );
  const title = displayTitle(state.pages[id]);
  const [folded, toggle] = useFold(`backlinks:${id}`, mode === 'folded');
  const mentionsSection = !findMentions ? null : (
    <section className="page-section" aria-label={t('page.unlinkedMentionsAria')}>
      <button
        type="button"
        className="section-label link-button mentions-toggle"
        aria-expanded={showMentions}
        onClick={() => setShowMentions((open) => !open)}
      >
        {showMentions ? t('page.hideMentions', { title }) : t('page.findMentions', { title })}
      </button>
      {showMentions &&
        (mentions.length === 0 ? (
          <p className="muted small">{t('page.noMentions')}</p>
        ) : (
          <ul className="link-list">
            {mentions.map(({ source, context }) => (
              <li key={source.id}>
                <button
                  type="button"
                  className="link-row backlink"
                  data-page-id={source.id}
                  onClick={() => openPage(source.id, title)}
                >
                  <span className="link-row-title">
                    {displayTitle(source)} <ArrowUpRight size={13} />
                  </span>
                  <span className="backlink-context">{context}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
  if (backlinks.length === 0 || mode === 'hidden') return mentionsSection;
  return (
    <>
      <section className="page-section" aria-label={t('page.backlinksAria')}>
        <FoldHeading folded={folded} onToggle={toggle}>
          {backlinks.length === 1
            ? t('page.linkedFromSingular')
            : t('page.linkedFromPlural', { count: backlinks.length })}
        </FoldHeading>
        {!folded && (
          <ul className="link-list">
            {linked.shown.map(({ source, contexts }) => (
              <li key={source.id}>
                <button
                  type="button"
                  className="link-row backlink"
                  data-page-id={source.id}
                  onClick={() => openPage(source.id)}
                >
                  <span className="link-row-title">
                    {displayTitle(source)} <ArrowUpRight size={13} />
                  </span>
                  {contexts[0] && <span className="backlink-context">{contexts[0]}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {!folded && linked.more}
      </section>
      {mentionsSection}
    </>
  );
}

interface Heading {
  level: number;
  text: string;
}

// a heading the outline lists: one on the page itself, in a column, or a toggle heading and what is open
// inside a toggle. headings inside lists, quotes, callouts and tables are left out, as notion does
const HEADING = ':is(h1, h2, h3, h4, h5, h6, summary[data-level])';
function outlined(element: HTMLElement, prose: Element): boolean {
  if (!element.textContent?.trim() || element.getClientRects().length === 0) return false;
  for (let parent = element.parentElement; parent && parent !== prose; parent = parent.parentElement) {
    const kept =
      parent.matches('[data-columns], [data-column], [data-type="details"], [data-type="detailsContent"]') ||
      parent.parentElement?.matches('[data-type="details"]');
    if (!kept) return false;
  }
  return true;
}

function headingLevel(element: HTMLElement): number {
  return Number(element.dataset.level ?? element.tagName.slice(1)) || 1;
}

// the room a view needs before the outline fits beside the page
const OUTLINE_ROOM = 1090;

// a list of the page's headings beside long pages, click one to jump to it. it starts below the cover,
// marks the section being read, and a heading with smaller ones under it can fold them away
function Outline({ doc }: { doc: DocNode }) {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const ref = useRef<HTMLElement>(null);
  const [roomy, setRoomy] = useState(false);
  const [active, setActive] = useState(-1);
  const [top, setTop] = useState<number | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const enough = headings.length >= 3;
  const elements = (): HTMLElement[] => {
    const prose = ref.current?.closest('.view')?.querySelector('.editor-surface .prose');
    if (!prose) return [];
    return Array.from(prose.querySelectorAll<HTMLElement>(HEADING)).filter((element) =>
      outlined(element, prose),
    );
  };
  // read from the page as it is drawn, so the list follows columns left to right and only shows what an
  // open toggle shows
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = elements().map((element) => ({
        level: headingLevel(element),
        text: element.textContent!.trim(),
      }));
      setHeadings((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    schedule();
    // a toggle opens itself only once the page is drawn, after switching pages or at start, so the list is
    // read again whenever what the page shows changes
    const prose = ref.current?.closest('.view')?.querySelector('.editor-surface .prose');
    const observer = prose ? new MutationObserver(schedule) : null;
    observer?.observe(prose!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'class', 'hidden', 'data-open'],
    });
    return () => {
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [doc]);
  // measured on the view it sits in, so a narrow side of a split hides it
  useEffect(() => {
    const view = ref.current?.closest('.view');
    if (!view) return;
    const observer = new ResizeObserver(([entry]) =>
      setRoomy((entry?.contentRect.width ?? 0) >= OUTLINE_ROOM),
    );
    observer.observe(view);
    return () => observer.disconnect();
  }, [enough]);
  // too narrow for the list beside the page, as a side of a split is, it opens from a button in the top bar
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    setSlot(ref.current?.closest('.view')?.querySelector<HTMLElement>('.topbar-outline-slot') ?? null);
  }, [enough]);
  useEffect(() => {
    const view = ref.current?.closest('.view');
    const scroller = view?.querySelector('.page-scroll');
    if (!view || !scroller || !enough) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const viewTop = view.getBoundingClientRect().top;
      const cover = view.querySelector('.page-cover');
      const below = cover ? cover.getBoundingClientRect().bottom - viewTop + 24 : 0;
      setTop(below > 64 ? below : null);
      let current = -1;
      elements().forEach((element, index) => {
        if (element.getBoundingClientRect().top - viewTop < 120) current = index;
      });
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enough, doc]);
  // kept in the page while there are too few headings, so it can find them as they are written
  if (!enough) return <nav ref={ref} hidden />;
  const jump = (index: number) => elements()[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // a heading owns the smaller headings after it, up to the next one of its size or bigger
  const hasChildren = (index: number) => (headings[index + 1]?.level ?? 0) > headings[index]!.level;
  const hidden = new Set<number>();
  for (const index of folded) {
    for (
      let next = index + 1;
      next < headings.length && headings[next]!.level > headings[index]!.level;
      next++
    )
      hidden.add(next);
  }
  // a section folded away shows as reading the heading it is folded under
  let marked = active;
  while (marked > 0 && hidden.has(marked)) marked--;
  const toggle = (index: number) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  const list = (
    <ul>
      {headings.map((heading, index) =>
        hidden.has(index) ? null : (
          <li
            key={index}
            className={index === marked ? 'is-active' : undefined}
            style={{ '--level': heading.level } as React.CSSProperties}
          >
            {hasChildren(index) && (
              <button
                type="button"
                className="outline-fold"
                aria-expanded={!folded.has(index)}
                aria-label={folded.has(index) ? t('common.expand') : t('common.collapse')}
                onClick={() => toggle(index)}
              >
                <ChevronRight size={12} />
              </button>
            )}
            <button type="button" className="outline-link" onClick={() => jump(index)}>
              {heading.text}
            </button>
          </li>
        ),
      )}
    </ul>
  );
  return (
    <nav
      ref={ref}
      className={`page-outline${roomy ? ' is-roomy' : ''}`}
      style={top === null ? undefined : { top, maxHeight: `calc(100% - ${top + 46}px)` }}
      aria-label={t('page.outlineAria')}
    >
      <p className="page-outline-title">{t('page.onThisPage')}</p>
      {roomy && list}
      {!roomy &&
        slot &&
        createPortal(
          <span
            className={`outline-pop${opened ? ' is-open' : ''}`}
            onMouseEnter={() => setOpened(true)}
            onMouseLeave={() => setOpened(false)}
          >
            <button
              type="button"
              className={`icon-button${opened ? ' is-active' : ''}`}
              aria-label={t('page.onThisPage')}
              title={t('page.onThisPage')}
              aria-expanded={opened}
              onClick={() => setOpened((current) => !current)}
            >
              <TableOfContents size={16} strokeWidth={1.75} />
            </button>
            {opened && (
              <div className="outline-pop-panel page-outline-panel popover" role="navigation">
                <p className="page-outline-title">{t('page.onThisPage')}</p>
                {list}
              </div>
            )}
          </span>,
          slot,
        )}
    </nav>
  );
}

// an empty page offers the templates there are, one click fills it in
function TemplateStart({ pageId, doc }: { pageId: PageId; doc: typeof EMPTY_DOC }) {
  const state = useWorkspace();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const templates = useMemo(() => listTemplates(state), [state]);
  const page = state.pages[pageId];
  const empty = isDocEmpty(doc);
  if (!empty || templates.length === 0 || !page || page.kind !== 'page') return null;
  if (templates.some((template) => template.id === pageId)) return null;
  return (
    <div className="template-start">
      <button type="button" className="link-button" onClick={(event) => setMenu(event.currentTarget)}>
        <LayoutTemplate size={14} /> {t('page.startFromTemplate')}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          label={t('dialogs.templates')}
          onClose={() => setMenu(null)}
          entries={templates.map((template) => ({
            label: displayTitle(template),
            icon: FileText,
            onSelect: () => applyTemplateTo(pageId, template.id),
          }))}
        />
      )}
    </div>
  );
}
