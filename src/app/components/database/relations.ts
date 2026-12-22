import { backPropDef, fillBackRelation } from '../../../core/backRelations';
import { displayTitle } from '../../../core/model';
import type { PageId, WorkspaceState } from '../../../core/model';
import { t } from '../../i18n';
import { newId } from '../../platform/files';
import { getState } from '../../workspace';
import { setValues, updateDatabase, updateProp } from './data';

// the pages a relation can pick from: any page, or the rows of one database, this one or another
export function relationTargets(
  state: WorkspaceState,
  dbId: PageId,
): Array<{ value: string; label: string }> {
  const databases = Object.values(state.pages)
    .filter((page) => page.kind === 'database' && page.trashedAt === null)
    .sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)));
  return [
    { value: '', label: t('database.relationAnyPage') },
    ...databases.map((page) => ({
      value: page.id,
      label:
        page.id === dbId
          ? t('database.relationThisDatabase', { title: displayTitle(page) })
          : displayTitle(page),
    })),
  ];
}

// the property on the other side of a two-way relation stops pointing back, it stays as a plain relation
export function unlinkBack(target: PageId, backId: string): void {
  updateProp(target, backId, (current) => {
    const { backProp: _old, ...rest } = current;
    return rest;
  });
}

// a relation stops being two-way, the property on the other side is kept with the links it has
export function stopTwoWay(dbId: PageId, propId: string): void {
  const prop = getState().pages[dbId]?.database?.properties.find((item) => item.id === propId);
  if (!prop) return;
  if (prop.relation && prop.backProp && prop.backProp !== prop.id) unlinkBack(prop.relation, prop.backProp);
  updateProp(dbId, propId, (current) => {
    const { backProp: _old, ...rest } = current;
    return rest;
  });
}

// a relation to a database's rows made two-way: the database on the other side gets a relation back, named
// for this one, which lists the rows that link to each of its rows and stays in step from then on. a relation
// of a database to itself is its own other side, or with separate it gets a second property, like next and
// previous
export function makeTwoWay(dbId: PageId, propId: string, separate = false): void {
  const prop = getState().pages[dbId]?.database?.properties.find((item) => item.id === propId);
  if (!prop?.relation || !getState().pages[prop.relation]?.database) return;
  const targetId = prop.relation;
  if (prop.backProp && prop.backProp !== prop.id) unlinkBack(targetId, prop.backProp);
  const fill = (backId: string) =>
    setValues(
      fillBackRelation(getState(), dbId, prop, targetId, backId).map(({ id, values }) => ({
        rowId: id,
        propId: backId,
        value: values[backId] ?? null,
      })),
    );
  if (targetId === dbId && !separate) {
    updateProp(dbId, propId, (current) => ({ ...current, backProp: current.id }));
    fill(propId);
    return;
  }
  const source = getState().pages[dbId];
  const target = getState().pages[targetId]?.database;
  if (!source || !target) return;
  const base =
    targetId === dbId ? t('database.relationSelfBackName', { name: prop.name }) : displayTitle(source);
  const back = backPropDef(target, dbId, prop, base, newId());
  const linked = (properties: typeof target.properties) =>
    properties.map((item) => (item.id === propId ? { ...item, backProp: back.id } : item));
  if (targetId === dbId) {
    if (
      !updateDatabase(dbId, (current) => ({ ...current, properties: [...linked(current.properties), back] }))
    )
      return;
  } else {
    if (!updateDatabase(targetId, (current) => ({ ...current, properties: [...current.properties, back] })))
      return;
    updateDatabase(dbId, (current) => ({ ...current, properties: linked(current.properties) }));
  }
  fill(back.id);
}
