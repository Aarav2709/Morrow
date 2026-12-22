import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ADDED_PAGE, BUTTON_KINDS, BUTTON_PAGE, MAX_LABEL, MAX_STEPS } from '../../../core/buttons';
import type { ButtonDef, ButtonStepKind } from '../../../core/buttons';
import { COLORS, displayTitle } from '../../../core/model';
import type { ColorName, DatabaseDef, PageId } from '../../../core/model';
import { isEffectivelyTrashed } from '../../../core/tree';
import { t } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { newId } from '../../platform/files';
import { useWorkspace } from '../../workspace';
import { SearchPicker } from '../SearchPicker';
import { ActionEditor, databaseIn } from './AutomationsPanel';
import { fromButtonDraft, stepDraft, toButtonDraft } from './buttonDraft';
import type { ButtonDraft, StepDraft } from './buttonDraft';

export const STEP_LABELS: Record<ButtonStepKind, TranslationKey> = {
  insert: 'buttons.kindInsert',
  set: 'buttons.kindSet',
  add: 'buttons.kindAdd',
  edit: 'buttons.kindEdit',
  open: 'buttons.kindOpen',
  url: 'buttons.kindUrl',
  confirm: 'buttons.kindConfirm',
  notify: 'buttons.kindNotify',
  webhook: 'buttons.kindWebhook',
  variable: 'buttons.kindVariable',
};

const NO_DATABASE: DatabaseDef = { properties: [], views: [] };

// a button's look and its steps in the order a click runs them, for a button block on a page or a button
// property of a database. dbId and database are those of the database the page is a row of, empty and null
// for a page that is no row, which has no properties of its own to set
export function ButtonEditor({
  button,
  dbId,
  database,
  block,
  labelPlaceholder,
  onSave,
  onCancel,
}: {
  button: ButtonDef | undefined;
  dbId: PageId;
  database: DatabaseDef | null;
  // a block on a page can put blocks next to itself, a property can not
  block: boolean;
  labelPlaceholder: string;
  onSave: (button: ButtonDef) => void;
  onCancel?: () => void;
}) {
  const state = useWorkspace();
  const own = database ?? NO_DATABASE;
  const [draft, setDraft] = useState<ButtonDraft>(() => toButtonDraft(button, own, databaseIn(state), newId));
  const made = fromButtonDraft(draft, own, databaseIn(state));
  const kinds = BUTTON_KINDS.filter((kind) => (kind !== 'insert' || block) && (kind !== 'set' || database));
  const setStep = (key: string, change: (step: StepDraft) => StepDraft) =>
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((item) => (item.key === key ? change(item) : item)),
    }));
  const moveStep = (index: number, by: -1 | 1) =>
    setDraft((current) => {
      const steps = [...current.steps];
      const [moved] = steps.splice(index, 1);
      steps.splice(index + by, 0, moved!);
      return { ...current, steps };
    });
  const removeStep = (key: string) =>
    setDraft((current) => ({ ...current, steps: current.steps.filter((item) => item.key !== key) }));
  return (
    <div className="db-automations db-automation-editor button-editor">
      <div className="db-automation-row">
        <input
          className="text-input small button-editor-icon"
          aria-label={t('buttons.icon')}
          title={t('buttons.icon')}
          placeholder="🙂"
          maxLength={16}
          value={draft.icon}
          onChange={(event) => setDraft({ ...draft, icon: event.target.value })}
        />
        <input
          className="text-input small button-editor-label"
          aria-label={t('buttons.label')}
          placeholder={labelPlaceholder}
          maxLength={MAX_LABEL}
          value={draft.label}
          onChange={(event) => setDraft({ ...draft, label: event.target.value })}
        />
        <select
          className="text-input small"
          aria-label={t('buttons.color')}
          value={draft.color}
          onChange={(event) => setDraft({ ...draft, color: event.target.value as ColorName | '' })}
        >
          <option value="">{t('buttons.colorDefault')}</option>
          {COLORS.map((color) => (
            <option key={color} value={color}>
              {t(`colors.${color}`)}
            </option>
          ))}
        </select>
      </div>
      {draft.steps.length === 0 && <p className="muted small">{t('buttons.noSteps')}</p>}
      <ol className="db-automation-actions">
        {draft.steps.map((step, index) => {
          const kindSelect = (
            <select
              className="text-input small"
              aria-label={t('buttons.step')}
              value={step.kind}
              onChange={(event) => {
                const kind = event.target.value as ButtonStepKind;
                setStep(step.key, (current) => ({
                  ...stepDraft(() => current.key, kind, current.action.database || dbId),
                }));
              }}
            >
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {t(STEP_LABELS[kind])}
                </option>
              ))}
            </select>
          );
          const onMove =
            draft.steps.length > 1
              ? {
                  up: index > 0 ? () => moveStep(index, -1) : null,
                  down: index < draft.steps.length - 1 ? () => moveStep(index, 1) : null,
                }
              : null;
          if (step.kind === 'set' || step.kind === 'add' || step.kind === 'edit')
            return (
              <ActionEditor
                key={step.key}
                dbId={dbId}
                database={own}
                action={{ ...step.action, kind: step.kind }}
                state={state}
                kindSelect={kindSelect}
                onChange={(change) =>
                  setStep(step.key, (current) => ({
                    ...current,
                    action: change({ ...current.action, kind: step.kind as StepDraft['action']['kind'] }),
                  }))
                }
                onMove={onMove}
                onRemove={() => removeStep(step.key)}
              />
            );
          return (
            <li key={step.key} className="db-automation-action">
              <div className="db-automation-row">
                {kindSelect}
                <StepTools onMove={onMove} onRemove={() => removeStep(step.key)} />
              </div>
              <StepFields step={step} onChange={(change) => setStep(step.key, change)} />
            </li>
          );
        })}
      </ol>
      {draft.steps.length < MAX_STEPS && (
        <select
          className="text-input small db-automation-add"
          aria-label={t('buttons.addStep')}
          value=""
          onChange={(event) => {
            const kind = event.target.value as ButtonStepKind;
            if (!kind) return;
            setDraft({ ...draft, steps: [...draft.steps, stepDraft(newId, kind, dbId)] });
          }}
        >
          <option value="">{t('buttons.addStep')}</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {t(STEP_LABELS[kind])}
            </option>
          ))}
        </select>
      )}
      <p className="muted small">{t('buttons.hint')}</p>
      <div className="db-automation-row">
        <button
          type="button"
          className="button small primary"
          disabled={!made}
          onClick={() => made && onSave(made)}
        >
          {t('common.save')}
        </button>
        {onCancel && (
          <button type="button" className="button small" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
    </div>
  );
}

function StepTools({
  onMove,
  onRemove,
}: {
  onMove: { up: (() => void) | null; down: (() => void) | null } | null;
  onRemove: () => void;
}) {
  return (
    <span className="db-automation-tools">
      {onMove && (
        <>
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.autoMoveUp')}
            title={t('database.autoMoveUp')}
            disabled={!onMove.up}
            onClick={() => onMove.up?.()}
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny"
            aria-label={t('database.autoMoveDown')}
            title={t('database.autoMoveDown')}
            disabled={!onMove.down}
            onClick={() => onMove.down?.()}
          >
            <ArrowDown size={13} />
          </button>
        </>
      )}
      <button
        type="button"
        className="icon-button tiny"
        aria-label={t('buttons.removeStep')}
        title={t('buttons.removeStep')}
        onClick={onRemove}
      >
        <Trash2 size={13} />
      </button>
    </span>
  );
}

// the fields of a step that is not a change to pages: what it says, where it goes, what it works out
function StepFields({
  step,
  onChange,
}: {
  step: StepDraft;
  onChange: (change: (step: StepDraft) => StepDraft) => void;
}) {
  const set = (patch: Partial<StepDraft>) => onChange((current) => ({ ...current, ...patch }));
  switch (step.kind) {
    case 'insert':
      return (
        <>
          <textarea
            className="text-input small button-editor-text"
            aria-label={t('buttons.blocks')}
            placeholder={t('buttons.blocksPlaceholder')}
            rows={4}
            value={step.text}
            onChange={(event) => set({ text: event.target.value })}
          />
          <select
            className="text-input small"
            aria-label={t('buttons.where')}
            value={step.above ? 'above' : 'below'}
            onChange={(event) => set({ above: event.target.value === 'above' })}
          >
            <option value="below">{t('buttons.below')}</option>
            <option value="above">{t('buttons.above')}</option>
          </select>
        </>
      );
    case 'open':
      return <PageChoice value={step.page} onChange={(page) => set({ page })} />;
    case 'url':
      return (
        <input
          className="text-input small button-editor-wide"
          aria-label={t('buttons.url')}
          placeholder="https://"
          value={step.url}
          onChange={(event) => set({ url: event.target.value })}
        />
      );
    case 'confirm':
    case 'notify':
      return (
        <input
          className="text-input small button-editor-wide"
          aria-label={t('buttons.message')}
          placeholder={step.kind === 'confirm' ? t('buttons.confirmDefault') : t('buttons.message')}
          value={step.text}
          onChange={(event) => set({ text: event.target.value })}
        />
      );
    case 'webhook':
      return (
        <>
          <input
            className="text-input small button-editor-wide"
            aria-label={t('buttons.url')}
            placeholder="https://"
            value={step.url}
            onChange={(event) => set({ url: event.target.value })}
          />
          <textarea
            className="text-input small button-editor-text"
            aria-label={t('buttons.body')}
            placeholder={t('buttons.bodyPlaceholder')}
            rows={3}
            value={step.text}
            onChange={(event) => set({ text: event.target.value })}
          />
          <p className="muted small">{t('buttons.webhookHint')}</p>
        </>
      );
    case 'variable':
      return (
        <div className="db-automation-row">
          <input
            className="text-input small"
            aria-label={t('buttons.variableName')}
            placeholder={t('buttons.variableName')}
            maxLength={64}
            value={step.name}
            onChange={(event) => set({ name: event.target.value })}
          />
          <span>=</span>
          <input
            className="text-input small db-automation-formula"
            aria-label={t('database.autoFormula')}
            placeholder='prop("Hours") * 10'
            value={step.text}
            onChange={(event) => set({ text: event.target.value })}
          />
        </div>
      );
    default:
      return null;
  }
}

// the page an open step opens: the page a step before it added, the page the button is on, or any page
function PageChoice({ value, onChange }: { value: string; onChange: (page: string) => void }) {
  const state = useWorkspace();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const options = useMemo(
    () => [
      { value: ADDED_PAGE, label: t('buttons.pageAdded') },
      { value: BUTTON_PAGE, label: t('buttons.pageThis') },
      ...Object.values(state.pages)
        .filter((page) => !isEffectivelyTrashed(state.pages, page.id))
        .map((page) => ({ value: page.id, label: displayTitle(page) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    [state.pages],
  );
  const current = options.find((option) => option.value === value);
  return (
    <>
      <button
        type="button"
        className="text-input small button-editor-page"
        aria-haspopup="listbox"
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {current?.label ?? t('database.choose')}
      </button>
      {anchor && (
        <SearchPicker
          anchor={anchor}
          label={t('buttons.kindOpen')}
          placeholder={t('buttons.findPage')}
          value={value}
          options={options}
          onPick={(page) => {
            onChange(page);
            setAnchor(null);
          }}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}
