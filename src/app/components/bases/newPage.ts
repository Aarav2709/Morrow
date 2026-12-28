// a new page made from a view of a base, one that shows up in it: in the folder its filters ask for, with the
// tags and values they ask for
import { readPropertyId } from '../../../core/bases/definition';
import { fitting } from '../../../core/bases/fitting';
import type { Fitting } from '../../../core/bases/fitting';
import { propertyKind } from '../../../core/bases/properties';
import type { Base, BaseGroup, BaseView } from '../../../core/bases/run';
import { display } from '../../../core/bases/values';
import type { Vault } from '../../../core/bases/vault';
import { setByName, writtenValue } from '../../../core/bases/write';
import { displayTitle } from '../../../core/model';
import type { PageId } from '../../../core/model';
import { resolveLinkTarget } from '../../../core/search';
import { pagePath } from '../../../core/templates';
import { basename, dirname, pathKey } from '../../../core/vault/paths';
import { createPage } from '../../operations';
import { openRow } from '../../openRow';
import { newId } from '../../platform/files';
import { setUi } from '../../ui';
import { getSession, getState, run, runAll } from '../../workspace';

// the page as a link to it would be written
function linkName(vault: Vault, id: PageId | null): string | null {
  const page = id && vault.state.pages[id];
  if (!page) return null;
  const title = displayTitle(page);
  if (resolveLinkTarget(vault.state, title) === id) return title;
  return (vault.at({ page: id })?.path ?? title).replace(/\.md$/i, '');
}

export const fittingOf = (base: Base, view: BaseView, vault: Vault, self: PageId | null): Fitting =>
  fitting([base.definition.filters, view.definition.filters], {
    self: linkName(vault, self),
    isList: (id) => propertyKind(base, id) === 'list',
    now: Date.now(),
  });

// the page whose subpages are in a folder of the vault. a folder that isn't there yet is made
function folderPage(folder: string): PageId | null {
  if (!folder) return null;
  const state = getState();
  const holds = (id: PageId) => (getSession().pathOf(id) ?? pagePath(state, id)).replace(/\.md$/i, '');
  const known = Object.values(state.pages).find(
    (page) =>
      page.trashedAt === null &&
      page.kind !== 'canvas' &&
      page.kind !== 'base' &&
      pathKey(holds(page.id)) === pathKey(folder),
  );
  if (known) return known.id;
  const id = newId();
  const parentId = folderPage(dirname(folder));
  const made = run({
    type: 'page.create',
    id,
    parentId,
    kind: 'folder',
    title: basename(folder),
    now: Date.now(),
  });
  return made.ok ? id : parentId;
}

export function newPageIn(
  base: Base,
  view: BaseView,
  vault: Vault,
  self: PageId | null,
  group?: BaseGroup,
): void {
  const { folder, tags, values } = fittingOf(base, view, vault, self);
  let place = folder;
  // in a column of a board it also has what the cards there have in common
  const by = view.definition.groupBy;
  if (group && by && group.value !== null) {
    const { source, name } = readPropertyId(by.property);
    if (source === 'note') values[name] = writtenValue(group.value);
    if (source === 'file' && name === 'folder') place = display(group.value);
  }
  const id = createPage({
    ...(place === null ? {} : { parentId: folderPage(place.replace(/^\/+|\/+$/g, '')) }),
    open: false,
  });
  if (!id) return;
  const now = Date.now();
  if (tags.length) run({ type: 'page.setTags', id, tags, now });
  const commands = setByName(getState(), id, values, now, newId);
  if (commands.length) runAll(commands);
  setUi({ focusTitle: id, mobileSidebar: false });
  openRow(id);
}
