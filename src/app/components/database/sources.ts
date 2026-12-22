import { linkedView, mergedTabs, sourceTab } from '../../../core/database';
import { displayTitle, isSourceOf } from '../../../core/model';
import type { PageId, PageMeta, ViewDef, WorkspaceState } from '../../../core/model';
import { isDescendantOf } from '../../../core/tree';
import { t } from '../../i18n';
import { movePage } from '../../operations';
import { newId } from '../../platform/files';
import { confirmAction, toast } from '../../ui';
import { getState } from '../../workspace';
import { databaseOf, updateDatabase } from './data';

// the databases a tab of this one can take its rows from
export function otherDatabases(state: WorkspaceState, dbId: PageId): PageMeta[] {
  return Object.values(state.pages)
    .filter(
      (page) => page.kind === 'database' && page.database && page.trashedAt === null && page.id !== dbId,
    )
    .sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)));
}

// the ones that can be put inside it, which leaves out those it is inside of itself and those already in it
export function mergeable(state: WorkspaceState, dbId: PageId): PageMeta[] {
  const database = state.pages[dbId]?.database;
  return otherDatabases(state, dbId).filter(
    (page) =>
      !isDescendantOf(state.pages, dbId, page.id) &&
      !(page.parentId === dbId && isSourceOf(database, page.id)),
  );
}

// a tab for another database's rows gets a view of its own there, so its filters and sorts touch no other tab
export function addSourceTab(dbId: PageId, sourceId: PageId): string | null {
  const { pages } = getState();
  const [page, source] = [pages[dbId], pages[sourceId]];
  if (!page?.database || !source?.database) return null;
  const view = linkedView(source.database, displayTitle(page), newId);
  const tab = sourceTab(sourceId, view, displayTitle(source), newId);
  if (!updateDatabase(sourceId, (current) => ({ ...current, views: [...current.views, view] }))) return null;
  return updateDatabase(dbId, (current) => ({ ...current, views: [...current.views, tab] })) ? tab.id : null;
}

export function duplicateView(dbId: PageId, view: ViewDef): void {
  const copy = { ...view, id: newId(), name: `${view.name} copy` };
  const shown = databaseOf(view.source ?? '')?.views.find((item) => item.id === view.sourceView);
  if (shown) {
    // the copy is changed apart from the first, so it has a view of its own too
    const own = { ...shown, id: newId(), name: `${shown.name} copy`, linked: true };
    updateDatabase(view.source!, (current) => ({ ...current, views: [...current.views, own] }));
    copy.sourceView = own.id;
  }
  updateDatabase(dbId, (current) => ({ ...current, views: [...current.views, copy] }));
}

export function removeView(dbId: PageId, view: ViewDef): void {
  updateDatabase(dbId, (current) => ({
    ...current,
    views: current.views.filter((candidate) => candidate.id !== view.id),
  }));
  // the view made for the tab alone goes with it, unless another tab shows it
  const used = Object.values(getState().pages).some((page) =>
    page.database?.views.some((item) => item.source === view.source && item.sourceView === view.sourceView),
  );
  if (!view.source || used) return;
  if (databaseOf(view.source)?.views.some((item) => item.id === view.sourceView && item.linked))
    updateDatabase(view.source, (current) => ({
      ...current,
      views: current.views.filter((item) => item.id !== view.sourceView),
    }));
}

// another database moves inside this one with its rows, properties and views, each of its views a tab here
export function mergeDatabase(dbId: PageId, sourceId: PageId): void {
  const { pages } = getState();
  const [page, source] = [pages[dbId], pages[sourceId]];
  if (!page?.database || !source?.database) return;
  confirmAction({
    title: t('database.mergeTitle', { name: displayTitle(source) }),
    body: t('database.mergeBody', { name: displayTitle(source), into: displayTitle(page) }),
    confirmLabel: t('database.merge'),
    onConfirm: () => {
      const latest = databaseOf(sourceId);
      if (!latest) return;
      const merged = { id: sourceId, title: displayTitle(source), database: latest };
      // the tabs come first, they are what makes it a source of this database rather than a row
      const done =
        updateDatabase(dbId, (current) => ({
          ...current,
          views: [...current.views, ...mergedTabs(current, merged, newId)],
        })) && movePage(sourceId, dbId);
      if (done) toast(t('database.merged', { name: displayTitle(source) }));
    },
  });
}
