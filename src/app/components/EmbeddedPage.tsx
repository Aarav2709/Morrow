import { Lock } from 'lucide-react';
import { lazy, Suspense, useMemo } from 'react';
import { docToPlainText, findUnknownTypes } from '../../core/doc';
import { emptyDoc } from '../../core/model';
import type { PageId } from '../../core/model';
import { isEffectivelyTrashed } from '../../core/tree';
import { PageEditor } from '../editor/PageEditor';
import { t } from '../i18n';
import { usePreferences } from '../platform/preferences';
import { openPage } from '../router';
import { getSession, useWorkspace } from '../workspace';

const EMPTY_DOC = emptyDoc();
const nothing = () => {};

const EmbeddedCanvas = lazy(() =>
  import('./EmbeddedCanvas').then((module) => ({ default: module.EmbeddedCanvas })),
);
const EmbeddedDatabase = lazy(() =>
  import('./database/EmbeddedDatabase').then((module) => ({ default: module.EmbeddedDatabase })),
);
const EmbeddedBase = lazy(() =>
  import('./bases/BasePage').then((module) => ({ default: module.EmbeddedBase })),
);

// what is on a page, shown whole inside something else such as home, and written in right there. its title is
// up to whatever shows it, a database, a base and a canvas bring their own
export function EmbeddedPage({
  pageId,
  editable = true,
  onEscape,
}: {
  pageId: PageId;
  editable?: boolean;
  onEscape?: () => void;
}) {
  const state = useWorkspace();
  const { font, readingMode } = usePreferences();
  const page = state.pages[pageId];
  const doc = state.docs[pageId] ?? EMPTY_DOC;
  const unknown = useMemo(() => findUnknownTypes(doc), [doc]);
  if (!page) return <p className="muted">{t('canvas.pageMissing')}</p>;
  if (getSession().unreadable.has(pageId))
    return page.encrypted ? (
      // the password is asked for on the page itself, so home never opens with a box for one
      <button type="button" className="button small" onClick={() => openPage(pageId)}>
        <Lock size={14} /> {t('encrypt.lockedHint')}
      </button>
    ) : (
      <p className="muted">{t('page.contentUnreadable')}</p>
    );
  const live = editable && !readingMode && !isEffectivelyTrashed(state.pages, pageId);
  if (page.kind === 'canvas' || page.kind === 'base' || page.database)
    return (
      <Suspense fallback={null}>
        {page.database ? (
          <EmbeddedDatabase pageId={pageId} editable={live} />
        ) : page.kind === 'base' ? (
          <EmbeddedBase pageId={pageId} editable={live} />
        ) : (
          <EmbeddedCanvas pageId={pageId} editable={live} />
        )}
      </Suspense>
    );
  if (unknown.length > 0) return <pre className="readonly-text">{docToPlainText(doc)}</pre>;
  return (
    <div className={`embedded-page font-${font}`}>
      <PageEditor
        key={pageId}
        embedded
        pageId={pageId}
        doc={doc}
        editable={live}
        find={null}
        onDirty={nothing}
        onExitTop={nothing}
        onEscape={onEscape}
      />
    </div>
  );
}
