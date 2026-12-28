// the filters of a base, those of the view and those all its views share: conditions to pick from lists, in groups
// that ask for all, any or none of them, and formulas for what the lists can't say
import {
  Copy,
  FolderOutput,
  Group,
  ListFilter,
  MoreHorizontal,
  Plus,
  SquareFunction,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import {
  FILE,
  needsValue,
  OPERATORS,
  propertyText,
  readCondition,
  readFilters,
  takesSeveral,
  writeCondition,
  writtenFilters,
} from '../../../core/bases/conditions';
import type {
  Condition,
  FilterGroup,
  Join,
  Operator,
  PropertyKind,
  Written,
} from '../../../core/bases/conditions';
import type { PropertyId } from '../../../core/bases/definition';
import { BaseError } from '../../../core/bases/expression';
import { knownValues, noteProperties, propertyKind } from '../../../core/bases/properties';
import type { Base } from '../../../core/bases/run';
import { isProblem } from '../../../core/bases/values';
import { collectTags } from '../../../core/tags';
import { t } from '../../i18n';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import type { BaseEdit, ViewProps } from './BaseView';
import { operatorWord } from './labels';
import { PropertySelect, TypedField } from './pickers';
import { problemText, useBasePlace } from './place';

interface Line {
  key: number;
  // the statement, empty while a condition still waits for what it compares with
  text: string;
  // null for one that is written as a formula
  condition: Condition | null;
}
interface Nest {
  key: number;
  join: Join;
  items: Item[];
}
type Item = Line | Nest;
const isNest = (item: Item): item is Nest => 'items' in item;

const JOINS: readonly Join[] = ['and', 'or', 'not'];
const DEEPEST = 3;

let made = 0;
const newKey = () => ++made;

const toLine = (text: string, dashed: ReadonlySet<string>): Line => ({
  key: newKey(),
  text,
  condition: readCondition(text, dashed),
});
const toNest = ({ join, items }: FilterGroup, dashed: ReadonlySet<string>): Nest => ({
  key: newKey(),
  join,
  items: items.map((item) => (typeof item === 'string' ? toLine(item, dashed) : toNest(item, dashed))),
});
const toFilters = ({ join, items }: Nest): FilterGroup => ({
  join,
  items: items.map((item) => (isNest(item) ? toFilters(item) : item.text)),
});

const copyOf = (item: Item): Item =>
  isNest(item) ? { ...item, key: newKey(), items: item.items.map(copyOf) } : { ...item, key: newKey() };

// changes one part wherever it is. a group left with nothing in it goes too
function change(nest: Nest, key: number, to: (item: Item) => Item[]): Nest {
  if (nest.key === key) return to(nest)[0] as Nest;
  const items = nest.items
    .flatMap((item) => (item.key === key ? to(item) : isNest(item) ? [change(item, key, to)] : [item]))
    .filter((item) => !isNest(item) || item.items.length > 0);
  return { ...nest, items };
}

// a condition on a property as it starts out
function fresh(base: Base, property: PropertyId): Line {
  const kind = propertyKind(base, property);
  const operator = OPERATORS[kind][0]!;
  const condition: Condition = {
    property,
    operator,
    values: [],
    form: kind === 'number' || kind === 'date' ? kind : 'text',
  };
  return { key: newKey(), condition, text: writeCondition(condition) ?? '' };
}

const MOMENTS = {
  'today()': 'today',
  'today() - "1 day"': 'yesterday',
  'today() + "1 day"': 'tomorrow',
  'today() - "1 week"': 'weekAgo',
  'today() + "1 week"': 'weekAhead',
  'today() - "1 month"': 'monthAgo',
  'today() + "1 month"': 'monthAhead',
  'today() - "1 year"': 'yearAgo',
} as const;

// a day, picked from a calendar or counted from today
function DayFields({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const isDay = !value || /^\d{4}-/.test(value);
  return (
    <>
      <select
        className="text-input small"
        aria-label={t('database.value')}
        value={isDay ? '' : value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t('bases.days.pick')}</option>
        {Object.entries(MOMENTS).map(([moment, word]) => (
          <option key={moment} value={moment}>
            {t(`bases.days.${word}`)}
          </option>
        ))}
        {!isDay && !Object.hasOwn(MOMENTS, value) && <option value={value}>{value}</option>}
      </select>
      {isDay && (
        <input
          className="text-input small"
          type="date"
          aria-label={t('database.date')}
          value={value.slice(0, 10)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </>
  );
}

function ValueFields({
  base,
  kind,
  condition,
  onChange,
}: {
  base: Base;
  kind: PropertyKind;
  condition: Condition;
  onChange: (values: string[]) => void;
}) {
  const { vault } = useBasePlace();
  const { property, operator, values, form } = condition;
  if (form === 'date') return <DayFields value={values[0] ?? ''} onChange={(value) => onChange([value])} />;
  const known = (): string[] => {
    if (property !== FILE) return knownValues(base, property);
    if (operator === 'hasTag' || operator === 'notHasTag')
      return collectTags(vault.state).map(({ tag }) => tag);
    if (operator === 'inFolder' || operator === 'notInFolder') return knownValues(base, 'file.folder');
    if (operator === 'hasProperty' || operator === 'notHasProperty')
      return noteProperties(vault).map((id) => id.replace(/^note\./, ''));
    return knownValues(base, 'file.basename');
  };
  const several = takesSeveral(operator);
  return (
    <TypedField
      label={t('database.value')}
      type={kind === 'number' && form === 'number' ? 'number' : 'text'}
      value={values.join(', ')}
      placeholder={several ? t('bases.several') : undefined}
      known={kind === 'number' ? undefined : known}
      onCommit={(text) =>
        onChange(several ? text.split(/,(?![^[]*\]\])/).map((item) => item.trim()) : [text])
      }
    />
  );
}

function ConditionFields({
  base,
  condition,
  onChange,
}: {
  base: Base;
  condition: Condition;
  onChange: (line: Pick<Line, 'condition' | 'text'>) => void;
}) {
  const { property, operator, form } = condition;
  const kind = propertyKind(base, property);
  const operators = OPERATORS[kind].includes(operator) ? OPERATORS[kind] : [operator, ...OPERATORS[kind]];
  const set = (patch: Partial<Condition>) => {
    const next = { ...condition, ...patch };
    onChange({ condition: next, text: writeCondition(next) ?? '' });
  };
  return (
    <div className={`db-rule${form === 'date' && needsValue(operator) ? ' is-long' : ''}`}>
      <PropertySelect
        base={base}
        file
        label={t('database.property')}
        value={property}
        onChange={(id) => id && onChange(fresh(base, id))}
      />
      <select
        className="text-input small"
        aria-label={t('database.condition')}
        value={operator}
        onChange={(event) =>
          set({
            operator: event.target.value as Operator,
            // a number is compared as one even if the last condition took words
            form: kind === 'number' || kind === 'date' ? kind : 'text',
          })
        }
      >
        {operators.map((item) => (
          <option key={item} value={item}>
            {operatorWord(item, kind)}
          </option>
        ))}
      </select>
      {needsValue(operator) && (
        <ValueFields base={base} kind={kind} condition={condition} onChange={(values) => set({ values })} />
      )}
    </div>
  );
}

// what is wrong with a formula, tried on the first of the files
export function mistakeIn(base: Base, text: string): string | null {
  if (!text.trim()) return null;
  try {
    const value = base.tryFormula(text);
    return isProblem(value) ? problemText(value.problem) : null;
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return problemText(error);
  }
}

function FormulaLine({
  base,
  text,
  onChange,
}: {
  base: Base;
  text: string;
  onChange: (text: string) => void;
}) {
  // one with a mistake in it stays here until it is right, the filter goes on as it was
  const [wrong, setWrong] = useState<string | null>(null);
  const mistake = mistakeIn(base, wrong ?? text);
  return (
    <div className="base-formula">
      <TypedField
        className="text-input small base-formula-text"
        label={t('database.typeFormula')}
        placeholder={'file.hasTag("book")'}
        value={wrong ?? text}
        onCommit={(next) => {
          if (mistakeIn(base, next)) return setWrong(next);
          setWrong(null);
          onChange(next);
        }}
      />
      {mistake && (
        <span className="formula-error" role="alert">
          {mistake}
        </span>
      )}
    </div>
  );
}

function Conditions({
  base,
  nest,
  depth = 0,
  onChange,
}: {
  base: Base;
  nest: Nest;
  depth?: number;
  onChange: (key: number, to: (item: Item) => Item[]) => void;
}) {
  const { vault } = useBasePlace();
  const [menu, setMenu] = useState<{ item: Item; anchor: HTMLElement } | null>(null);
  const add = (item: Item) => onChange(nest.key, () => [{ ...nest, items: [...nest.items, item] }]);
  const group = (items: Item[]): Nest => ({ key: newKey(), join: nest.join === 'or' ? 'and' : 'or', items });
  const entries = (item: Item): MenuEntry[] => [
    ...(isNest(item)
      ? [
          {
            label: t('database.ungroupFilters'),
            icon: FolderOutput,
            onSelect: () => onChange(item.key, () => item.items),
          },
        ]
      : [
          item.condition
            ? {
                label: t('bases.asFormula'),
                icon: SquareFunction,
                onSelect: () => {
                  const text = item.text || propertyText(item.condition!.property);
                  onChange(item.key, () => [{ ...item, condition: null, text }]);
                },
              }
            : {
                label: t('bases.asCondition'),
                icon: ListFilter,
                disabled: !readCondition(item.text, vault.dashed),
                onSelect: () => onChange(item.key, () => [toLine(item.text, vault.dashed)]),
              },
          ...(depth < DEEPEST
            ? [
                {
                  label: t('database.makeFilterGroup'),
                  icon: Group,
                  onSelect: () => onChange(item.key, () => [group([item])]),
                },
              ]
            : []),
        ]),
    {
      label: t('pageMenu.duplicate'),
      icon: Copy,
      onSelect: () => onChange(item.key, () => [item, copyOf(item)]),
    },
    { separator: true },
    {
      label: t(isNest(item) ? 'database.removeFilterGroup' : 'database.removeFilter'),
      icon: Trash2,
      danger: true,
      onSelect: () => onChange(item.key, () => []),
    },
  ];
  return (
    <div className="filter-tree">
      {(depth > 0 || nest.items.length > 1 || nest.join !== 'and') && (
        <select
          className="text-input small base-join"
          aria-label={t('database.filterJoin')}
          value={nest.join}
          onChange={(event) => {
            const join = event.target.value as Join;
            onChange(nest.key, () => [{ ...nest, join }]);
          }}
        >
          {JOINS.map((join) => (
            <option key={join} value={join}>
              {t(`bases.joins.${join}`)}
            </option>
          ))}
        </select>
      )}
      {nest.items.map((item) => (
        <div key={item.key} className="filter-line">
          {isNest(item) ? (
            <div className="filter-group" role="group" aria-label={t('database.filterGroup')}>
              <Conditions base={base} nest={item} depth={depth + 1} onChange={onChange} />
            </div>
          ) : item.condition ? (
            <ConditionFields
              base={base}
              condition={item.condition}
              onChange={(line) => onChange(item.key, (now) => [{ ...(now as Line), ...line }])}
            />
          ) : (
            <FormulaLine
              base={base}
              text={item.text}
              onChange={(text) => onChange(item.key, (now) => [{ ...(now as Line), text }])}
            />
          )}
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.filterMore')}
            aria-haspopup="menu"
            onClick={(event) => setMenu({ item, anchor: event.currentTarget })}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      ))}
      <div className="filter-adds">
        <button type="button" className="link-button" onClick={() => add(fresh(base, FILE))}>
          <Plus size={13} /> {t('database.addAFilter')}
        </button>
        {depth < DEEPEST && (
          <button type="button" className="link-button" onClick={() => add(group([fresh(base, FILE)]))}>
            <Plus size={13} /> {t('database.addAFilterGroup')}
          </button>
        )}
      </div>
      {menu && (
        <Menu
          anchor={menu.anchor}
          label={t('database.filterMore')}
          entries={entries(menu.item)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

const textOf = (filters: FilterGroup | null) => JSON.stringify(filters && (writtenFilters(filters) ?? null));

// a condition that is not finished is only here, not in the file, so what is shown is kept beside what was written
function Filters({
  base,
  title,
  raw,
  start,
  onChange,
}: {
  base: Base;
  title: string;
  raw: unknown;
  // a property to begin a condition with
  start?: PropertyId;
  onChange: (filters: Written | undefined) => void;
}) {
  const { vault } = useBasePlace();
  const filters = readFilters(raw);
  const now = textOf(filters);
  const [draft, setDraft] = useState(() => {
    const nest = filters && toNest(filters, vault.dashed);
    if (nest && start) nest.items.push(fresh(base, start));
    return { nest, from: now, to: now };
  });
  // what was written has arrived, from here on it is what an undo would go back to
  if (now === draft.to && draft.from !== draft.to) setDraft({ ...draft, from: draft.to });
  // it was changed from somewhere else
  if (now !== draft.from && now !== draft.to)
    setDraft({ nest: filters && toNest(filters, vault.dashed), from: now, to: now });
  const { nest } = draft;
  return (
    <section className="base-filters" aria-label={title}>
      <p className="db-panel-heading">{title}</p>
      {nest ? (
        <Conditions
          base={base}
          nest={nest}
          onChange={(key, to) => {
            const next = change(nest, key, to);
            const written = toFilters(next);
            setDraft({ nest: next, from: now, to: textOf(written) });
            if (textOf(written) !== now) onChange(writtenFilters(written));
          }}
        />
      ) : (
        <p className="muted small">{t('bases.problems.filter')}</p>
      )}
    </section>
  );
}

export function FilterPanel({
  base,
  view,
  edit,
  start,
}: Pick<ViewProps, 'base' | 'view'> & { edit: BaseEdit; start?: PropertyId }) {
  return (
    <>
      <Filters
        base={base}
        title={t('bases.thisView')}
        raw={view.definition.filters}
        start={start}
        onChange={(filters) => edit((text) => text.set('filters', filters))}
      />
      <Filters
        base={base}
        title={t('database.allViews')}
        raw={base.definition.filters}
        onChange={(filters) => edit((_, text) => text.setFilters(filters))}
      />
    </>
  );
}
