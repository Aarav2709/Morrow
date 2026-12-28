// every workspace change goes through here, pure and never throwing
import { baseDoc, takesDoc } from './bases/page';
import { isDocEmpty, validateDoc } from './doc';
import { normalizeExtra, normalizeTag } from './vault/frontmatter';
import { safeFileName } from './vault/paths';
import { normalizeDatabase } from './migrations';
import {
  emptyDoc,
  isRowTime,
  isSourceOf,
  MAX_ICON_LENGTH,
  MAX_TITLE_LENGTH,
  newPageMeta,
  PAGE_KINDS,
  validCover,
} from './model';
import type { DatabaseDef, DocNode, PageId, PageKind, PageMeta, PropValue, WorkspaceState } from './model';
import { errorMessage, fail, ok } from './result';
import type { Result } from './result';
import { setTaskChecked } from './tasks';
import { childrenOf, descendantsOf, isDescendantOf, isEffectivelyTrashed, livePages } from './tree';
import { assignUniqueIds, keepUniqueIds, settleUniqueIds } from './uniqueId';

export type Command =
  | {
      type: 'page.create';
      id: PageId;
      parentId: PageId | null;
      now: number;
      title?: string;
      icon?: string | null;
      kind?: PageKind;
      dailyDate?: string | null;
      doc?: DocNode;
      index?: number;
      tags?: string[];
      properties?: Record<string, PropValue>;
      database?: DatabaseDef | null;
    }
  | { type: 'page.rename'; id: PageId; title: string; now: number }
  | { type: 'page.setIcon'; id: PageId; icon: string | null; now: number }
  | { type: 'page.move'; id: PageId; parentId: PageId | null; index?: number }
  | { type: 'page.duplicate'; id: PageId; newId: PageId; now: number }
  | { type: 'page.setDoc'; id: PageId; doc: DocNode; now: number }
  | { type: 'page.setFavorite'; id: PageId; favorite: boolean }
  // now archives the page, null brings it back to the sidebar
  | { type: 'page.setArchived'; id: PageId; now: number | null }
  | { type: 'page.setHideTasks'; id: PageId; hide: boolean }
  | { type: 'page.markOpened'; id: PageId; now: number }
  | { type: 'page.trash'; id: PageId; now: number }
  | { type: 'page.restore'; id: PageId }
  | { type: 'page.deleteForever'; id: PageId }
  | { type: 'trash.empty' }
  | { type: 'task.setChecked'; pageId: PageId; index: number; checked: boolean; now: number }
  | { type: 'page.setTags'; id: PageId; tags: string[]; now: number }
  | { type: 'page.setCover'; id: PageId; cover: string | null; now: number }
  | { type: 'page.setEncrypted'; id: PageId; encrypted: boolean; now: number }
  | { type: 'page.setKind'; id: PageId; kind: PageKind; now: number }
  // merges values into a database row, null clears a value
  | { type: 'page.setProperties'; id: PageId; values: Record<string, PropValue>; now: number }
  // replaces a page's database values, its other frontmatter, or both
  | {
      type: 'page.setFields';
      id: PageId;
      properties?: Record<string, PropValue>;
      extra?: Record<string, unknown>;
      now: number;
    }
  | { type: 'database.set'; id: PageId; database: DatabaseDef; now: number }
  | { type: 'pages.insert'; pages: PageMeta[]; docs: Record<PageId, DocNode> };

// records touched by a command, storage writes exactly these
export interface Changes {
  pages: Set<PageId>;
  docs: Set<PageId>;
  removed: Set<PageId>;
}

export interface Applied {
  state: WorkspaceState;
  changes: Changes;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function emptyChanges(): Changes {
  return { pages: new Set(), docs: new Set(), removed: new Set() };
}

export function applyCommand(state: WorkspaceState, command: Command): Result<Applied> {
  try {
    const applied = dispatch(state, command);
    return applied.ok ? ok(settleFolders(applied.value)) : applied;
  } catch (error) {
    return fail(`Unexpected error in ${describe(command)}: ${errorMessage(error)}`);
  }
}

// nothing is on the page that only a note could hold
export function canBeFolder(state: WorkspaceState, page: PageMeta): boolean {
  const doc = state.docs[page.id];
  return (
    (page.kind === 'page' || page.kind === 'folder') &&
    (!doc || isDocEmpty(doc)) &&
    !page.encrypted &&
    !page.dailyDate &&
    !page.cover &&
    page.tags.length === 0 &&
    Object.keys(page.properties).length === 0 &&
    Object.keys(page.extra).length === 0 &&
    (page.parentId === null || state.pages[page.parentId]?.kind !== 'database')
  );
}

// a folder that something is written on becomes a page. one that stays a folder is called what it can be
// called in the vault, as there is no note to keep another title in, and so is a base
function settleFolders(applied: Applied): Applied {
  const { state, changes } = applied;
  let pages = state.pages;
  for (const id of new Set([...changes.pages, ...changes.docs])) {
    const page = state.pages[id];
    if (page?.kind !== 'folder' && page?.kind !== 'base') continue;
    const title = page.title && safeFileName(page.title);
    const written = page.kind === 'folder' && !canBeFolder(state, page);
    const settled = written
      ? { ...page, kind: 'page' as const }
      : title !== page.title
        ? { ...page, title }
        : page;
    if (settled === page) continue;
    pages = { ...pages, [id]: settled };
    changes.pages.add(id);
  }
  return pages === state.pages ? applied : { state: { ...state, pages }, changes };
}

function describe(command: unknown): string {
  return typeof command === 'object' && command !== null && 'type' in command
    ? String((command as { type: unknown }).type)
    : 'command';
}

function dispatch(state: WorkspaceState, command: Command): Result<Applied> {
  switch (command.type) {
    case 'page.create':
      return createPage(state, command);
    case 'page.rename': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const title = normalizeTitle(command.title);
      if (title === page.value.title) return unchanged(state);
      return updatePage(state, { ...page.value, title, updatedAt: command.now });
    }
    case 'page.setIcon': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const icon = normalizeIcon(command.icon);
      if (!icon.ok) return icon;
      return updatePage(state, { ...page.value, icon: icon.value, updatedAt: command.now });
    }
    case 'page.move':
      return movePage(state, command.id, command.parentId, command.index);
    case 'page.duplicate':
      return duplicatePage(state, command);
    case 'page.setDoc': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const doc = validateDoc(command.doc);
      if (!doc.ok) return doc;
      if (!takesDoc(page.value, doc.value)) return fail(`A ${page.value.kind} has no place for text.`);
      const next = withChanges(state, { pages: [{ ...page.value, updatedAt: command.now }] });
      return setDocs(next, { [command.id]: doc.value });
    }
    case 'page.setFavorite': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (page.value.favorite === command.favorite) return unchanged(state);
      return updatePage(state, { ...page.value, favorite: command.favorite === true });
    }
    case 'page.setArchived': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if ((page.value.archivedAt === null) === (command.now === null)) return unchanged(state);
      return updatePage(state, { ...page.value, archivedAt: command.now });
    }
    case 'page.setHideTasks': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (page.value.hideTasks === command.hide) return unchanged(state);
      return updatePage(state, { ...page.value, hideTasks: command.hide === true });
    }
    case 'page.markOpened': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      return updatePage(state, { ...page.value, lastOpenedAt: command.now });
    }
    case 'page.trash': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (page.value.trashedAt !== null) return unchanged(state);
      return updatePage(state, { ...page.value, trashedAt: command.now });
    }
    case 'page.restore':
      return restorePage(state, command.id);
    case 'page.deleteForever': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (!isEffectivelyTrashed(state.pages, command.id)) {
        return fail('Only pages in the trash can be deleted permanently.');
      }
      return removePages(state, [command.id, ...descendantsOf(state.pages, command.id).map((p) => p.id)]);
    }
    case 'trash.empty': {
      const live = new Set(livePages(state.pages).map((page) => page.id));
      return removePages(
        state,
        Object.keys(state.pages).filter((id) => !live.has(id)),
      );
    }
    case 'task.setChecked': {
      const page = requirePage(state, command.pageId);
      if (!page.ok) return page;
      const doc = state.docs[command.pageId];
      const next = doc ? setTaskChecked(doc, command.index, command.checked === true) : null;
      if (!next) return fail('That checklist item no longer exists.');
      const withPage = withChanges(state, { pages: [{ ...page.value, updatedAt: command.now }] });
      return setDocs(withPage, { [command.pageId]: next });
    }
    case 'pages.insert':
      return insertPages(state, command.pages, command.docs);
    case 'page.setTags': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const tags = normalizeTags(command.tags);
      if (tags.join('\n') === page.value.tags.join('\n')) return unchanged(state);
      return updatePage(state, { ...page.value, tags, updatedAt: command.now });
    }
    case 'page.setCover': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const cover = command.cover === null ? null : validCover(command.cover);
      if (command.cover !== null && cover === null) return fail('Invalid cover.');
      if (cover === page.value.cover) return unchanged(state);
      return updatePage(state, { ...page.value, cover, updatedAt: command.now });
    }
    case 'page.setEncrypted': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (page.value.kind !== 'page') return fail('Only ordinary pages can be encrypted.');
      if (page.value.encrypted === command.encrypted) return unchanged(state);
      return updatePage(state, {
        ...page.value,
        encrypted: command.encrypted === true,
        updatedAt: command.now,
      });
    }
    case 'page.setKind': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (!PAGE_KINDS.includes(command.kind)) return fail('Unknown page kind.');
      if (page.value.kind === command.kind) return unchanged(state);
      if (page.value.kind === 'base' || command.kind === 'base')
        return fail('A base and a page cannot be turned into each other.');
      if (command.kind === 'folder' && !canBeFolder(state, page.value))
        return fail('Only an empty page can become a folder.');
      const database =
        command.kind === 'database' ? (page.value.database ?? { properties: [], views: [] }) : null;
      return updatePage(state, { ...page.value, kind: command.kind, database, updatedAt: command.now });
    }
    case 'page.setProperties': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const properties = { ...page.value.properties };
      for (const [key, value] of Object.entries(command.values ?? {})) {
        if (!ID_PATTERN.test(key)) return fail('Invalid property.');
        if (value === null || value === '' || (Array.isArray(value) && value.length === 0))
          delete properties[key];
        else if (validValue(value)) properties[key] = value;
        else return fail('Invalid property value.');
      }
      // a row that has no number yet, such as one written in another app, gets one when it is edited
      const kept = keepUniqueIds(page.value, parentDatabase(state, page.value), properties);
      return withUniqueIds(
        updatePage(state, {
          ...page.value,
          properties: kept,
          // setting the values a row already has, such as when a property changes type, is not an edit, so
          // its last edited time stays
          updatedAt: sameValues(page.value.properties, kept) ? page.value.updatedAt : command.now,
        }),
        [command.id],
      );
    }
    case 'page.setFields': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      const next = { ...page.value, updatedAt: command.now };
      if (command.properties !== undefined) {
        const properties: Record<string, PropValue> = {};
        for (const [key, value] of Object.entries(command.properties ?? {})) {
          if (!ID_PATTERN.test(key)) return fail('Invalid property.');
          if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
          if (!validValue(value)) return fail('Invalid property value.');
          properties[key] = value;
        }
        next.properties = keepUniqueIds(page.value, parentDatabase(state, page.value), properties);
      }
      if (command.extra !== undefined) next.extra = normalizeExtra(command.extra);
      // putting back what a row already has, such as undoing a type change that kept every value, is not an
      // edit either, so its last edited time stays
      if (
        sameValues(page.value.properties, next.properties) &&
        JSON.stringify(page.value.extra) === JSON.stringify(next.extra)
      )
        next.updatedAt = page.value.updatedAt;
      return updatePage(state, next);
    }
    case 'database.set': {
      const page = requirePage(state, command.id);
      if (!page.ok) return page;
      if (page.value.kind !== 'database') return fail('That page is not a database.');
      const database = normalizeDatabase(command.database);
      if (!database) return fail('Invalid database.');
      const settled = settleUniqueIds(state.pages, command.id, page.value.database, database);
      return ok(
        withChanges(state, {
          pages: [{ ...page.value, database: settled.database, updatedAt: command.now }, ...settled.rows],
        }),
      );
    }
    default: {
      const unknown: never = command;
      return fail(`Unknown command: ${describe(unknown)}`);
    }
  }
}

function createPage(
  state: WorkspaceState,
  command: Extract<Command, { type: 'page.create' }>,
): Result<Applied> {
  if (!ID_PATTERN.test(command.id)) return fail('Invalid page id.');
  if (state.pages[command.id]) return fail('A page with this id already exists.');
  const { parentId, index } = besideBase(state, command.parentId, command.index);
  const parent = checkParent(state, parentId);
  if (!parent.ok) return parent;
  const icon = normalizeIcon(command.icon ?? null);
  if (!icon.ok) return icon;
  if (command.dailyDate != null && !DATE_PATTERN.test(command.dailyDate)) return fail('Invalid daily date.');
  const kind = command.kind && PAGE_KINDS.includes(command.kind) ? command.kind : 'page';
  const doc = validateDoc(command.doc ?? (kind === 'base' ? baseDoc('') : emptyDoc()));
  if (!doc.ok) return doc;
  if (command.doc && !takesDoc({ kind }, doc.value)) return fail(`A ${kind} has no place for text.`);
  const page = newPageMeta({
    id: command.id,
    parentId,
    title: normalizeTitle(command.title ?? ''),
    icon: icon.value,
    kind,
    createdAt: command.now,
    dailyDate: command.dailyDate ?? null,
    tags: normalizeTags(command.tags ?? []),
    properties: { ...(command.properties ?? {}) },
    database:
      kind === 'database' ? (normalizeDatabase(command.database) ?? { properties: [], views: [] }) : null,
  });
  const siblings = childrenOf(state.pages, parentId);
  const placed = placeAmong(siblings, page, index);
  // a new row gets the next number whatever it was given, so a copied or repeated row never shares one
  const applied = withUniqueIds(ok(withChanges(state, { pages: placed })), [page.id], () => true);
  return applied.ok ? setDocs(applied.value, { [page.id]: doc.value }) : applied;
}

function movePage(
  state: WorkspaceState,
  id: PageId,
  into: PageId | null,
  at: number | undefined,
): Result<Applied> {
  const page = requirePage(state, id);
  if (!page.ok) return page;
  if (into === id) return fail('A page cannot be moved inside itself.');
  const { parentId, index } = besideBase(state, into, at, id);
  const parent = checkParent(state, parentId);
  if (!parent.ok) return parent;
  if (parentId !== null && isDescendantOf(state.pages, parentId, id)) {
    return fail('A page cannot be moved inside one of its own subpages.');
  }
  const siblings = childrenOf(state.pages, parentId).filter((sibling) => sibling.id !== id);
  const moved = ok(withChanges(state, { pages: placeAmong(siblings, { ...page.value, parentId }, index) }));
  // a page coming into a database from elsewhere gets a new number, as the one it had was another's
  return page.value.parentId === parentId ? moved : withUniqueIds(moved, [id], () => true);
}

// the times a row came with are its own, a copy of it is made and edited now
function withoutTimes(
  properties: Record<string, PropValue>,
  database: DatabaseDef | null | undefined,
): Record<string, PropValue> {
  const times = database?.properties.filter((prop) => isRowTime(prop.type) && prop.id in properties) ?? [];
  if (!times.length) return properties;
  const kept = { ...properties };
  for (const prop of times) delete kept[prop.id];
  return kept;
}

function duplicatePage(
  state: WorkspaceState,
  command: Extract<Command, { type: 'page.duplicate' }>,
): Result<Applied> {
  const page = requirePage(state, command.id);
  if (!page.ok) return page;
  if (!ID_PATTERN.test(command.newId) || state.pages[command.newId]) return fail('Invalid id for the copy.');
  const source = page.value;
  const siblings = childrenOf(state.pages, source.parentId);
  const copy: PageMeta = {
    ...source,
    id: command.newId,
    title: normalizeTitle(source.title ? `${source.title} (copy)` : ''),
    // the copy of a canvas or a base is one too, what is in it means nothing on a page
    kind: source.kind === 'canvas' || source.kind === 'base' ? source.kind : 'page',
    dailyDate: null,
    favorite: false,
    properties: withoutTimes(source.properties, parentDatabase(state, source)),
    createdAt: command.now,
    updatedAt: command.now,
    lastOpenedAt: null,
    trashedAt: null,
  };
  const index = siblings.findIndex((sibling) => sibling.id === source.id) + 1;
  const doc = state.docs[source.id] ?? emptyDoc();
  const applied = withUniqueIds(
    ok(withChanges(state, { pages: placeAmong(siblings, copy, index) })),
    [copy.id],
    () => true,
  );
  if (!applied.ok) return applied;
  return setDocs(applied.value, {
    [copy.id]: JSON.parse(JSON.stringify(doc)) as DocNode,
  });
}

function restorePage(state: WorkspaceState, id: PageId): Result<Applied> {
  const page = requirePage(state, id);
  if (!page.ok) return page;
  const restored: PageMeta = { ...page.value, trashedAt: null };
  // a parent that is gone or still trashed sends the page to the top level
  if (restored.parentId !== null && isEffectivelyTrashed(state.pages, restored.parentId)) {
    restored.parentId = null;
  }
  const siblings = childrenOf(state.pages, restored.parentId).filter((sibling) => sibling.id !== id);
  return withUniqueIds(ok(withChanges(state, { pages: placeAmong(siblings, restored, undefined) })), [id]);
}

function insertPages(
  state: WorkspaceState,
  pages: PageMeta[],
  docs: Record<PageId, DocNode>,
): Result<Applied> {
  if (!Array.isArray(pages) || pages.length === 0) return fail('Nothing to insert.');
  const incoming = new Map<PageId, PageMeta>();
  for (const page of pages) {
    if (!ID_PATTERN.test(page.id)) return fail('Invalid page id in import.');
    if (state.pages[page.id] || incoming.has(page.id)) return fail(`Duplicate page id: ${page.id}`);
    incoming.set(page.id, { ...page, title: normalizeTitle(page.title) });
  }
  const combined = { ...state.pages, ...Object.fromEntries(incoming) };
  for (const page of incoming.values()) {
    if (page.parentId !== null && !combined[page.parentId])
      return fail('Imported page has a missing parent.');
    if (page.parentId !== null && isDescendantOf(combined, page.parentId, page.id)) {
      return fail('Imported pages contain a cycle.');
    }
  }
  const validDocs: Record<PageId, DocNode> = {};
  for (const id of incoming.keys()) {
    const doc = validateDoc(docs[id] ?? emptyDoc());
    if (!doc.ok) return fail(`Page ${id}: ${doc.error}`);
    validDocs[id] = doc.value;
  }
  // rows coming into a database that is already here get new numbers, rows of a database that comes with
  // them keep theirs
  const applied = withUniqueIds(
    ok(withChanges(state, { pages: [...incoming.values()] })),
    [...incoming.keys()],
    (id) => {
      const parentId = incoming.get(id)?.parentId;
      return !!parentId && !incoming.has(parentId);
    },
  );
  return applied.ok ? setDocs(applied.value, validDocs) : applied;
}

function removePages(state: WorkspaceState, ids: PageId[]): Result<Applied> {
  if (ids.length === 0) return unchanged(state);
  const pages = { ...state.pages };
  const docs = { ...state.docs };
  const changes = emptyChanges();
  for (const id of ids) {
    delete pages[id];
    delete docs[id];
    changes.removed.add(id);
  }
  return ok({ state: { pages, docs }, changes });
}

// inserts the page at index and renumbers only the siblings that moved
function placeAmong(siblings: PageMeta[], page: PageMeta, index: number | undefined): PageMeta[] {
  const list = [...siblings];
  const at =
    index === undefined || !Number.isFinite(index) ? list.length : clamp(Math.floor(index), 0, list.length);
  list.splice(at, 0, page);
  const updated: PageMeta[] = [];
  list.forEach((item, position) => {
    if (item === page) updated.push({ ...page, order: position });
    else if (item.order !== position) updated.push({ ...item, order: position });
  });
  return updated;
}

// a base shows pages and holds none, so what is put in it goes right after it
function besideBase(
  state: WorkspaceState,
  parentId: PageId | null,
  index: number | undefined,
  moving?: PageId,
): { parentId: PageId | null; index: number | undefined } {
  const base = parentId === null ? undefined : state.pages[parentId];
  if (base?.kind !== 'base') return { parentId, index };
  const siblings = childrenOf(state.pages, base.parentId).filter((page) => page.id !== moving);
  const at = siblings.findIndex((page) => page.id === base.id);
  return { parentId: base.parentId, index: at === -1 ? undefined : at + 1 };
}

function checkParent(state: WorkspaceState, parentId: PageId | null): Result<null> {
  if (parentId === null) return ok(null);
  if (!state.pages[parentId]) return fail('The parent page does not exist.');
  if (isEffectivelyTrashed(state.pages, parentId))
    return fail('Pages cannot be added inside a page in the trash.');
  return ok(null);
}

function requirePage(state: WorkspaceState, id: PageId): Result<PageMeta> {
  const page = typeof id === 'string' ? state.pages[id] : undefined;
  return page ? ok(page) : fail('That page no longer exists.');
}

function parentDatabase(state: WorkspaceState, page: PageMeta): DatabaseDef | null {
  const parent = page.parentId ? state.pages[page.parentId] : undefined;
  return parent?.kind === 'database' && !isSourceOf(parent.database, page.id)
    ? (parent.database ?? null)
    : null;
}

// gives the rows among ids the unique ids they need, see core/uniqueId, adding the rows and databases that
// change to what the command changed
function withUniqueIds(
  result: Result<Applied>,
  ids: PageId[],
  fresh: (id: PageId) => boolean = () => false,
): Result<Applied> {
  if (!result.ok) return result;
  const { state, changes } = result.value;
  const updated = assignUniqueIds(state.pages, ids, fresh);
  if (updated.length === 0) return result;
  const pages = { ...state.pages };
  for (const page of updated) {
    pages[page.id] = page;
    changes.pages.add(page.id);
  }
  return ok({ state: { pages, docs: state.docs }, changes });
}

function updatePage(state: WorkspaceState, page: PageMeta): Result<Applied> {
  return ok(withChanges(state, { pages: [page] }));
}

function sameValues(a: Record<string, PropValue>, b: Record<string, PropValue>): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && JSON.stringify(a[key]) === JSON.stringify(b[key]))
  );
}

function unchanged(state: WorkspaceState): Result<Applied> {
  return ok({ state, changes: emptyChanges() });
}

function withChanges(state: WorkspaceState, update: { pages: PageMeta[] }): Applied {
  const pages = { ...state.pages };
  const changes = emptyChanges();
  for (const page of update.pages) {
    pages[page.id] = page;
    changes.pages.add(page.id);
  }
  return { state: { pages, docs: state.docs }, changes };
}

function setDocs(applied: Applied, docs: Record<PageId, DocNode>): Result<Applied> {
  const next = { ...applied.state.docs, ...docs };
  for (const id of Object.keys(docs)) applied.changes.docs.add(id);
  return ok({ state: { pages: applied.state.pages, docs: next }, changes: applied.changes });
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const result = tags
    .map((tag) => (typeof tag === 'string' ? normalizeTag(tag) : null))
    .filter((tag): tag is string => tag !== null);
  return [...new Set(result)].slice(0, 100);
}

function validValue(value: unknown): value is PropValue {
  if (typeof value === 'string') return value.length <= 10_000;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  return Array.isArray(value) && value.length <= 200 && value.every((item) => typeof item === 'string');
}

export function normalizeTitle(title: unknown): string {
  if (typeof title !== 'string') return '';
  return title.replace(/[\r\n\t]+/g, ' ').slice(0, MAX_TITLE_LENGTH);
}

function normalizeIcon(icon: unknown): Result<string | null> {
  if (icon === null || icon === undefined || icon === '') return ok(null);
  if (typeof icon !== 'string' || [...icon].length > MAX_ICON_LENGTH) return fail('Invalid page icon.');
  return ok(icon);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
