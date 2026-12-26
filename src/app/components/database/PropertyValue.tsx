import { isDayAlone, lockedTime, rowsOf } from '../../../core/database';
import { Check, ExternalLink, Mail, Phone, Plus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { contactHref, validContact } from '../../../core/contact';
import {
  fileList,
  formatNumber,
  formatValue,
  formulaResult,
  formulaRuns,
  progressMax,
  rollupRelation,
  rollupResult,
  rollupShape,
  TITLE_PROP,
  valueOf,
} from '../../../core/database';
import { displayTitle } from '../../../core/model';
import { findPagesByTitle, resolveLinkTarget } from '../../../core/search';
import { openRow } from '../../openRow';
import { propertyChangeCount, stepProperties, useWorkspace } from '../../workspace';
import { PageIcon } from '../Sidebar';
import { PROP_TYPES } from '../../../core/model';
import { reservedPropertyName } from '../../../core/vault/pageFile';
import { newId } from '../../platform/files';
import { dateLocale, t, tp } from '../../i18n';
import { toast } from '../../ui';
import type {
  DatabaseDef,
  PageId,
  PageMeta,
  PropDef,
  PropType,
  PropValue,
  RollupDef,
  SelectOption,
} from '../../../core/model';
import { openExternal } from '../../platform/desktop';
import { Menu } from '../Menu';
import { Popover } from '../Popover';
import { FormulaWords, formulaText } from './FormulaWords';
import { PROP_ICONS } from './propIcons';
import { FileChips, FilesInput } from './FilesProperty';
import { PlaceInput, PlaceLink } from './PlaceInput';
import { defaultStatusOptions, ensureOption, setValue, updateDatabase } from './data';
import { RelationLimit, SelfTwoWay } from './RelationOptions';
import { RollupFields } from './RollupOptions';
import { makeTwoWay, relationTargets } from './relations';
import { Select } from '../Select';
import { Switch } from '../primitives';
import { propLabel, statusGroupLabel } from '../../i18n/labels';
import { STATUS_GROUPS } from '../../../core/model';
import { guessStatusGroup, optionGroup, orderedOptions } from '../../../core/status';
import { DateValueField } from './DateProperty';
import { describeDateValue } from '../../dateValues';
import { buttonHosts } from '../../../core/buttons';
import type { ButtonDef } from '../../../core/buttons';
import { buttonLabel, clickButton } from '../../buttons';

export function Chip({ option }: { option: Pick<SelectOption, 'name' | 'color'> }) {
  return <span className={`chip color-${option.color}`}>{option.name}</span>;
}

type NumberProp = Pick<PropDef, 'display' | 'max' | 'color' | 'format' | 'decimals'>;

// a number in its property's currency or percent, with separators in the interface's language
export function numberText(prop: NumberProp, value: number): string {
  return formatNumber(value, prop, dateLocale());
}

// how far along a number is, from none to all of the property's maximum
function shareOf(prop: NumberProp, value: number): number {
  const max = progressMax(prop);
  return max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
}

// the fill colour of a bar or ring, picked in the property's settings
function progressStyle(prop: NumberProp): React.CSSProperties | undefined {
  return prop.color ? ({ '--progress': `var(--solid-${prop.color})` } as React.CSSProperties) : undefined;
}

// beside a bar or ring: the number itself in its currency or percent when it has a format, else how far along
function progressLabel(prop: NumberProp, value: number): string {
  return prop.format ? numberText(prop, value) : `${Math.round(shareOf(prop, value) * 100)}%`;
}

function progressTitle(prop: NumberProp, value: number): string {
  return `${numberText(prop, value)} / ${numberText(prop, progressMax(prop))}`;
}

// a number shown as how far along it is, out of the property's maximum
export function ProgressBar({ prop, value }: { prop: NumberProp; value: number }) {
  return (
    <span className="prop-progress" style={progressStyle(prop)} title={progressTitle(prop, value)}>
      <span className="prop-progress-track">
        <span className="prop-progress-fill" style={{ width: `${shareOf(prop, value) * 100}%` }} />
      </span>
      <span className="prop-progress-label">{progressLabel(prop, value)}</span>
    </span>
  );
}

const RING_RADIUS = 7;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

// the same as a bar, drawn as a circle that fills clockwise from the top
export function ProgressRing({ prop, value }: { prop: NumberProp; value: number }) {
  const share = shareOf(prop, value);
  return (
    <span className="prop-progress prop-ring" style={progressStyle(prop)} title={progressTitle(prop, value)}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle className="prop-ring-track" cx="9" cy="9" r={RING_RADIUS} />
        {/* the round end of an empty arc would still show as a dot */}
        {share > 0 && (
          <circle
            className="prop-ring-fill"
            cx="9"
            cy="9"
            r={RING_RADIUS}
            strokeDasharray={`${share * RING_LENGTH} ${RING_LENGTH}`}
            transform="rotate(-90 9 9)"
          />
        )}
      </svg>
      <span className="prop-progress-label">{progressLabel(prop, value)}</span>
    </span>
  );
}

// a number as its property shows it: a bar, a ring, or text in its currency or percent
export function NumberView({ prop, value }: { prop: NumberProp; value: number }) {
  if (prop.display === 'bar') return <ProgressBar prop={prop} value={value} />;
  if (prop.display === 'ring') return <ProgressRing prop={prop} value={value} />;
  return <span className="prop-text prop-number">{numberText(prop, value)}</span>;
}

// a value shown on a card or in a list, never editable
export function PropertyDisplay({
  prop,
  value,
  database,
  row,
}: {
  prop: PropDef;
  value: PropValue;
  // the database the property is one of, so a rollup finds the pages its relation links to among their rows
  database?: DatabaseDef;
  // the row the value is of, so a formula shows the styles and links it gives its words
  row?: PageMeta;
}) {
  if (value === null || value === undefined || value === '' || value === false) return null;
  if ((prop.type === 'number' || prop.type === 'formula') && typeof value === 'number')
    return <NumberView prop={prop} value={value} />;
  switch (prop.type) {
    case 'select':
    case 'status': {
      const option = prop.options.find((candidate) => candidate.id === value);
      return option ? <Chip option={option} /> : null;
    }
    case 'multiSelect':
      return (
        <>
          {(Array.isArray(value) ? value : []).map((id) => {
            const option = prop.options.find((candidate) => candidate.id === id);
            return option ? <Chip key={id} option={option} /> : null;
          })}
        </>
      );
    case 'checkbox':
      return (
        <span className="prop-check">
          <Check size={12} /> {prop.name}
        </span>
      );
    // a formula that gives true is ticked like a checkbox property, false already shows nothing above
    case 'formula': {
      if (value === true)
        return (
          <span className="prop-check">
            <Check size={12} /> {prop.name}
          </span>
        );
      const runs = row && database ? formulaRuns(row, prop, database) : null;
      return (
        <span className="prop-text">{runs ? <FormulaWords runs={runs} /> : formulaText(prop, value)}</span>
      );
    }
    case 'date':
      return <span className="prop-text">{describeDateValue(prop, value)}</span>;
    case 'createdTime':
    case 'editedTime':
      return typeof value === 'number' ? <RowTime time={value} /> : null;
    case 'relation':
      return <RelationChips targets={Array.isArray(value) ? value : [String(value)]} prop={prop} />;
    case 'files':
      return <FileChips paths={fileList(value)} />;
    case 'email':
    case 'phone':
      return <ContactLink type={prop.type} value={String(value)} />;
    case 'place':
      return <PlaceLink value={value} />;
    case 'rollup':
      return (
        <RollupValue
          prop={prop}
          value={value}
          relation={(database && rollupRelation(prop, database)) ?? undefined}
        />
      );
    default:
      return <span className="prop-text">{formatValue(prop, value)}</span>;
  }
}

// what the mail or call button and link say for an address or a number
function contactLabel(type: 'email' | 'phone', text: string): string {
  return type === 'email'
    ? t('database.emailTo', { address: text.trim() })
    : t('database.callNumber', { number: text.trim() });
}

function invalidContact(type: PropType): string {
  return type === 'email' ? t('database.invalidEmail') : t('database.invalidPhone');
}

// an email or a phone number on a card that opens the system's mail or call app, one that would reach no one
// is shown as written and marked
export function ContactLink({ type, value }: { type: 'email' | 'phone'; value: string }) {
  const href = contactHref(type, value);
  if (!href)
    return (
      <span className="prop-text is-invalid" title={invalidContact(type)}>
        {value}
      </span>
    );
  const open = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    openExternal(href);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      className="prop-text prop-contact"
      title={contactLabel(type, value)}
      aria-label={contactLabel(type, value)}
      onClick={open}
      onKeyDown={(event) => event.key === 'Enter' && open(event)}
    >
      {value}
    </span>
  );
}

// the page when it is one of the rows, nothing when it lives somewhere else
const rowIn = (rows: PageMeta[], id: PageId | null) =>
  id && rows.some((row) => row.id === id) ? id : undefined;

// related pages as small links, a name that no longer matches a page is shown faded. a relation to one
// database finds each among its rows, so a page elsewhere with the same name is never the one shown, and
// shows the properties of each row it was set to
export function RelationChips({ targets, prop }: { targets: string[]; prop?: PropDef }) {
  const state = useWorkspace();
  const target = prop?.relation ? state.pages[prop.relation] : undefined;
  const rows = target?.database ? rowsOf(state, target.id) : null;
  const shown = (prop?.showProps ?? []).flatMap((id) => {
    const item = target?.database?.properties.find((candidate) => candidate.id === id);
    return item ? [item] : [];
  });
  return (
    <>
      {targets.map((wanted) => {
        const key = wanted.trim().toLowerCase();
        // a link written by hand as a file name or a path still finds its row, as long as it is one of them
        const id = rows
          ? (rows.find((row) => displayTitle(row).toLowerCase() === key)?.id ??
            rowIn(rows, resolveLinkTarget(state, wanted)))
          : resolveLinkTarget(state, wanted);
        const page = id ? state.pages[id] : undefined;
        return (
          <span
            key={wanted}
            role="link"
            tabIndex={0}
            className={`relation-chip${page ? '' : ' is-missing'}`}
            data-page-id={page?.id}
            title={
              page
                ? t('database.openTitle', { title: displayTitle(page) })
                : t('database.doesNotExist', { target: wanted })
            }
            onClick={(event) => {
              if (!page) return;
              event.stopPropagation();
              openRow(page.id);
            }}
            onKeyDown={(event) => event.key === 'Enter' && page && openRow(page.id)}
          >
            {page && <PageIcon page={page} />}
            {page ? displayTitle(page) : wanted}
            {page &&
              target?.database &&
              shown.map((item) => {
                const value = valueOf(page, item.id, target.database ?? undefined);
                // a relation shown inside a relation stays words, so rows that link to each other never loop,
                // and files and rollups stay words too, a link inside the link to the row would be one too many
                return value === null || value === '' || value === false ? null : (
                  <span key={item.id} className="relation-chip-prop" title={item.name}>
                    {item.type === 'relation' || item.type === 'files' || item.type === 'rollup' ? (
                      formatValue(item, value)
                    ) : (
                      <PropertyDisplay prop={item} value={value} />
                    )}
                  </span>
                );
              })}
          </span>
        );
      })}
    </>
  );
}

export function formatDay(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

// when a row was made or last changed, with the day and time in the interface's language. morrow keeps
// these itself, so they are only ever shown
export function RowTime({ time, cell }: { time: number; cell?: boolean }) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <time className={`prop-text prop-time${cell ? ' is-cell' : ''}`} dateTime={date.toISOString()}>
      {isDayAlone(date)
        ? date.toLocaleDateString(dateLocale(), { dateStyle: 'medium' })
        : date.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  );
}

// the editor for one value of one row, used in table cells and on row pages. wrap shows text over as many
// lines as it needs, for a view that wraps all its columns
export function PropertyInput({
  dbId,
  prop,
  row,
  editable,
  wrap = false,
}: {
  dbId: PageId;
  prop: PropDef;
  row: PageMeta;
  editable: boolean;
  wrap?: boolean;
}) {
  const value = row.properties[prop.id] ?? null;
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const label = t('properties.valueOf', { key: prop.name, title: displayTitle(row) });

  switch (prop.type) {
    case 'formula':
      return <FormulaCell dbId={dbId} prop={prop} row={row} />;
    // given by the database when the row is made, nobody types one
    case 'uniqueId':
      return <span className="prop-text prop-unique-id">{formatValue(prop, value)}</span>;
    case 'createdTime':
      return <RowTime time={lockedTime(value) ?? row.createdAt} cell />;
    case 'editedTime':
      return <RowTime time={lockedTime(value) ?? row.updatedAt} cell />;
    case 'rollup':
      return <RollupCell dbId={dbId} prop={prop} row={row} />;
    case 'button':
      return <ButtonCell prop={prop} row={row} editable={editable} />;
    case 'relation': {
      const targets = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
      return (
        <>
          <button
            type="button"
            className="prop-select"
            aria-label={label}
            disabled={!editable}
            onClick={(event) => setPicker(event.currentTarget)}
          >
            {targets.length === 0 && editable && <span className="prop-empty">{t('database.empty')}</span>}
            <RelationChips targets={targets} prop={prop} />
          </button>
          {picker && (
            <RelationPicker
              row={row}
              prop={prop}
              targets={targets}
              anchor={picker}
              onClose={() => setPicker(null)}
            />
          )}
        </>
      );
    }
    case 'files':
      return <FilesInput rowId={row.id} prop={prop} value={value} label={label} editable={editable} />;
    case 'checkbox':
      return (
        <input
          type="checkbox"
          className="prop-checkbox"
          aria-label={label}
          checked={value === true}
          disabled={!editable}
          onChange={(event) => setValue(row.id, prop.id, event.target.checked)}
        />
      );
    case 'number': {
      const input = (
        <NumberInput
          prop={prop}
          label={label}
          value={typeof value === 'number' ? value : null}
          editable={editable}
          onCommit={(number) => setValue(row.id, prop.id, number)}
        />
      );
      if (!prop.display) return input;
      return (
        <span className="prop-progress-edit">
          {typeof value === 'number' && <NumberView prop={prop} value={value} />}
          {input}
        </span>
      );
    }
    case 'date':
      return (
        <DateValueField
          prop={prop}
          label={label}
          value={value}
          disabled={!editable}
          onChange={(next) => setValue(row.id, prop.id, next)}
        />
      );
    case 'url':
      return (
        <span className="prop-url">
          {wrap ? (
            <WrappedText
              label={label}
              value={typeof value === 'string' ? value : ''}
              editable={editable}
              singleLine
              onCommit={(text) => setValue(row.id, prop.id, text.trim() || null)}
            />
          ) : (
            <DraftInput
              type="url"
              label={label}
              value={typeof value === 'string' ? value : ''}
              editable={editable}
              onCommit={(text) => setValue(row.id, prop.id, text.trim() || null)}
            />
          )}
          {typeof value === 'string' && /^https?:\/\//i.test(value) && (
            <button
              type="button"
              className="icon-button tiny"
              aria-label={t('editor.openLink')}
              onClick={() => openExternal(value)}
            >
              <ExternalLink size={13} />
            </button>
          )}
        </span>
      );
    case 'email':
    case 'phone': {
      const text = typeof value === 'string' ? value : '';
      const href = contactHref(prop.type, text);
      const invalid = !validContact(prop.type, text);
      const Icon = prop.type === 'email' ? Mail : Phone;
      return (
        <span className="prop-url" title={invalid ? invalidContact(prop.type) : undefined}>
          <DraftInput
            type="text"
            inputMode={prop.type === 'email' ? 'email' : 'tel'}
            invalid={invalid}
            label={label}
            value={text}
            editable={editable}
            onCommit={(next) => {
              const clean = next.trim();
              setValue(row.id, prop.id, clean || null);
              // kept as typed so nothing is lost, but said at once so a typo is caught
              if (!validContact(prop.type, clean)) toast(invalidContact(prop.type), { tone: 'error' });
            }}
          />
          {href && (
            <button
              type="button"
              className="icon-button tiny"
              aria-label={contactLabel(prop.type, text)}
              title={contactLabel(prop.type, text)}
              onClick={() => openExternal(href)}
            >
              <Icon size={13} />
            </button>
          )}
        </span>
      );
    }
    case 'place':
      return <PlaceInput prop={prop} row={row} label={label} editable={editable} />;
    case 'select':
    case 'multiSelect':
    case 'status': {
      const ids = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
      return (
        <>
          <button
            type="button"
            className="prop-select"
            aria-label={label}
            disabled={!editable}
            onClick={(event) => setPicker(event.currentTarget)}
          >
            {ids.length === 0 && editable && <span className="prop-empty">{t('database.empty')}</span>}
            {ids.map((id) => {
              const option = prop.options.find((candidate) => candidate.id === id);
              return option ? <Chip key={id} option={option} /> : null;
            })}
          </button>
          {picker && (
            <OptionPicker
              dbId={dbId}
              prop={prop}
              selected={ids}
              anchor={picker}
              onClose={() => setPicker(null)}
              row={row}
            />
          )}
        </>
      );
    }
    default: {
      const text = typeof value === 'string' ? value : value === null ? '' : String(value);
      if ((prop.type === 'text' && prop.wrap) || wrap)
        return (
          <WrappedText
            label={label}
            value={text}
            editable={editable}
            // only text holds more than one line, anything else wraps just to be read
            singleLine={prop.type !== 'text'}
            onCommit={(next) => setValue(row.id, prop.id, next || null)}
          />
        );
      return (
        <DraftInput
          type="text"
          label={label}
          value={text}
          editable={editable}
          onCommit={(next) => setValue(row.id, prop.id, next || null)}
        />
      );
    }
  }
}

// text shown in full, over as many lines as it needs. the box grows with what is typed, enter saves it and
// shift and enter starts a new line, unless it is a single line such as a name that only wraps to be read
export function WrappedText({
  label,
  value,
  editable,
  onCommit,
  className = 'prop-input prop-wrap',
  placeholder,
  singleLine = false,
  autoFocus,
  onDone,
}: {
  label: string;
  value: string;
  editable: boolean;
  onCommit: (text: string) => void;
  className?: string;
  placeholder?: string;
  singleLine?: boolean;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  return (
    <DraftInput
      type="text"
      label={label}
      value={value}
      editable={editable}
      onCommit={onCommit}
      className={className}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onDone={onDone}
      wrap
      multiline={!singleLine}
    />
  );
}

// a number's field. with a currency or percent it reads that way until it is clicked, then shows the plain
// number to type over, as a spreadsheet's cell does
function NumberInput({
  prop,
  label,
  value,
  editable,
  onCommit,
}: {
  prop: PropDef;
  label: string;
  value: number | null;
  editable: boolean;
  onCommit: (value: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  // the bar or ring beside the field already shows the value in its format
  const formatted = !prop.display && (prop.format || prop.decimals !== undefined) && value !== null;
  if (formatted && !editable)
    return (
      <span className="prop-input prop-number-view" aria-label={label}>
        {numberText(prop, value)}
      </span>
    );
  if (formatted && !editing)
    return (
      <button
        type="button"
        className="prop-input prop-number-view"
        aria-label={label}
        onClick={() => setEditing(true)}
        onFocus={() => setEditing(true)}
      >
        {numberText(prop, value)}
      </button>
    );
  return (
    <DraftInput
      type="number"
      label={label}
      value={value === null ? '' : String(value)}
      editable={editable}
      autoFocus={editing}
      onDone={() => setEditing(false)}
      onCommit={(text) => {
        const number = Number(text);
        onCommit(text.trim() && Number.isFinite(number) ? number : null);
      }}
    />
  );
}

// keeps typing local and saves on blur or enter, so every keystroke is not a separate change. wrap shows it
// in a box that grows to as many lines as the text needs, and multiline lets shift and enter start a new one
export function DraftInput({
  type,
  label,
  value,
  editable,
  onCommit,
  onDraft,
  placeholder,
  className,
  autoFocus,
  onDone,
  wrap = false,
  multiline = false,
  inputMode,
  invalid,
}: {
  type: 'text' | 'number' | 'url';
  label: string;
  value: string;
  editable: boolean;
  onCommit: (text: string) => void;
  // called with what is typed so far, for a panel that shows what it would give
  onDraft?: (text: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  // called when the input loses focus, changed or not
  onDone?: () => void;
  wrap?: boolean;
  multiline?: boolean;
  // the keyboard a phone shows, the field itself stays plain text so what is typed is kept exactly
  inputMode?: 'email' | 'tel';
  // a saved value that is not what the field asks for, kept but marked
  invalid?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  // the values this field saved, so undo inside it steps back through them. the browser's own undo knows
  // nothing of values set from outside the field and can empty it instead
  const undone = useRef<Array<{ before: string; after: string }>>([]);
  const redone = useRef<Array<{ before: string; after: string }>>([]);
  // enter and escape already dealt with the draft, the blur they cause still sees the old one
  const settled = useRef(false);
  const shown = draft ?? value;
  // a wrapped box is as tall as its lines, measured again when its text or its width changes, such as when
  // its column is made narrower
  useLayoutEffect(() => {
    const element = input.current;
    if (!wrap || !element) return;
    fitHeight(element);
  }, [shown, wrap]);
  useEffect(() => {
    const element = input.current;
    if (!wrap || !element || typeof ResizeObserver === 'undefined') return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      fitHeight(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [wrap]);
  const commit = () => {
    if (draft !== null && draft !== value) {
      const count = propertyChangeCount();
      onCommit(draft);
      // property changes join the shared history, anything else, such as a row's title, is kept here
      if (propertyChangeCount() === count) {
        undone.current.push({ before: value, after: draft });
        redone.current = [];
      }
    }
    setDraft(null);
    onDone?.();
  };
  const step = (direction: 'undo' | 'redo') => {
    // typing that is not saved yet goes first
    if (direction === 'undo' && draft !== null && draft !== value) return setDraft(null);
    if (!editable) return;
    const [from, to] = direction === 'undo' ? [undone, redone] : [redone, undone];
    const change = from.current.pop();
    if (!change) {
      setDraft(null);
      stepProperties(direction);
      return;
    }
    to.current.push(change);
    setDraft(null);
    onCommit(direction === 'undo' ? change.before : change.after);
  };
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  // undo and redo from the edit menu arrive as input events rather than keys
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
      event.preventDefault();
      stepRef.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    element.addEventListener('beforeinput', onBeforeInput);
    return () => element.removeEventListener('beforeinput', onBeforeInput);
  }, [wrap]);
  const field = {
    autoFocus,
    inputMode,
    spellCheck: inputMode ? false : undefined,
    className: `${className ?? 'prop-input'}${invalid ? ' is-invalid' : ''}`,
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    placeholder: placeholder ?? (editable ? t('database.empty') : ''),
    value: shown,
    readOnly: !editable,
    // a wrapped single line keeps no line breaks, a pasted one turns into a space
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text =
        wrap && !multiline ? event.target.value.replace(/\s*[\r\n]+\s*/g, ' ') : event.target.value;
      setDraft(text);
      onDraft?.(text);
    },
    onBlur: () => {
      if (!settled.current) return commit();
      settled.current = false;
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
        event.preventDefault();
        commit();
        settled.current = true;
        event.currentTarget.blur();
      }
      if (event.key === 'Escape') {
        setDraft(null);
        onDone?.();
        settled.current = true;
        event.currentTarget.blur();
      }
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault();
        step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      }
    },
  };
  return wrap ? <textarea ref={input} rows={1} {...field} /> : <input ref={input} type={type} {...field} />;
}

// sizes a wrapped box to the lines its text takes
function fitHeight(element: HTMLTextAreaElement): void {
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

function OptionPicker({
  dbId,
  prop,
  row,
  selected,
  anchor,
  onClose,
}: {
  dbId: PageId;
  prop: PropDef;
  row: PageMeta;
  selected: string[];
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const multi = prop.type === 'multiSelect';
  const status = prop.type === 'status';
  const shown = orderedOptions(prop).filter((option) =>
    option.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const exact = prop.options.some((option) => option.name.toLowerCase() === query.trim().toLowerCase());
  // a status lists its options under the stage each is in, an option typed in goes where its name says
  const sections = status
    ? STATUS_GROUPS.map((group) => ({
        group,
        options: shown.filter((option) => optionGroup(option) === group),
      })).filter((section) => section.options.length > 0)
    : [{ group: null, options: shown }];
  const newStage = status ? guessStatusGroup(query.trim()) : null;
  const choose = (id: string) => {
    if (multi) {
      const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
      setValue(row.id, prop.id, next.length ? next : null);
    } else {
      setValue(row.id, prop.id, selected[0] === id ? null : id);
      onClose();
    }
  };
  const create = () => {
    const option = ensureOption(dbId, prop.id, query);
    if (!option) return;
    setQuery('');
    if (multi) setValue(row.id, prop.id, [...selected.filter((id) => id !== option.id), option.id]);
    else {
      setValue(row.id, prop.id, option.id);
      onClose();
    }
  };
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={t('database.chooseAria', { name: prop.name })}
      className="option-picker"
    >
      <input
        className="text-input small"
        data-autofocus
        placeholder={prop.options.length ? t('database.findOrCreateOption') : t('database.createOption')}
        aria-label={t('database.option')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (query.trim() && !exact) create();
          else if (shown[0]) choose(shown[0].id);
        }}
      />
      <ul className="option-list" role="listbox" aria-multiselectable={multi}>
        {sections.flatMap(({ group, options }) => [
          group && (
            <li key={`stage-${group}`} role="presentation" className="option-stage">
              {statusGroupLabel(group)}
            </li>
          ),
          ...options.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                role="option"
                aria-selected={selected.includes(option.id)}
                className="option-row"
                onClick={() => choose(option.id)}
              >
                <Chip option={option} />
                {selected.includes(option.id) && <Check size={14} className="option-check" />}
              </button>
            </li>
          )),
        ])}
        {query.trim() && !exact && (
          <li>
            <button type="button" className="option-row" onClick={create}>
              <Plus size={14} /> {t('database.create')}
              <Chip option={{ name: query.trim(), color: 'gray' }} />
              {newStage && (
                <span className="muted small">
                  {t('database.statusCreateIn', { stage: statusGroupLabel(newStage) })}
                </span>
              )}
            </button>
          </li>
        )}
        {selected.length > 0 && (
          <li>
            <button
              type="button"
              className="option-row muted"
              onClick={() => {
                setValue(row.id, prop.id, null);
                onClose();
              }}
            >
              <X size={14} /> {t('database.clear')}
            </button>
          </li>
        )}
      </ul>
    </Popover>
  );
}

export function NewProperty({
  dbId,
  database,
  onDone,
}: {
  dbId: PageId;
  database: DatabaseDef;
  onDone?: () => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<PropType>('text');
  const [typeMenu, setTypeMenu] = useState<HTMLElement | null>(null);
  // a relation is set up as it is made: what it links to, whether it shows there too and how many it holds
  const [relation, setRelation] = useState('');
  const [twoWay, setTwoWay] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [limit, setLimit] = useState<1 | undefined>(undefined);
  // a rollup can be pointed at a relation and a property of its pages as it is made, too
  const [rollup, setRollup] = useState<RollupDef | undefined>(undefined);
  const state = useWorkspace();
  const relationTarget = relation ? state.pages[relation] : undefined;
  const TypeIcon = PROP_ICONS[type];
  const add = () => {
    const clean = name.trim();
    if (!clean) return;
    if (
      reservedPropertyName(clean) ||
      database.properties.some((prop) => prop.name.toLowerCase() === clean.toLowerCase())
    ) {
      toast(t('toasts.propNameDuplicate', { name: clean }), { tone: 'error' });
      return;
    }
    const id = newId();
    const linked = type === 'relation' && relationTarget?.database ? relation : '';
    const prop: PropDef = {
      id,
      name: clean,
      type,
      // a status starts with one option in each stage, as there is no way to pick one without options
      options: type === 'status' ? defaultStatusOptions() : [],
      ...(linked ? { relation: linked } : {}),
      ...(type === 'relation' && limit ? { limit } : {}),
      ...(type === 'rollup' && rollup ? { rollup } : {}),
    };
    if (!updateDatabase(dbId, (current) => ({ ...current, properties: [...current.properties, prop] })))
      return;
    if (linked && twoWay) makeTwoWay(dbId, id, linked === dbId && separate);
    setName('');
    setRelation('');
    setTwoWay(false);
    setSeparate(false);
    setLimit(undefined);
    setRollup(undefined);
    onDone?.();
  };
  return (
    <form
      className="db-new-prop"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <div className="db-rule">
        <input
          className="text-input small"
          placeholder={t('database.newProperty')}
          aria-label={t('page.newPropertyNameAria')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          type="button"
          className="button small db-type-button"
          aria-label={t('database.type')}
          aria-haspopup="menu"
          onClick={(event) => setTypeMenu(typeMenu ? null : event.currentTarget)}
        >
          <TypeIcon size={14} /> {propLabel(type)}
        </button>
        {typeMenu && (
          <Menu
            anchor={typeMenu}
            label={t('database.type')}
            onClose={() => setTypeMenu(null)}
            entries={PROP_TYPES.map((item) => ({
              label: propLabel(item),
              icon: PROP_ICONS[item],
              checked: item === type,
              onSelect: () => setType(item),
            }))}
          />
        )}
        <button type="submit" className="button small" disabled={!name.trim()}>
          {t('common.add')}
        </button>
      </div>
      {type === 'relation' && (
        <>
          <label className="field">
            <span>{t('database.relationTo')}</span>
            <Select<string>
              label={t('database.relationTo')}
              value={relationTarget?.database ? relation : ''}
              options={relationTargets(state, dbId)}
              onChange={setRelation}
            />
          </label>
          {relationTarget?.database && (
            <label className="field-inline">
              <span>{t('database.twoWay', { database: displayTitle(relationTarget) })}</span>
              <Switch
                label={t('database.twoWay', { database: displayTitle(relationTarget) })}
                checked={twoWay}
                onChange={setTwoWay}
              />
            </label>
          )}
          {relationTarget?.database && twoWay && relation === dbId && (
            <SelfTwoWay separate={separate} onChange={setSeparate} />
          )}
          <RelationLimit limit={limit} onChange={setLimit} />
        </>
      )}
      {type === 'rollup' && <RollupFields database={database} rollup={rollup} onChange={setRollup} />}
    </form>
  );
}

// a formula that gives true or false shows a tick box like a checkbox property, one nobody can tick. it
// is not disabled, a disabled box loses the accent colour and reads as switched off
export function FormulaCheck({ checked, label }: { checked: boolean; label: string }) {
  return (
    <input
      type="checkbox"
      className="prop-checkbox formula-check"
      aria-label={label}
      aria-readonly="true"
      checked={checked}
      readOnly
      tabIndex={-1}
      onClick={(event) => event.preventDefault()}
    />
  );
}

const NO_STEPS: ButtonDef = { label: '', steps: [] };

// a button property's cell: a click runs its steps for the row. it is drawn with its colour and emoji, and
// says which websites it sends to or opens before it is clicked
export function ButtonCell({ prop, row, editable }: { prop: PropDef; row: PageMeta; editable: boolean }) {
  const button = prop.button ?? NO_STEPS;
  const label = buttonLabel(button, prop.name);
  const hosts = buttonHosts(button);
  return (
    <button
      type="button"
      className={`button-chip${button.color ? ` color-${button.color}` : ''}`}
      disabled={!editable}
      title={hosts.length ? t('buttons.sendsTo', { hosts: hosts.join(', ') }) : undefined}
      onClick={(event) => {
        event.stopPropagation();
        void clickButton(button, row.id, `${row.id}:${prop.id}`, label);
      }}
    >
      {button.icon && <span className="button-chip-icon">{button.icon}</span>}
      <span className="button-chip-label">{label}</span>
    </button>
  );
}

function FormulaCell({ dbId, prop, row }: { dbId: PageId; prop: PropDef; row: PageMeta }) {
  const state = useWorkspace();
  const database = state.pages[dbId]?.database;
  if (!database) return null;
  const result = formulaResult(row, prop, database);
  if (result.error)
    return (
      <span className="formula-error" title={result.error}>
        {t('database.error')}
      </span>
    );
  if (typeof result.value === 'boolean')
    return (
      <FormulaCheck
        checked={result.value}
        label={t('properties.valueOf', { key: prop.name, title: displayTitle(row) })}
      />
    );
  if (typeof result.value === 'number')
    return prop.display ? (
      <NumberView prop={prop} value={result.value} />
    ) : (
      <span className="prop-text formula-value">{numberText(prop, result.value)}</span>
    );
  return (
    <span className="prop-text formula-value">
      {result.runs ? <FormulaWords runs={result.runs} /> : formulaText(prop, result.value)}
    </span>
  );
}

// a rollup's value for a row, worked out from the pages its relation links to. nothing until it has a relation
function RollupCell({ dbId, prop, row }: { dbId: PageId; prop: PropDef; row: PageMeta }) {
  const state = useWorkspace();
  const database = state.pages[dbId]?.database;
  const relation = database ? rollupRelation(prop, database) : null;
  if (!database || !relation) return null;
  const result = rollupResult(row, prop, database);
  if (result.error)
    return (
      <span className="formula-error" title={result.error}>
        {t('database.error')}
      </span>
    );
  return <RollupValue prop={prop} value={result.value} relation={relation} />;
}

// what a rollup works out, as it is: the names of the linked pages as links to them, other values as words,
// counts and sums as numbers or a bar, shares as percentages, days as dates and a date range as days
function RollupValue({ prop, value, relation }: { prop: PropDef; value: PropValue; relation?: PropDef }) {
  const state = useWorkspace();
  if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) return null;
  const shape = prop.rollup ? rollupShape(prop.rollup.calc) : 'list';
  if (Array.isArray(value)) {
    if (prop.rollup?.property === TITLE_PROP) {
      // the names are found among the relation's rows, without the properties its own cell shows of them
      return <RelationChips targets={value} prop={relation ? { ...relation, showProps: [] } : undefined} />;
    }
    // each linked page's checkbox is said in the chosen language, not as the english yes or no of plain text
    const target = relation?.relation ? state.pages[relation.relation]?.database : undefined;
    const rolled = target?.properties.find((item) => item.id === prop.rollup?.property);
    const word = (item: string) =>
      rolled?.type === 'checkbox'
        ? t(item === 'Yes' ? 'database.checked' : 'database.unchecked')
        : formatDay(item);
    return <span className="prop-text">{value.map(word).join(', ')}</span>;
  }
  if (typeof value !== 'number')
    return (
      <span className="prop-text">
        {shape === 'date' ? formatDay(String(value).slice(0, 10)) : String(value)}
      </span>
    );
  if (prop.display === 'bar' || prop.display === 'ring') return <NumberView prop={prop} value={value} />;
  const number = value.toLocaleString(dateLocale(), { maximumFractionDigits: 2 });
  return (
    <span className="prop-text">
      {shape === 'percent'
        ? `${number}%`
        : shape === 'days'
          ? tp('database.rollupDays', value, { count: number })
          : number}
    </span>
  );
}

// pick pages to relate a row to, among a database's rows or searching every page by title
function RelationPicker({
  row,
  prop,
  targets,
  anchor,
  onClose,
}: {
  row: PageMeta;
  prop: PropDef;
  targets: string[];
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const state = useWorkspace();
  const [query, setQuery] = useState('');
  const chosen = new Set(targets.map((target) => target.toLowerCase()));
  // a relation to one database offers its rows, a relation to any page searches them all
  const found = (
    prop.relation
      ? rowsOf(state, prop.relation)
          .filter(
            (page) => !query.trim() || displayTitle(page).toLowerCase().includes(query.trim().toLowerCase()),
          )
          .slice(0, 50)
      : findPagesByTitle(state, query, 12)
  ).filter((page) => page.id !== row.id);
  const toggle = (title: string) => {
    const on = chosen.has(title.toLowerCase());
    // a relation that holds one page swaps the old one for the one picked, and is done
    if (prop.limit === 1 && !on) {
      setValue(row.id, prop.id, [title]);
      onClose();
      return;
    }
    const next = on
      ? targets.filter((target) => target.toLowerCase() !== title.toLowerCase())
      : [...targets, title];
    setValue(row.id, prop.id, next.length ? next : null);
  };
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={t('database.relate', { title: displayTitle(row) })}
      className="db-panel relation-picker"
    >
      <input
        className="text-input small"
        data-autofocus
        placeholder={t('database.searchPages')}
        aria-label={t('database.searchPages')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul className="relation-list">
        {found.map((page) => {
          const title = displayTitle(page);
          const on = chosen.has(title.toLowerCase());
          return (
            <li key={page.id}>
              <button
                type="button"
                className={`relation-option${on ? ' is-on' : ''}`}
                onClick={() => toggle(title)}
              >
                <PageIcon page={page} />
                <span>{title}</span>
                {on && <Check size={13} />}
              </button>
            </li>
          );
        })}
        {found.length === 0 && <li className="muted small">{t('database.noPagesMatch')}</li>}
      </ul>
    </Popover>
  );
}
