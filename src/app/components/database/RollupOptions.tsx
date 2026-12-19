import { rollupCalcsFor, TITLE_PROP } from '../../../core/database';
import type { DatabaseDef, PropType, RollupCalc, RollupDef } from '../../../core/model';
import { t } from '../../i18n';
import { useWorkspace } from '../../workspace';
import { Select } from '../Select';

// what a rollup rolls up, shared by its settings and the form that makes a new one: one of the database's
// relations, the name or a property of the pages it links to, and what is worked out from their values
export function RollupFields({
  database,
  rollup,
  self,
  onChange,
}: {
  database: DatabaseDef;
  rollup: RollupDef | undefined;
  // the rollup itself, which a relation of the database to itself must not roll up
  self?: string;
  onChange: (rollup: RollupDef) => void;
}) {
  const state = useWorkspace();
  const relations = database.properties.filter((prop) => prop.type === 'relation');
  if (relations.length === 0) return <p className="muted small">{t('database.rollupNoRelation')}</p>;
  const relation = relations.find((prop) => prop.id === rollup?.relation);
  const target = relation?.relation ? (state.pages[relation.relation]?.database ?? null) : null;
  // a relation to any page knows nothing of the pages' properties, so it rolls up their names
  const targets = (target?.properties ?? []).filter((prop) => prop.type !== 'button' && prop.id !== self);
  const properties = [
    { value: TITLE_PROP, label: target?.titleName || t('database.name') },
    ...targets.map((prop) => ({ value: prop.id, label: prop.name })),
  ];
  const typeOf = (id: string): PropType | 'title' | null =>
    id === TITLE_PROP ? 'title' : (targets.find((prop) => prop.id === id)?.type ?? null);
  const property =
    rollup && properties.some((item) => item.value === rollup.property) ? rollup.property : null;
  const calcs = rollupCalcsFor(property ? typeOf(property) : null);
  // a calculation that still fits the property picked stays, any other goes back to showing the values
  const keep = (calc: RollupCalc | undefined, type: PropType | 'title' | null): RollupCalc =>
    calc && rollupCalcsFor(type).includes(calc) ? calc : 'showOriginal';
  return (
    <>
      <div className="field">
        <span>{t('database.rollupRelation')}</span>
        <Select<string>
          label={t('database.rollupRelation')}
          placeholder={t('database.choose')}
          value={relation?.id ?? null}
          options={relations.map((prop) => ({ value: prop.id, label: prop.name }))}
          onChange={(id) =>
            id !== relation?.id &&
            onChange({ relation: id, property: TITLE_PROP, calc: keep(rollup?.calc, 'title') })
          }
        />
      </div>
      {relation && rollup && (
        <>
          <div className="field">
            <span>{t('database.rollupProperty')}</span>
            <Select<string>
              label={t('database.rollupProperty')}
              placeholder={t('database.choose')}
              value={property}
              options={properties}
              onChange={(id) => onChange({ ...rollup, property: id, calc: keep(rollup.calc, typeOf(id)) })}
            />
          </div>
          <div className="field">
            <span>{t('database.rollupCalc')}</span>
            <Select<RollupCalc>
              label={t('database.rollupCalc')}
              value={rollup.calc}
              options={(calcs.includes(rollup.calc) ? calcs : [...calcs, rollup.calc]).map((calc) => ({
                value: calc,
                label: t(`database.rollupCalcs.${calc}`),
              }))}
              onChange={(calc) => onChange({ ...rollup, calc })}
            />
          </div>
        </>
      )}
    </>
  );
}
