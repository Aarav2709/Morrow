import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { filterOpsFor, rowTint, TITLE_PROP } from '../../../core/database';
import type { RowTint } from '../../../core/database';
import { COLORS } from '../../../core/model';
import type {
  ColorName,
  ColorRule,
  DatabaseDef,
  FilterRule,
  PageId,
  PageMeta,
  ViewDef,
} from '../../../core/model';
import { MAX_COLOR_CONDITIONS, MAX_COLOR_RULES } from '../../../core/migrations';
import { t } from '../../i18n';
import { colorLabel } from '../../i18n/labels';
import { newId } from '../../platform/files';
import { FilterRuleEditor } from './FilterRuleEditor';
import { updateView } from './data';

// the colours a view's rules give each of the rows it shows, worked out again only when the rows, the rules
// or the database change
export function useRowTints(rows: PageMeta[], view: ViewDef, database: DatabaseDef): Map<PageId, RowTint> {
  const rules = view.colorRules;
  return useMemo(
    () => new Map(rules?.length ? rows.map((row) => [row.id, rowTint(row, rules, database)]) : []),
    [rows, rules, database],
  );
}

// the colour as css variables, the soft background a row or cell takes and the text drawn on it
export function tintStyle(color: ColorName | null | undefined): React.CSSProperties | undefined {
  if (!color) return undefined;
  return {
    '--db-tint': `var(--c-${color})`,
    '--db-tint-text': `var(--c-${color}-text)`,
  } as React.CSSProperties;
}

// a value of a card or a list row in the colour its column's rule gives it
export function TintedValue({ color, children }: { color: ColorName | undefined; children: ReactNode }) {
  if (!color) return <>{children}</>;
  return (
    <span className="db-cell-tint" style={tintStyle(color)}>
      {children}
    </span>
  );
}

// the colour of something that stands for the whole row by its name, a calendar's event or a timeline's bar
export function titleTint(tint: RowTint | undefined): ColorName | null {
  return tint?.row ?? tint?.cells[TITLE_PROP] ?? null;
}

// the first condition of a new rule: a select's value when the database has one, as a status is usually what
// colours a row, otherwise the name. it waits for its value, so it colours nothing until one is given
function firstCondition(database: DatabaseDef): FilterRule {
  const select = database.properties.find((prop) => prop.type === 'select');
  if (select) return { id: newId(), prop: select.id, op: 'is', value: null };
  return { id: newId(), prop: TITLE_PROP, op: filterOpsFor('text')[0]!, value: '' };
}

// red for the first rule, as something overdue or wrong is what is most often coloured, then the colours
// no rule has yet
const RULE_COLORS: readonly ColorName[] = [
  'red',
  'yellow',
  'green',
  'blue',
  'purple',
  'orange',
  'pink',
  'gray',
];
function nextColor(rules: ColorRule[]): ColorName {
  return RULE_COLORS.find((color) => !rules.some((rule) => rule.color === color)) ?? 'red';
}

// the view's colour rules: each gives the whole row or the cells of one column a colour while the row
// matches its conditions, the first that matches wins
export function ColorRulesPanel({
  dbId,
  database,
  view,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
}) {
  const rules = view.colorRules ?? [];
  const names = [{ id: TITLE_PROP, name: database.titleName || t('database.name') }, ...database.properties];
  const save = (change: (current: ColorRule[]) => ColorRule[]) =>
    updateView(dbId, view.id, (current) => ({ ...current, colorRules: change(current.colorRules ?? []) }));
  const changeRule = (id: string, change: (rule: ColorRule) => ColorRule) =>
    save((current) => current.map((rule) => (rule.id === id ? change(rule) : rule)));
  const move = (index: number, by: -1 | 1) =>
    save((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(index + by, 0, moved!);
      return next;
    });
  return (
    <div className="db-color-rules">
      {rules.length === 0 ? (
        <p className="muted small">{t('database.noColorRules')}</p>
      ) : (
        <p className="muted small">{t('database.colorRulesOrder')}</p>
      )}
      {rules.map((rule, index) => (
        <div key={rule.id} className="db-color-rule" style={tintStyle(rule.color)}>
          <div className="db-color-rule-head">
            <div className="db-color-swatches" role="radiogroup" aria-label={t('editor.colour')}>
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={rule.color === color}
                  aria-label={colorLabel(color)}
                  title={colorLabel(color)}
                  className={`db-color-swatch${rule.color === color ? ' is-picked' : ''}`}
                  onClick={() => changeRule(rule.id, (current) => ({ ...current, color }))}
                >
                  <span className={`menu-swatch swatch-${color}`} />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="icon-button tiny"
              aria-label={t('editor.moveUp')}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              <ArrowUp size={13} />
            </button>
            <button
              type="button"
              className="icon-button tiny"
              aria-label={t('editor.moveDown')}
              disabled={index === rules.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDown size={13} />
            </button>
            <button
              type="button"
              className="icon-button tiny"
              aria-label={t('database.removeColorRule')}
              onClick={() => save((current) => current.filter((item) => item.id !== rule.id))}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="db-rule">
            <select
              className="text-input small"
              aria-label={t('database.colorTarget')}
              value={rule.cell ?? ''}
              onChange={(event) => {
                const cell = event.target.value;
                changeRule(rule.id, (current) => {
                  const next = { ...current };
                  if (cell) next.cell = cell;
                  else delete next.cell;
                  return next;
                });
              }}
            >
              <option value="">{t('database.colorWholeRow')}</option>
              {names.map((item) => (
                <option key={item.id} value={item.id}>
                  {t('database.colorCells', { name: item.name })}
                </option>
              ))}
            </select>
            <select
              className="text-input small"
              aria-label={t('database.colorMatch')}
              value={rule.match}
              onChange={(event) =>
                changeRule(rule.id, (current) => ({
                  ...current,
                  match: event.target.value === 'any' ? 'any' : 'all',
                }))
              }
            >
              <option value="all">{t('database.colorMatchAll')}</option>
              <option value="any">{t('database.colorMatchAny')}</option>
            </select>
          </div>
          {rule.conditions.map((condition) => (
            <FilterRuleEditor
              key={condition.id}
              database={database}
              rule={condition}
              removeLabel={t('database.removeCondition')}
              onChange={(patch) =>
                changeRule(rule.id, (current) => ({
                  ...current,
                  conditions: current.conditions.map((item) =>
                    item.id === condition.id ? { ...item, ...patch } : item,
                  ),
                }))
              }
              onRemove={() =>
                changeRule(rule.id, (current) => ({
                  ...current,
                  conditions: current.conditions.filter((item) => item.id !== condition.id),
                }))
              }
            />
          ))}
          {rule.conditions.length < MAX_COLOR_CONDITIONS && (
            <button
              type="button"
              className="link-button"
              onClick={() =>
                changeRule(rule.id, (current) => ({
                  ...current,
                  conditions: [...current.conditions, firstCondition(database)],
                }))
              }
            >
              <Plus size={13} /> {t('database.addCondition')}
            </button>
          )}
        </div>
      ))}
      {rules.length < MAX_COLOR_RULES && (
        <button
          type="button"
          className="link-button"
          onClick={() =>
            save((current) => [
              ...current,
              {
                id: newId(),
                color: nextColor(current),
                match: 'all',
                conditions: [firstCondition(database)],
              },
            ])
          }
        >
          <Plus size={13} /> {t('database.addColorRule')}
        </button>
      )}
    </div>
  );
}
