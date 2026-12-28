// which properties a view of a base shows, what they are called, and the formulas of the base
import { GripVertical, Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { readPropertyId } from '../../../core/bases/definition';
import type { PropertyId } from '../../../core/bases/definition';
import { BaseError } from '../../../core/bases/expression';
import { isProblem } from '../../../core/bases/values';
import type { Value } from '../../../core/bases/values';
import { moveKey } from '../../../core/database';
import { t } from '../../i18n';
import { tr } from '../../i18n/rich';
import { DraftInput } from '../database/PropertyValue';
import type { PanelProps } from './BasePanels';
import { BaseValue } from './BaseValue';
import { labelOf } from './labels';
import { isSameProperty, PropertySelect } from './pickers';
import { problemText } from './place';

export const shownIds = ({ columns }: PanelProps['view']): PropertyId[] => columns.map(({ id }) => id);

export function PropertiesPanel({
  base,
  view,
  edit,
  onFormula,
}: PanelProps & {
  // opens a formula to write, null for a new one
  onFormula: (name: string | null) => void;
}) {
  const [dragging, setDragging] = useState<PropertyId | null>(null);
  const [over, setOver] = useState<PropertyId | null>(null);
  const shown = shownIds(view);
  const save = (ids: PropertyId[]) => edit((text) => text.setOrder(ids));
  const step = (id: PropertyId, by: -1 | 1) => {
    const target = shown[shown.indexOf(id) + by];
    if (target) save(moveKey(shown, id, target));
  };
  const done = () => {
    setDragging(null);
    setOver(null);
  };
  return (
    <>
      <ul className="db-prop-list db-option-list">
        {view.columns.map(({ id, label }) => {
          const { source, name } = readPropertyId(id);
          return (
            <li
              key={id}
              className={`${dragging === id ? 'is-dragging' : ''}${over === id && dragging !== id ? ' is-over' : ''}`}
              onDragOver={(event) => {
                if (!dragging) return;
                event.preventDefault();
                setOver(id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging && dragging !== id) save(moveKey(shown, dragging, id));
                done();
              }}
            >
              <button
                type="button"
                className="icon-button tiny drag-grip"
                draggable
                aria-label={t('database.moveOptionAria', { name: label })}
                title={t('database.moveOptionHint')}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', label);
                  setDragging(id);
                }}
                onDragEnd={done}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  step(id, event.key === 'ArrowUp' ? -1 : 1);
                }}
              >
                <GripVertical size={13} />
              </button>
              <span className="db-prop-name">{label}</span>
              {source !== 'note' && (
                <span className="muted small">
                  {t(source === 'file' ? 'bases.fields.file' : 'database.typeFormula')}
                </span>
              )}
              {source === 'formula' && (
                <button
                  type="button"
                  className="icon-button tiny"
                  aria-label={`${t('bases.editFormula')}: ${label}`}
                  title={t('bases.editFormula')}
                  onClick={() => onFormula(name)}
                >
                  <Pencil size={12} />
                </button>
              )}
              <button
                type="button"
                className="icon-button tiny"
                aria-label={t('database.hideProp', { name: label })}
                title={t('database.hideProp', { name: label })}
                onClick={() => save(shown.filter((item) => item !== id))}
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
      {/* picking one shows it, the field is there for the next one */}
      <PropertySelect
        base={base}
        label={t('bases.showProperty')}
        none={t('bases.showProperty')}
        without={shown}
        value={null}
        onChange={(id) => id && !shown.some((item) => isSameProperty(item, id)) && save([...shown, id])}
      />
      <button type="button" className="link-button" onClick={() => onFormula(null)}>
        <Plus size={13} /> {t('bases.addFormula')}
      </button>
    </>
  );
}

// what a property is called above its column and on its cards. nothing gives it back its own name
export function NameField({ base, edit, id, onDone }: PanelProps & { id: PropertyId; onDone: () => void }) {
  const own = labelOf(id, { names: {} });
  return (
    // what is typed takes the place of the name it had
    <label className="field" onFocus={(event) => (event.target as Element as HTMLInputElement).select()}>
      <span>{t('database.name')}</span>
      <DraftInput
        type="text"
        className="text-input small"
        label={t('database.name')}
        value={labelOf(id, base.definition)}
        placeholder={own}
        editable
        autoFocus
        onCommit={(text) => edit((_, whole) => whole.setLabel(id, text.trim() === own ? '' : text))}
        onDone={onDone}
      />
    </label>
  );
}

const EXAMPLES = [
  'price * count',
  'if(status == "done", "✓", "")',
  '(due - today()).days',
  'file.mtime.relative()',
  'tags.length',
];

type Tried = { value: Value } | { mistake: string } | null;

function tryOut({ base, view }: Pick<PanelProps, 'base' | 'view'>, text: string): Tried {
  if (!text.trim()) return null;
  try {
    const value = base.tryFormula(text, view.rows[0]);
    return isProblem(value) ? { mistake: problemText(value.problem) } : { value };
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    return { mistake: problemText(error) };
  }
}

// a formula of the base with what it gives for the first row as it is written
export function FormulaEditor({
  base,
  view,
  edit,
  name,
  onDone,
}: PanelProps & { name: string | null; onDone: () => void }) {
  const { formulas } = base.definition;
  const [title, setTitle] = useState(name ?? '');
  const [text, setText] = useState(() => (name === null ? '' : (formulas[name] ?? '')));
  const tried = tryOut({ base, view }, text);
  const wanted = title.trim();
  const taken =
    name === null && Object.keys(formulas).some((other) => other.toLowerCase() === wanted.toLowerCase());
  const ready = !!text.trim() && !!wanted && !taken;
  const save = () => {
    if (!ready) return;
    edit((one, whole) => {
      whole.setFormula(wanted, text.trim());
      if (name === null) one.setOrder([...shownIds(view), `formula.${wanted}`]);
    });
    onDone();
  };
  return (
    <form
      className="base-formula-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {name === null && (
        <label className="field">
          <span>{t('database.name')}</span>
          <input
            type="text"
            className="text-input small"
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          {taken && <span className="formula-error">{t('bases.formulaTaken', { name: wanted })}</span>}
        </label>
      )}
      <label className="field formula-field">
        <span>{t('database.typeFormula')}</span>
        <textarea
          className="text-input small formula-input"
          autoFocus={name !== null}
          spellCheck={false}
          rows={3}
          placeholder={EXAMPLES[0]}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            save();
          }}
        />
      </label>
      {tried && 'mistake' in tried ? (
        <span className="formula-error" role="alert">
          {tried.mistake}
        </span>
      ) : tried && view.rows.length > 0 ? (
        <span className="muted small base-result">
          {tr('database.firstRow', {
            value:
              tried.value === null || tried.value === '' ? (
                <strong>{t('database.emptyValue')}</strong>
              ) : (
                <BaseValue value={tried.value} name={wanted} />
              ),
          })}
        </span>
      ) : null}
      <details className="formula-help">
        <summary>{t('database.howFormulasWork')}</summary>
        <p className="muted small">{t('bases.formulaHelp')}</p>
        <ul className="formula-examples">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button type="button" className="link-button" onClick={() => setText(example)}>
                <code>{example}</code>
              </button>
            </li>
          ))}
        </ul>
      </details>
      <div className="popover-actions">
        <button type="submit" className="button small primary" disabled={!ready}>
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}
