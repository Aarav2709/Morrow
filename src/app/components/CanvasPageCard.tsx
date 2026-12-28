import { Maximize2 } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { docToPlainText } from '../../core/doc';
import { displayTitle } from '../../core/model';
import type { PageId, WorkspaceState } from '../../core/model';
import { isEffectivelyTrashed } from '../../core/tree';
import { drawnScale } from '../editor/pagePlace';
import { t } from '../i18n';
import { getPreferences } from '../platform/preferences';
import { openPage } from '../router';
import { getSession, useWorkspace } from '../workspace';
import { PAGE_CARD_CHARS } from './canvasState';
import { EmbeddedPage } from './EmbeddedPage';
import { PageIcon } from './Sidebar';

const CanvasView = lazy(() => import('./CanvasView').then((module) => ({ default: module.CanvasView })));

// smaller than this the words can't be read, and a canvas seen whole may have hundreds of pages on it
export const READABLE_ZOOM = 0.35;
// how far outside the window a page is made ready, so it is there once it is moved into view
const AHEAD = '240px';

// pages are made ready one after another with a pause between them, a canvas full of them would stand still as
// it opens otherwise
const waiting: Array<() => void> = [];
let turn: ReturnType<typeof setTimeout> | null = null;
function nextTurn(): void {
  waiting.shift()?.();
  turn = waiting.length > 0 ? setTimeout(nextTurn, 24) : null;
}
function takeTurn(start: () => void): () => void {
  waiting.push(start);
  turn ??= setTimeout(nextTurn, 0);
  return () => {
    const at = waiting.indexOf(start);
    if (at >= 0) waiting.splice(at, 1);
  };
}

// a page that can't be written in where it shows is opened instead. a canvas is one, its cards would be too small
// to work on in a card
export function canWriteOnCanvas(state: WorkspaceState, id: PageId): boolean {
  const page = state.pages[id];
  return (
    !!page &&
    page.kind !== 'canvas' &&
    !getPreferences().readingMode &&
    !getSession().unreadable.has(id) &&
    !isEffectivelyTrashed(state.pages, id)
  );
}

// a page on a canvas the way it is when it is open, scrolled and written in where it sits. on a canvas that is on
// another one it is only its name and its words: two that show each other would never end
export const CanvasPageCard = memo(function CanvasPageCard({
  pageId,
  readable,
  editable,
  editing,
  startAt,
  onDone,
}: {
  pageId: PageId;
  readable: boolean;
  // whether the canvas can be changed. one that can't leaves a page's links and buttons to be clicked
  editable: boolean;
  editing: boolean;
  // where the double click was that began the writing
  startAt: RefObject<{ x: number; y: number } | null>;
  onDone: () => void;
}) {
  const state = useWorkspace();
  const page = state.pages[pageId];
  const card = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const live = ready || (editing && near);

  useEffect(() => {
    const element = card.current;
    const canvas = element?.closest('.canvas-view');
    if (!element || !canvas || canvas.parentElement?.closest('.canvas-view')) return;
    const watch = new IntersectionObserver(
      (entries) => setNear(entries.some((entry) => entry.isIntersecting)),
      { root: canvas, rootMargin: AHEAD },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (ready || !near || !readable) return;
    return takeTurn(() => setReady(true));
  }, [ready, near, readable]);

  // the cursor goes where the double click was. without one it goes to the end of a page seen whole, and to the
  // first line in view of a longer one, which stays where it was scrolled to
  useEffect(() => {
    if (!editing || !live) return;
    const frame = requestAnimationFrame(() => {
      const body = card.current?.querySelector('.canvas-page-body');
      const text = body?.querySelector<HTMLElement & { editor?: Editor }>('.ProseMirror');
      if (!body || !text?.editor?.isEditable) return;
      const { editor } = text;
      const line = parseFloat(getComputedStyle(text).lineHeight) * drawnScale(text);
      const point =
        startAt.current ??
        (body.scrollHeight > body.clientHeight + 1
          ? { x: text.getBoundingClientRect().left + 1, y: body.getBoundingClientRect().top + line }
          : null);
      startAt.current = null;
      const at = point && editor.view.posAtCoords({ left: point.x, top: point.y });
      editor.commands.focus(at ? at.pos : 'end', { scrollIntoView: !at });
    });
    return () => cancelAnimationFrame(frame);
  }, [editing, live, startAt]);

  const words = useMemo(
    () => (live ? '' : docToPlainText(state.docs[pageId] ?? { type: 'doc' }).slice(0, PAGE_CARD_CHARS)),
    [live, state.docs, pageId],
  );
  if (!page) return <span className="canvas-placeholder">{t('canvas.pageMissing')}</span>;
  const open = editing || !editable;
  return (
    <div ref={card} className="canvas-page">
      <div className="canvas-page-head">
        <PageIcon page={page} />
        <strong className="canvas-page-title">{displayTitle(page)}</strong>
        <button
          type="button"
          className="icon-button small canvas-page-open"
          tabIndex={-1}
          title={t('canvas.openAsAFullPage')}
          aria-label={t('canvas.openAsAFullPage')}
          onClick={() => openPage(pageId)}
        >
          <Maximize2 size={14} />
        </button>
      </div>
      {live ? (
        <div className={`canvas-page-body embedded-scroll${open ? ' is-open' : ''}`}>
          {/* until it is written in a page is moved with its card, a click never lands on something in it */}
          <div className="canvas-page-content" inert={!open || page.kind === 'canvas'}>
            {page.kind === 'canvas' ? (
              <Suspense fallback={null}>
                <CanvasView embedded pageId={pageId} doc={state.docs[pageId]} editable={false} />
              </Suspense>
            ) : (
              // a database that can't be changed looks faded, which it is not while it waits to be worked on
              <EmbeddedPage
                pageId={pageId}
                editable={page.database || page.kind === 'base' ? editable : editing}
                onEscape={onDone}
              />
            )}
          </div>
        </div>
      ) : (
        <p className="canvas-page-text">{words}</p>
      )}
    </div>
  );
});
