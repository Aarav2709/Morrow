import { ArrowRight, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { TODAY } from '../../../core/automations';
import { validContact } from '../../../core/contact';
import { placeText, placeValue } from '../../../core/place';
import type { Automation } from '../../../core/automations';
import { hasOptions, STATUS_GROUPS } from '../../../core/model';
import type { DatabaseDef, PageId, PropDef, PropValue, StatusGroup } from '../../../core/model';
import { groupValueOf, orderedOptions, statusGroupFromValue } from '../../../core/status';
import { statusGroupLabel } from '../../i18n/labels';
import { t } from '../../i18n';
import { newId } from '../../platform/files';
import { toast } from '../../ui';
import { updateDatabase } from './data';

// the values a property can be watched for or set to, in words
function valueChoices(
  prop: PropDef | undefined,
  forSetting: boolean,
): Array<{ value: string; label: string }> {
  if (!prop) return [];
  switch (prop.type) {
    case 'select':
    case 'multiSelect':
      return prop.options.map((option) => ({ value: option.id, label: option.name }));
    // a status can be watched for, or set to, a whole stage as well as one option of it
    case 'status':
      return [
        ...STATUS_GROUPS.map((group) => ({ value: groupValueOf(group), label: stageChoice(group) })),
        ...orderedOptions(prop).map((option) => ({ value: option.id, label: option.name })),
      ];
    case 'checkbox':
      return [
        { value: 'true', label: t('database.autoTicked') },
        { value: 'false', label: t('database.autoUnticked') },
      ];
    case 'date':
      return forSetting
        ? [
            { value: TODAY, label: t('database.autoToday') },
            { value: FORMULA, label: t('database.autoFormula') },
          ]
        : [];
    default:
      return [];
  }
}

const stageChoice = (group: StatusGroup) => t('database.statusAnyIn', { stage: statusGroupLabel(group) });

// picked for a date that is worked out by a formula, rather than today
const FORMULA = '=';

function readValue(prop: PropDef | undefined, text: string): PropValue {
  if (!prop) return null;
  if (prop.type === 'checkbox') return text === 'true';
  if (prop.type === 'number') return Number(text);
  if (prop.type === 'email' || prop.type === 'phone') return text.trim();
  if (prop.type === 'place') return placeValue(text, null);
  return text;
}

function describe(prop: PropDef | undefined, value: PropValue, formula?: string): string {
  if (!prop) return '?';
  if (formula) return `= ${formula}`;
  if (value === TODAY) return t('database.autoToday');
  if (prop.type === 'checkbox') return value === true ? t('database.autoTicked') : t('database.autoUnticked');
  const stage = prop.type === 'status' ? statusGroupFromValue(value) : null;
  if (stage) return stageChoice(stage);
  if (hasOptions(prop.type)) return prop.options.find((option) => option.id === value)?.name ?? '?';
  if (prop.type === 'place') return placeText(value);
  return String(value ?? '');
}

// the database's automations as sentences, and a sentence to make a new one
export function AutomationsPanel({ dbId, database }: { dbId: PageId; database: DatabaseDef }) {
  const watchable = database.properties.filter((prop) => hasOptions(prop.type) || prop.type === 'checkbox');
  const settable = database.properties.filter(
    (prop) =>
      hasOptions(prop.type) ||
      ['checkbox', 'date', 'text', 'number', 'email', 'phone', 'place'].includes(prop.type),
  );
  const [whenProp, setWhenProp] = useState(watchable[0]?.id ?? '');
  const [whenValue, setWhenValue] = useState('');
  const [thenProp, setThenProp] = useState('');
  const [thenValue, setThenValue] = useState('');
  // a formula that works the value out from the row, written after = or picked for a date
  const [thenFormula, setThenFormula] = useState('');
  const byId = (id: string) => database.properties.find((prop) => prop.id === id);
  const automations = database.automations ?? [];
  const whenChoices = valueChoices(byId(whenProp), false);
  const thenChoices = valueChoices(byId(thenProp), true);
  const save = (next: Automation[]) => updateDatabase(dbId, (current) => ({ ...current, automations: next }));
  const add = () => {
    const wantedWhen = whenValue || whenChoices[0]?.value;
    const thenDef = byId(thenProp);
    const wantedThen = thenValue || thenChoices[0]?.value;
    if (!wantedWhen || !thenDef || wantedThen === undefined || wantedThen === '') return;
    // = before what is typed, or the formula choice of a date, makes it a formula
    const formula =
      wantedThen === FORMULA
        ? thenFormula.trim()
        : wantedThen.startsWith('=')
          ? wantedThen.slice(1).trim()
          : '';
    if (wantedThen === FORMULA && !formula) return;
    if (!formula && !validContact(thenDef.type, wantedThen.trim())) {
      toast(thenDef.type === 'email' ? t('database.invalidEmail') : t('database.invalidPhone'), {
        tone: 'error',
      });
      return;
    }
    save([
      ...automations,
      {
        id: newId(),
        when: { prop: whenProp, value: readValue(byId(whenProp), wantedWhen) },
        then: formula
          ? { prop: thenProp, value: null, formula }
          : { prop: thenProp, value: wantedThen === TODAY ? TODAY : readValue(thenDef, wantedThen) },
      },
    ]);
    setThenValue('');
    setThenFormula('');
  };
  if (watchable.length === 0) return <p className="muted small">{t('database.autoNeedsSelect')}</p>;
  return (
    <div className="db-automations">
      {automations.length === 0 ? (
        <p className="muted small">{t('database.autoNone')}</p>
      ) : (
        <ul className="db-automation-list">
          {automations.map((automation) => {
            const when = byId(automation.when.prop);
            const then = byId(automation.then.prop);
            return (
              <li key={automation.id}>
                <span>
                  {t('database.autoSentence', {
                    when: when?.name ?? '?',
                    whenValue: describe(when, automation.when.value),
                    then: then?.name ?? '?',
                    thenValue: describe(then, automation.then.value, automation.then.formula),
                  })}
                </span>
                <button
                  type="button"
                  className="icon-button tiny"
                  aria-label={t('common.remove')}
                  onClick={() => save(automations.filter((item) => item.id !== automation.id))}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="db-automation-new">
        <span>{t('database.autoWhen')}</span>
        <select
          className="text-input small"
          value={whenProp}
          onChange={(event) => setWhenProp(event.target.value)}
        >
          {watchable.map((prop) => (
            <option key={prop.id} value={prop.id}>
              {prop.name}
            </option>
          ))}
        </select>
        <span>{t('database.autoBecomes')}</span>
        <select
          className="text-input small"
          value={whenValue}
          onChange={(event) => setWhenValue(event.target.value)}
        >
          {whenChoices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        <ArrowRight size={14} />
        <span>{t('database.autoSet')}</span>
        <select
          className="text-input small"
          value={thenProp}
          onChange={(event) => {
            setThenProp(event.target.value);
            setThenValue('');
          }}
        >
          <option value="">—</option>
          {settable
            .filter((prop) => prop.id !== whenProp)
            .map((prop) => (
              <option key={prop.id} value={prop.id}>
                {prop.name}
              </option>
            ))}
        </select>
        <span>{t('database.autoTo')}</span>
        {thenChoices.length ? (
          <select
            className="text-input small"
            value={thenValue}
            onChange={(event) => setThenValue(event.target.value)}
          >
            {thenChoices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="text-input small"
            value={thenValue}
            disabled={!thenProp}
            placeholder={t('database.autoValueHint')}
            title={t('database.autoValueHint')}
            onChange={(event) => setThenValue(event.target.value)}
          />
        )}
        {thenValue === FORMULA && (
          <input
            className="text-input small db-automation-formula"
            value={thenFormula}
            placeholder='dateAdd(prop("Start"), 7, "days")'
            aria-label={t('database.autoFormula')}
            onChange={(event) => setThenFormula(event.target.value)}
          />
        )}
        <button type="button" className="button small primary" disabled={!thenProp} onClick={add}>
          {t('common.add')}
        </button>
      </div>
    </div>
  );
}
