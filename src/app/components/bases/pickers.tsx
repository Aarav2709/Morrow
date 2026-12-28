// the fields the menus of a base are made of
import { useEffect, useId, useRef, useState } from 'react';
import { FILE } from '../../../core/bases/conditions';
import { FILE_PROPERTIES, noteProperties } from '../../../core/bases/properties';
import type { PropertyId } from '../../../core/bases/definition';
import type { Base } from '../../../core/bases/run';
import { t } from '../../i18n';
import { labelOf } from './labels';
import { useBasePlace } from './place';

// a property written with other capitals is the same one
export const isSameProperty = (a: PropertyId, b: PropertyId) => a.toLowerCase() === b.toLowerCase();

// every property there is, in the three kinds a base has
export function PropertySelect({
  base,
  label,
  value,
  onChange,
  none,
  file = false,
  without = [],
}: {
  base: Base;
  label: string;
  value: PropertyId | null;
  onChange: (id: PropertyId | null) => void;
  // what picking none is called, left out where there has to be one
  none?: string;
  // offers the file itself too, which can be asked for what no property says
  file?: boolean;
  // the ones there is no need to pick again
  without?: PropertyId[];
}) {
  const { vault } = useBasePlace();
  const { definition } = base;
  const kinds: Array<[string, PropertyId[]]> = [
    [t('database.properties'), noteProperties(vault)],
    [t('bases.fields.file'), file ? [FILE, ...FILE_PROPERTIES] : FILE_PROPERTIES],
    [t('bases.formulas'), Object.keys(definition.formulas).map((name) => `formula.${name}`)],
  ];
  const offered = kinds.map(
    ([kind, ids]) => [kind, ids.filter((id) => !without.some((other) => isSameProperty(id, other)))] as const,
  );
  const listed = kinds.flatMap(([, ids]) => ids).find((id) => value !== null && isSameProperty(id, value));
  return (
    <select
      className="text-input small"
      aria-label={label}
      value={listed ?? value ?? ''}
      onChange={(event) => onChange(event.target.value || null)}
    >
      {none !== undefined && <option value="">{none}</option>}
      {value !== null && !listed && <option value={value}>{labelOf(value, definition)}</option>}
      {offered.map(
        ([kind, ids]) =>
          ids.length > 0 && (
            <optgroup key={kind} label={kind}>
              {ids.map((id) => (
                <option key={id} value={id}>
                  {id === FILE ? t('bases.theFile') : labelOf(id, definition)}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </select>
  );
}

const PAUSE_MS = 350;

// what is typed counts once the typing rests, as each letter would work the whole view out again
export function TypedField({
  label,
  value,
  type = 'text',
  known,
  onCommit,
  ...rest
}: {
  label: string;
  value: string;
  type?: 'text' | 'number';
  // words to pick from while typing
  known?: () => string[];
  onCommit: (text: string) => void;
  className?: string;
  placeholder?: string;
  min?: number;
}) {
  const list = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [offered, setOffered] = useState<string[]>([]);
  const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const commit = () => {
    if (!waiting.current) return;
    const { text, timer } = waiting.current;
    clearTimeout(timer);
    waiting.current = null;
    onCommit(text);
  };
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  // closing the panel does not lose the last words
  useEffect(() => () => latest.current(), []);
  return (
    <>
      <input
        className="text-input small"
        type={type}
        aria-label={label}
        list={known ? list : undefined}
        spellCheck={false}
        value={draft ?? value}
        onFocus={() => known && setOffered(known())}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (waiting.current) clearTimeout(waiting.current.timer);
          waiting.current = { text, timer: setTimeout(() => latest.current(), PAUSE_MS) };
        }}
        onBlur={() => {
          commit();
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
        {...rest}
      />
      {known && (
        <datalist id={list}>
          {offered.map((word) => (
            <option key={word} value={word} />
          ))}
        </datalist>
      )}
    </>
  );
}
