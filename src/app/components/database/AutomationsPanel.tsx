import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { MAX_ACTIONS, THIS_PAGE, TODAY } from '../../../core/automations';
import type { Automation, AutomationAction, AutomationValue } from '../../../core/automations';
import { TITLE_PROP } from '../../../core/database';
import { displayTitle, hasOptions } from '../../../core/model';
import type { DatabaseDef, FilterRule, PageId, PropDef, WorkspaceState } from '../../../core/model';
import { placeText } from '../../../core/place';
import { statusGroupFromValue } from '../../../core/status';
import { t } from '../../i18n';
import { statusGroupLabel } from '../../i18n/labels';
import { newId } from '../../platform/files';
import { useWorkspace } from '../../workspace';
import {
  actionDraft,
  choicesFor,
  EMPTY,
  FORMULA,
  fromDraft,
  newDraft,
  SETTABLE,
  toDraft,
  TYPED,
  valueDraft,
  WATCHABLE,
} from './automationDraft';
import type { ActionDraft, AutomationDraft, ValueDraft } from './automationDraft';
import { updateDatabase } from './data';
import { FilterRuleEditor } from './FilterRuleEditor';

export const databaseIn = (state: WorkspaceState) => (id: PageId) => {
  const page = state.pages[id];
  return page?.kind === 'database' && page.trashedAt === null ? (page.database ?? null) : null;
};

// a value that can be picked, in words
function choiceLabel(prop: PropDef | undefined, choice: string): string {
  switch (choice) {
    case TODAY:
      return t('database.autoToday');
    case THIS_PAGE:
      return t('database.autoThisPage');
    case EMPTY:
      return t('database.autoEmpty');
    case FORMULA:
      return t('database.autoFormula');
    case TYPED:
      return t('database.autoOnDate');
    case 'true':
      return t('database.autoTicked');
    case 'false':
      return t('database.autoUnticked');
    default: {
      // a status can be watched for, or set to, a whole stage as well as one option of it
      const stage = prop?.type === 'status' ? statusGroupFromValue(choice) : null;
      if (stage) return t('database.statusAnyIn', { stage: statusGroupLabel(stage) });
      return prop?.options.find((option) => option.id === choice)?.name ?? choice;
    }
  }
}

function describeValue(prop: PropDef | undefined, entry: AutomationValue): string {
  if (entry.formula) return `= ${entry.formula}`;
  const { value } = entry;
  if (value === null) return t('database.autoEmpty');
  if (prop?.type === 'checkbox') return choiceLabel(prop, String(value === true));
  if (prop?.type === 'date' && value === TODAY) return t('database.autoToday');
  if (prop?.type === 'relation' && value === THIS_PAGE) return t('database.autoThisPage');
  if (Array.isArray(value)) return value.map((item) => choiceLabel(prop, item)).join(', ');
  if (prop?.type === 'place') return placeText(value);
  return prop && hasOptions(prop.type) ? choiceLabel(prop, String(value)) : String(value);
}

const titleName = (database: DatabaseDef | null | undefined) => database?.titleName || t('database.name');

const propName = (database: DatabaseDef | null | undefined, id: string) =>
  id === TITLE_PROP
    ? titleName(database)
    : (database?.properties.find((prop) => prop.id === id)?.name ?? '?');

// an automation as a sentence: what sets it off, then each of its actions in turn
function summary(automation: Automation, dbId: PageId, database: DatabaseDef, state: WorkspaceState): string {
  const { trigger } = automation;
  const prop = (id: string) => database.properties.find((item) => item.id === id);
  const when =
    trigger.kind === 'added'
      ? t('database.autoSummaryAdded')
      : trigger.kind === 'edited'
        ? t('database.autoSummaryEdited', { prop: prop(trigger.prop)?.name ?? '?' })
        : t('database.autoSummaryValue', {
            prop: prop(trigger.prop)?.name ?? '?',
            value: describeValue(prop(trigger.prop), { value: trigger.value }),
          });
  const actions = automation.actions.map((action: AutomationAction) => {
    const target = action.kind === 'set' ? database : databaseIn(state)(action.database);
    const values = Object.entries(action.values)
      .map(([id, entry]) =>
        t('database.autoSummaryTo', {
          prop: propName(target, id),
          value: describeValue(
            target?.properties.find((item) => item.id === id),
            entry,
          ),
        }),
      )
      .join(', ');
    if (action.kind === 'set') return t('database.autoSummarySet', { values });
    const page = state.pages[action.database];
    const name = page ? displayTitle(page) : '?';
    const title = action.database === dbId ? t('database.relationThisDatabase', { title: name }) : name;
    if (action.kind === 'add')
      return values
        ? t('database.autoSummaryAddWith', { database: title, values })
        : t('database.autoSummaryAdd', { database: title });
    return action.via
      ? t('database.autoSummaryEditVia', { database: title, relation: prop(action.via)?.name ?? '?', values })
      : t('database.autoSummaryEdit', { database: title, values });
  });
  return t('database.autoSummary', { trigger: when, actions: actions.join(t('database.autoThen')) });
}

// the database's automations as sentences, each opened to change it, and a new one made the same way
export function AutomationsPanel({ dbId, database }: { dbId: PageId; database: DatabaseDef }) {
  const state = useWorkspace();
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const automations = database.automations ?? [];
  const save = (next: Automation[]) => updateDatabase(dbId, (current) => ({ ...current, automations: next }));
  if (draft)
    return (
      <AutomationEditor
        dbId={dbId}
        database={database}
        draft={draft}
        onChange={setDraft}
        onCancel={() => setDraft(null)}
        onSave={(automation) => {
          const known = automations.some((item) => item.id === automation.id);
          const saved = save(
            known
              ? automations.map((item) => (item.id === automation.id ? automation : item))
              : [...automations, automation],
          );
          if (saved) setDraft(null);
        }}
      />
    );
  return (
    <div className="db-automations">
      {automations.length === 0 ? (
        <p className="muted small">{t('database.autoNone')}</p>
      ) : (
        <ul className="db-automation-list">
          {automations.map((automation) => (
            <li key={automation.id}>
              <span>{summary(automation, dbId, database, state)}</span>
              <span className="db-automation-tools">
                <button
                  type="button"
                  className="icon-button tiny"
                  aria-label={t('database.edit')}
                  title={t('database.edit')}
                  onClick={() => setDraft(toDraft(automation, database, databaseIn(state), newId))}
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  className="icon-button tiny"
                  aria-label={t('common.remove')}
                  title={t('common.remove')}
                  onClick={() => save(automations.filter((item) => item.id !== automation.id))}
                >
                  <Trash2 size={13} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="link-button" onClick={() => setDraft(newDraft(newId))}>
        <Plus size={13} /> {t('database.autoNew')}
      </button>
    </div>
  );
}

// one automation: what sets it off, and its actions in the order they run
function AutomationEditor({
  dbId,
  database,
  draft,
  onChange,
  onCancel,
  onSave,
}: {
  dbId: PageId;
  database: DatabaseDef;
  draft: AutomationDraft;
  onChange: (draft: AutomationDraft) => void;
  onCancel: () => void;
  onSave: (automation: Automation) => void;
}) {
  const state = useWorkspace();
  const watchable = (trigger: AutomationDraft['trigger']) =>
    database.properties.filter((prop) =>
      trigger === 'value' ? WATCHABLE.has(prop.type) : SETTABLE.has(prop.type),
    );
  const watched = watchable(draft.trigger);
  const watchedProp = watched.find((prop) => prop.id === draft.prop);
  const automation = fromDraft(draft, database, databaseIn(state));
  const setAction = (key: string, change: (action: ActionDraft) => ActionDraft) =>
    onChange({ ...draft, actions: draft.actions.map((item) => (item.key === key ? change(item) : item)) });
  const moveAction = (index: number, by: -1 | 1) => {
    const actions = [...draft.actions];
    const [moved] = actions.splice(index, 1);
    actions.splice(index + by, 0, moved!);
    onChange({ ...draft, actions });
  };
  const pickTrigger = (trigger: AutomationDraft['trigger'], propId: string) => {
    const candidates = watchable(trigger);
    const prop = candidates.find((item) => item.id === propId) ?? candidates[0];
    onChange({
      ...draft,
      trigger,
      prop: trigger === 'added' ? '' : (prop?.id ?? ''),
      value: trigger === 'value' ? (choicesFor(prop, false)[0] ?? '') : '',
    });
  };
  return (
    <div className="db-automations db-automation-editor">
      <div className="db-automation-row">
        <span>{t('database.autoWhen')}</span>
        <select
          className="text-input small"
          aria-label={t('database.autoWhen')}
          value={draft.trigger}
          onChange={(event) => pickTrigger(event.target.value as AutomationDraft['trigger'], draft.prop)}
        >
          <option value="added">{t('database.autoTriggerAdded')}</option>
          <option value="value">{t('database.autoTriggerValue')}</option>
          <option value="edited">{t('database.autoTriggerEdited')}</option>
        </select>
        {draft.trigger !== 'added' && watched.length > 0 && (
          <select
            className="text-input small"
            aria-label={t('database.property')}
            value={draft.prop}
            onChange={(event) => pickTrigger(draft.trigger, event.target.value)}
          >
            {!watchedProp && <option value="">{t('database.choose')}</option>}
            {watched.map((prop) => (
              <option key={prop.id} value={prop.id}>
                {prop.name}
              </option>
            ))}
          </select>
        )}
        {draft.trigger === 'value' && watchedProp && (
          <>
            <span>{t('database.autoBecomes')}</span>
            <select
              className="text-input small"
              aria-label={t('database.value')}
              value={draft.value}
              onChange={(event) => onChange({ ...draft, value: event.target.value })}
            >
              {choicesFor(watchedProp, false).map((choice) => (
                <option key={choice} value={choice}>
                  {choiceLabel(watchedProp, choice)}
                </option>
              ))}
            </select>
          </>
        )}
        {draft.trigger === 'edited' && watchedProp && <span>{t('database.autoIsEdited')}</span>}
      </div>
      {draft.trigger === 'value' && watched.length === 0 && (
        <p className="muted small">{t('database.autoNeedsSelect')}</p>
      )}
      <ol className="db-automation-actions">
        {draft.actions.map((action, index) => (
          <ActionEditor
            key={action.key}
            dbId={dbId}
            database={database}
            action={action}
            state={state}
            onChange={(change) => setAction(action.key, change)}
            onMove={
              draft.actions.length > 1
                ? {
                    up: index > 0 ? () => moveAction(index, -1) : null,
                    down: index < draft.actions.length - 1 ? () => moveAction(index, 1) : null,
                  }
                : null
            }
            onRemove={
              draft.actions.length > 1
                ? () =>
                    onChange({ ...draft, actions: draft.actions.filter((item) => item.key !== action.key) })
                : null
            }
          />
        ))}
      </ol>
      {draft.actions.length < MAX_ACTIONS && (
        <button
          type="button"
          className="link-button"
          onClick={() => onChange({ ...draft, actions: [...draft.actions, actionDraft(newId, 'set', '')] })}
        >
          <Plus size={13} /> {t('database.autoAddAction')}
        </button>
      )}
      <p className="muted small">{t('database.autoFormulaHint')}</p>
      <div className="db-automation-row">
        <button
          type="button"
          className="button small primary"
          disabled={!automation}
          onClick={() => automation && onSave(automation)}
        >
          {t('common.save')}
        </button>
        <button type="button" className="button small" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

// one action: what it does and to which database, which pages an edit changes, and the values it gives them.
// a button puts its own list of what a step can do in place of the automation's
export function ActionEditor({
  dbId,
  database,
  action,
  state,
  onChange,
  onMove,
  onRemove,
  kindSelect,
}: {
  dbId: PageId;
  database: DatabaseDef;
  action: ActionDraft;
  state: WorkspaceState;
  onChange: (change: (action: ActionDraft) => ActionDraft) => void;
  onMove: { up: (() => void) | null; down: (() => void) | null } | null;
  onRemove: (() => void) | null;
  kindSelect?: ReactNode;
}) {
  const databases = Object.values(state.pages)
    .filter((page) => page.kind === 'database' && page.trashedAt === null && page.database)
    .sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)));
  const target = action.kind === 'set' ? database : databaseIn(state)(action.database);
  // the relations of this database to the one edited, whose linked pages an edit can change
  const relations = database.properties.filter(
    (prop) => prop.type === 'relation' && !!action.database && prop.relation === action.database,
  );
  const settable = [
    ...(action.kind === 'add' ? [{ id: TITLE_PROP, name: titleName(target) }] : []),
    ...(target?.properties.filter((prop) => SETTABLE.has(prop.type)) ?? []),
  ].filter((prop) => !action.values.some((item) => item.prop === prop.id));
  const propOf = (id: string) => target?.properties.find((prop) => prop.id === id);
  const setValue = (key: string, change: Partial<ValueDraft>) =>
    onChange((current) => ({
      ...current,
      values: current.values.map((item) => (item.key === key ? { ...item, ...change } : item)),
    }));
  return (
    <li className="db-automation-action">
      <div className="db-automation-row">
        {kindSelect ?? (
          <select
            className="text-input small"
            aria-label={t('database.autoAction')}
            value={action.kind}
            onChange={(event) => {
              const kind = event.target.value as ActionDraft['kind'];
              onChange((current) =>
                actionDraft(() => current.key, kind, kind === 'set' ? '' : current.database || dbId),
              );
            }}
          >
            <option value="set">{t('database.autoActionSet')}</option>
            <option value="add">{t('database.autoActionAdd')}</option>
            <option value="edit">{t('database.autoActionEdit')}</option>
          </select>
        )}
        {action.kind !== 'set' && (
          <select
            className="text-input small"
            aria-label={t('database.autoDatabase')}
            value={action.database}
            onChange={(event) =>
              onChange((current) => actionDraft(() => current.key, current.kind, event.target.value))
            }
          >
            {!target && <option value="">{t('database.choose')}</option>}
            {databases.map((page) => (
              <option key={page.id} value={page.id}>
                {page.id === dbId
                  ? t('database.relationThisDatabase', { title: displayTitle(page) })
                  : displayTitle(page)}
              </option>
            ))}
          </select>
        )}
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
          {onRemove && (
            <button
              type="button"
              className="icon-button tiny"
              aria-label={t('database.autoRemoveAction')}
              title={t('database.autoRemoveAction')}
              onClick={onRemove}
            >
              <Trash2 size={13} />
            </button>
          )}
        </span>
      </div>
      {action.kind === 'edit' && target && (
        <div className="db-automation-row">
          <span>{t('database.autoWhich')}</span>
          <select
            className="text-input small"
            aria-label={t('database.autoWhich')}
            value={action.via}
            onChange={(event) =>
              onChange((current) => ({ ...current, via: event.target.value, filters: [] }))
            }
          >
            <option value="">{t('database.autoEveryPage')}</option>
            {relations.map((prop) => (
              <option key={prop.id} value={prop.id}>
                {t('database.autoLinked', { name: prop.name })}
              </option>
            ))}
          </select>
        </div>
      )}
      {action.kind === 'edit' && target && !action.via && (
        <FiltersEditor
          database={target}
          filters={action.filters}
          onChange={(filters) => onChange((current) => ({ ...current, filters }))}
        />
      )}
      {target &&
        action.values.map((item) => {
          const prop = propOf(item.prop);
          const offered = choicesFor(prop, true, dbId);
          // a value saved before its relation was pointed elsewhere still shows as it is
          const choices =
            offered.includes(item.choice) || item.choice === TYPED ? offered : [item.choice, ...offered];
          const typed = item.choice === TYPED;
          return (
            <div key={item.key} className="db-automation-row">
              <span>{t('database.autoPropTo', { prop: propName(target, item.prop) })}</span>
              {choices.length > 0 && (
                <select
                  className="text-input small"
                  aria-label={t('database.value')}
                  value={item.choice}
                  onChange={(event) => setValue(item.key, { choice: event.target.value, text: '' })}
                >
                  {choices.map((choice) => (
                    <option key={choice} value={choice}>
                      {choiceLabel(prop, choice)}
                    </option>
                  ))}
                </select>
              )}
              {(choices.length === 0 || typed || item.choice === FORMULA) && (
                <input
                  className={`text-input small${item.choice === FORMULA ? ' db-automation-formula' : ''}`}
                  type={typed && prop?.type === 'date' ? 'date' : 'text'}
                  value={item.text}
                  placeholder={item.choice === FORMULA ? 'prop("Hours") * 10' : t('database.autoValueHint')}
                  title={t('database.autoValueHint')}
                  aria-label={item.choice === FORMULA ? t('database.autoFormula') : t('database.value')}
                  onChange={(event) => setValue(item.key, { text: event.target.value })}
                />
              )}
              <button
                type="button"
                className="icon-button tiny"
                aria-label={t('common.remove')}
                title={t('common.remove')}
                onClick={() =>
                  onChange((current) => ({
                    ...current,
                    values: current.values.filter((other) => other.key !== item.key),
                  }))
                }
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      {target && settable.length > 0 && (
        <select
          className="text-input small db-automation-add"
          aria-label={t('database.autoAddValue')}
          value=""
          onChange={(event) => {
            const propId = event.target.value;
            if (!propId) return;
            onChange((current) => ({
              ...current,
              values: [...current.values, valueDraft(newId(), propId, propOf(propId), undefined, dbId)],
            }));
          }}
        >
          <option value="">{t('database.autoAddValue')}</option>
          {settable.map((prop) => (
            <option key={prop.id} value={prop.id}>
              {prop.name}
            </option>
          ))}
        </select>
      )}
    </li>
  );
}

// the conditions every page an edit changes has to meet, none for every page of the database
function FiltersEditor({
  database,
  filters,
  onChange,
}: {
  database: DatabaseDef;
  filters: FilterRule[];
  onChange: (filters: FilterRule[]) => void;
}) {
  return (
    <div className="db-automation-filters">
      {filters.map((rule) => (
        <FilterRuleEditor
          key={rule.id}
          database={database}
          rule={rule}
          removeLabel={t('database.removeFilter')}
          onChange={(patch) =>
            onChange(filters.map((item) => (item.id === rule.id ? { ...item, ...patch } : item)))
          }
          onRemove={() => onChange(filters.filter((item) => item.id !== rule.id))}
        />
      ))}
      <button
        type="button"
        className="link-button"
        onClick={() => onChange([...filters, { id: newId(), prop: TITLE_PROP, op: 'contains', value: '' }])}
      >
        <Plus size={13} /> {t('database.addAFilter')}
      </button>
    </div>
  );
}
