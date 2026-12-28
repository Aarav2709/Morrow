// a base as the yaml in its file, written in directly. its views follow what is typed
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readDefinition } from '../../../core/bases/definition';
import { BaseError } from '../../../core/bases/expression';
import { baseDoc, baseText } from '../../../core/bases/page';
import type { PageId } from '../../../core/model';
import { t } from '../../i18n';
import { run, useWorkspace } from '../../workspace';
import { problemText } from './place';

const SAVE_DELAY_MS = 500;

function mistakeIn(source: string): string | null {
  try {
    readDefinition(source);
    return null;
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return problemText(error);
  }
}

export function BaseSource({ pageId, editable }: { pageId: PageId; editable: boolean }) {
  const doc = useWorkspace().docs[pageId];
  // what is typed and not saved yet
  const [draft, setDraft] = useState<string | null>(null);
  const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const text = draft ?? (doc ? baseText(doc) : '');
  const mistake = mistakeIn(text);

  const save = () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current.timer);
    const written = waiting.current.text;
    waiting.current = null;
    if (run({ type: 'page.setDoc', id: pageId, doc: baseDoc(written), now: Date.now() }).ok) setDraft(null);
  };
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => () => latest.current(), []);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${Math.max(320, element.scrollHeight)}px`;
  }, [text]);

  return (
    <div className="source-editor">
      <textarea
        ref={area}
        className="source-text"
        value={text}
        readOnly={!editable}
        spellCheck={false}
        aria-label={t('bases.sourceLabel')}
        onChange={(event) => {
          setDraft(event.target.value);
          if (waiting.current) clearTimeout(waiting.current.timer);
          waiting.current = {
            text: event.target.value,
            timer: setTimeout(() => latest.current(), SAVE_DELAY_MS),
          };
        }}
        onBlur={save}
      />
      {mistake && (
        <p className="source-error" role="alert">
          {mistake}
        </p>
      )}
    </div>
  );
}
