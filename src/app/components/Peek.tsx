import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { closePeek } from '../tabs';

// what closes with escape on its own before the window it is over does
const OVER =
  '.floating-layer, .popover:not(.table-toolbar), .dialog-backdrop, .lightbox, .peek .find-bar, .peek .is-block-selected, .peek .is-extra-selection';

// a row of a database in a window over the page, which stays as it was under it
export function Peek({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    // a new row puts the cursor in its title by itself
    if (!element?.contains(previous)) element?.focus();
    let busy = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === 'Escape')
        busy = Array.from(document.querySelectorAll(OVER)).some((item) => item.checkVisibility());
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || busy) return;
      // the editor says it took every escape, whether there was something to do or not
      const inWords = event.target instanceof Element && event.target.matches('.ProseMirror');
      if (event.defaultPrevented && !inWords) return;
      event.preventDefault();
      // out of what is being written first, then out of the window
      const { activeElement } = document;
      if (activeElement instanceof HTMLElement && activeElement.matches('input, textarea, [contenteditable]'))
        element?.focus();
      else closePeek();
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', onKey);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="peek-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && closePeek()}
    >
      <div ref={ref} className="peek" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>
  );
}
