// where a base shows: on the page of its own file, inside another page, and in a ```base block
import { Maximize2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { baseDoc, baseText } from '../../../core/bases/page';
import { readDefinition } from '../../../core/bases/definition';
import { displayTitle } from '../../../core/model';
import type { PageId } from '../../../core/model';
import { isEffectivelyTrashed } from '../../../core/tree';
import { t } from '../../i18n';
import { usePreferences } from '../../platform/preferences';
import { openPage } from '../../router';
import { setUi } from '../../ui';
import { recordElsewhere, run, useWorkspace } from '../../workspace';
import { PageIcon } from '../Sidebar';
import { BaseView } from './BaseView';

function viewNames(source: string): string[] {
  try {
    return readDefinition(source).views.map((view) => view.name);
  } catch {
    return [];
  }
}

export function BasePage({
  pageId,
  self = pageId,
  editable,
  only,
}: {
  pageId: PageId;
  // the page it is shown in
  self?: PageId;
  editable: boolean;
  only?: string | null;
}) {
  const doc = useWorkspace().docs[pageId];
  return (
    <BaseView
      source={doc ? baseText(doc) : ''}
      self={self}
      editable={editable}
      onChange={
        editable
          ? (source) => run({ type: 'page.setDoc', id: pageId, doc: baseDoc(source), now: Date.now() })
          : undefined
      }
      only={only}
      place={pageId}
      onWrite={
        editable && self === pageId
          ? () => {
              openPage(pageId);
              setUi({ sourceMode: pageId });
            }
          : undefined
      }
    />
  );
}

// the base a ```base block holds, whose text is in the note
export function BaseBlock({
  source,
  self,
  onChange,
  onWrite,
}: {
  source: string;
  // null outside of a page, such as in an old version of one
  self: PageId | null;
  onChange: (source: string) => void;
  onWrite: () => void;
}) {
  const { pages } = useWorkspace();
  const { readingMode } = usePreferences();
  const now = useRef({ source, onChange });
  useEffect(() => {
    now.current = { source, onChange };
  });
  // a change made in the menus is taken back with ctrl+z outside of the words as well, as long as the base still
  // says what the change made of it
  const change = (next: string) => {
    const swap = (from: string, to: string) => () => {
      if (now.current.source !== from) return false;
      now.current.onChange(to);
      return true;
    };
    onChange(next);
    if (next !== source) recordElsewhere({ undo: swap(next, source), redo: swap(source, next) });
  };
  if (!source.trim()) return null;
  const editable = self !== null && !readingMode && !isEffectivelyTrashed(pages, self);
  return (
    <div className="inline-database">
      <BaseView
        source={source}
        self={self}
        editable={editable}
        onChange={editable ? change : undefined}
        onWrite={editable ? onWrite : undefined}
      />
    </div>
  );
}

// inside another page, with a way to it and to show one of its views alone, kept there as ![[File.base#View]]
export function EmbeddedBase({
  pageId,
  self,
  editable,
  only = null,
  onPickView,
}: {
  pageId: PageId;
  self?: PageId;
  editable: boolean;
  only?: string | null;
  onPickView?: (name: string | null) => void;
}) {
  const { pages, docs } = useWorkspace();
  const page = pages[pageId];
  if (!page) return null;
  const views = docs[pageId] ? viewNames(baseText(docs[pageId])) : [];
  const shown = views.find((name) => name.toLowerCase() === only?.toLowerCase()) ?? null;
  return (
    <div className="inline-database">
      <div className="inline-database-head">
        <button
          type="button"
          className="inline-database-title"
          data-page-id={page.id}
          onClick={() => openPage(page.id)}
        >
          <PageIcon page={page} />
          <span>{displayTitle(page)}</span>
        </button>
        {editable && onPickView && views.length > 1 && (
          <select
            className="text-input small inline-database-view"
            aria-label={t('database.showInPage')}
            title={t('database.showInPage')}
            value={shown ?? ''}
            onChange={(event) => onPickView(event.target.value || null)}
          >
            <option value="">{t('database.allViews')}</option>
            {[...new Set(views)].map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="icon-button"
          title={t('database.openAsAFullPage')}
          aria-label={t('database.openAsAFullPage')}
          onClick={() => openPage(page.id)}
        >
          <Maximize2 size={14} />
        </button>
      </div>
      <BasePage pageId={pageId} self={self} editable={editable} only={shown} />
    </div>
  );
}
