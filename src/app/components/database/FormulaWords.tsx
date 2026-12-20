import { parseDateValue } from '../../../core/dates';
import { formatValue } from '../../../core/database';
import type { FormulaRun } from '../../../core/formula';
import type { PropDef, PropValue } from '../../../core/model';
import { describeDateValue } from '../../dateValues';
import { dateLocale } from '../../i18n';
import { openExternal } from '../../platform/desktop';
import { openPage } from '../../router';
import { getState } from '../../workspace';

// where a formula's link() leads: a page by its id, or an address, a web one when it doesn't say what kind
function follow(href: string): void {
  if (getState().pages[href]) openPage(href);
  else openExternal(/^[\w-]+(?:\.[\w-]+)+(?:[/?#]|$)/.test(href) ? `https://${href}` : href);
}

// the words a formula gives, with the styles and links its style() and link() put on them. a link is a span
// rather than an anchor, as a card is a button and can hold no link of its own
export function FormulaWords({ runs }: { runs: readonly FormulaRun[] }) {
  return (
    <>
      {runs.map((run, index) => {
        const lines = [run.underline || run.href ? 'underline' : '', run.strike ? 'line-through' : ''];
        const style: React.CSSProperties = {
          ...(run.bold ? { fontWeight: 600 } : {}),
          ...(run.italic ? { fontStyle: 'italic' } : {}),
          ...(lines.some(Boolean) ? { textDecorationLine: lines.filter(Boolean).join(' ') } : {}),
          ...(run.color ? { color: `var(--c-${run.color}-text)` } : {}),
          ...(run.background ? { background: `var(--c-${run.background})` } : {}),
        };
        const { href } = run;
        const open = (event: { stopPropagation: () => void }) => {
          event.stopPropagation();
          follow(href!);
        };
        const words = run.code ? <code>{run.text}</code> : run.text;
        return href ? (
          <span
            key={index}
            role="link"
            tabIndex={0}
            className="prop-contact"
            style={style}
            title={getState().pages[href] ? undefined : href}
            onClick={open}
            onKeyDown={(event) => event.key === 'Enter' && open(event)}
          >
            {words}
          </span>
        ) : (
          <span key={index} className={run.background ? 'formula-shade' : undefined} style={style}>
            {words}
          </span>
        );
      })}
    </>
  );
}

// a formula's value as plain words, a date that runs to another read as a date property reads it
export function formulaText(prop: PropDef, value: PropValue): string {
  return typeof value === 'string' && value.includes('/') && parseDateValue(value)
    ? describeDateValue(prop, value)
    : formatValue(prop, value, dateLocale());
}
