import { useSyncExternalStore } from 'react';
import type { Command } from '../core/commands';
import { automationEffects } from '../core/automations';
import { backRelationUpdates, relationRenameUpdates, renamedRelationUpdates } from '../core/backRelations';
import type { RenamedLinks } from '../core/backRelations';
import { dateKey } from '../core/daily';
import { duplicateRow, relatedPages, setRelatedLookup } from '../core/database';
import { renamedTemplateLinks } from '../core/templates';
import { displayTitle } from '../core/model';
import type { PageId, PageMeta, PropValue, WorkspaceState } from '../core/model';
import type { Result } from '../core/result';
import type { SaveStatus } from '../storage/saveQueue';
import type { WorkspaceSession } from '../storage/session';
import { newId } from './platform/files';
import { toast } from './ui';
import { t } from './i18n';

let session: WorkspaceSession | null = null;

export function setSession(next: WorkspaceSession): void {
  session = next;
  // a rename still waiting in the workspace open before belongs to it, not to this one
  for (const pending of renames.values()) clearTimeout(pending.timer);
  renames.clear();
  // rollups find a relation's rows in the workspace open now
  setRelatedLookup((titles, databaseId) => relatedPages(next.getState(), titles, databaseId));
}

export function getSession(): WorkspaceSession {
  if (!session) throw new Error('Workspace is not open yet.');
  return session;
}

export function getState(): WorkspaceState {
  return getSession().getState();
}

// runs a command and tells the user when it is refused
export function run(command: Command): Result<WorkspaceState> {
  return runAll([command]);
}

export function runAll(commands: Command[]): Result<WorkspaceState> {
  // anything other than more typing in a title means the typing is done, a rename still waiting is followed
  // first so the links this change makes or breaks name the page as it is called now
  if (commands.some((command) => command.type !== 'page.rename')) followPendingRenames();
  const before = propertySnapshots(commands);
  const prior = getState();
  const result =
    commands.length === 1 ? getSession().execute(commands[0]!) : getSession().executeAll(commands);
  if (!result.ok) toast(result.error, { tone: 'error' });
  else {
    if (before) recordProperties(before);
    syncBackRelations(prior, commands);
    syncRenames(prior, commands);
    runAutomations(prior, commands);
    followRenames(prior, commands);
    checkNames(commands);
  }
  return result;
}

// a database that wants each name once warns when a row is given one another row has. a title is renamed on
// every key typed, so the warning waits until the typing stops
const nameChecks = new Map<PageId, ReturnType<typeof setTimeout>>();
function checkNames(commands: Command[]): void {
  for (const command of commands) {
    if (command.type !== 'page.rename' && command.type !== 'page.create' && command.type !== 'page.move')
      continue;
    const id = command.id;
    clearTimeout(nameChecks.get(id));
    nameChecks.set(
      id,
      setTimeout(() => {
        nameChecks.delete(id);
        const state = getState();
        const other = duplicateRow(state, id);
        const database = state.pages[id]?.parentId ? state.pages[state.pages[id]!.parentId!] : undefined;
        if (other && database)
          toast(
            t('toasts.duplicateRowName', { name: displayTitle(other), database: displayTitle(database) }),
            {
              tone: 'error',
            },
          );
      }, 1200),
    );
  }
}

// relations name pages by title, so a renamed page is renamed in the relations that link to it. a title is
// renamed on every key typed, so this waits until the typing stops, from the title it had before it started
const renames = new Map<PageId, { from: string; timer: ReturnType<typeof setTimeout> }>();
function followRenames(prior: WorkspaceState, commands: Command[]): void {
  for (const command of commands) {
    if (command.type !== 'page.rename') continue;
    const id = command.id;
    const pending = renames.get(id);
    clearTimeout(pending?.timer);
    const from = pending?.from ?? prior.pages[id]?.title ?? '';
    renames.set(id, { from, timer: setTimeout(() => followRename(id), 1200) });
  }
}

function followRename(id: PageId): void {
  const pending = renames.get(id);
  if (!pending) return;
  clearTimeout(pending.timer);
  renames.delete(id);
  if (!session) return;
  const renamed = [{ id, from: pending.from }];
  const updates = renamedRelationUpdates(getState(), renamed);
  // templates name their database by its path, so they keep finding it under its new name
  const links = renamedTemplateLinks(getState(), renamed);
  if (!updates.length && !links.length) return;
  const now = Date.now();
  getSession().executeAll([
    ...updates.map(({ id: rowId, values }): Command => ({
      type: 'page.setProperties',
      id: rowId,
      values,
      now,
    })),
    ...links.map(({ id: templateId, extra }): Command => ({
      type: 'page.setFields',
      id: templateId,
      extra,
      now,
    })),
  ]);
}

function followPendingRenames(): void {
  for (const id of [...renames.keys()]) followRename(id);
}

// a row linked or unlinked through a two-way relation is linked or unlinked on the other side too. these
// changes go straight to the session, so they don't set off the same again
function syncBackRelations(prior: WorkspaceState, commands: Command[]): void {
  const ids = commands.flatMap((command) =>
    command.type === 'page.setProperties' ||
    command.type === 'page.setFields' ||
    command.type === 'page.create'
      ? [command.id]
      : [],
  );
  if (!ids.length) return;
  const updates = backRelationUpdates(prior, getState(), ids);
  if (!updates.length) return;
  const now = Date.now();
  getSession().executeAll(updates.map(({ id, values }) => ({ type: 'page.setProperties', id, values, now })));
}

// a renamed row keeps the links relations have to it, which name it by its title. like the two-way relations
// these go straight to the session. a title is renamed on every key typed, so the links each rename wrote are
// kept to be renamed again by the next, even when a name typed on the way was another row's, such as Untitled
// while the old name is wiped out before the new one is typed
const renamedLinks = new Map<PageId, RenamedLinks>();
const MAX_RENAMED = 50;
function syncRenames(prior: WorkspaceState, commands: Command[]): void {
  const ids = new Set(commands.flatMap((command) => (command.type === 'page.rename' ? [command.id] : [])));
  for (const id of ids) {
    const updates = relationRenameUpdates(prior, getState(), [id], renamedLinks);
    renamedLinks.delete(id);
    if (!updates.length) continue;
    const now = Date.now();
    const result = getSession().executeAll(
      updates.map(({ id: rowId, values }) => ({ type: 'page.setProperties', id: rowId, values, now })),
    );
    if (!result.ok) continue;
    renamedLinks.set(id, {
      title: displayTitle(getState().pages[id]),
      links: updates.flatMap(({ id: rowId, values }) =>
        Object.keys(values).map((prop) => ({ id: rowId, prop })),
      ),
    });
    if (renamedLinks.size > MAX_RENAMED) renamedLinks.delete(renamedLinks.keys().next().value!);
  }
}

// rows added or whose properties a command changed set off their database's automations, whose actions set
// properties, add pages and edit pages, maybe in other databases. what they change can set off automations of
// its own, a few rounds deep, each automation once a row and never on what it did itself, so two that set each
// other off stop
const AUTOMATION_ROUNDS = 3;
function runAutomations(
  prior: WorkspaceState,
  commands: Command[],
  round = 0,
  fired = new Set<string>(),
  made = new Map<PageId, Set<string>>(),
): void {
  const rows = new Map<PageId, Record<string, PropValue> | null>();
  for (const command of commands)
    if (
      command.type === 'page.setProperties' ||
      command.type === 'page.setFields' ||
      command.type === 'page.create'
    )
      rows.set(command.id, prior.pages[command.id]?.properties ?? null);
  if (!rows.size) return;
  const today = dateKey(new Date());
  const start = getState();
  const done: Command[] = [];
  for (const [id, before] of rows) {
    // each row's automations see what the ones before them did. a row changed by hand sets off every automation
    // it should, even one that changed it a moment ago through another row
    if (round === 0) made.delete(id);
    const effects = automationEffects(getState(), id, before, {
      today,
      now: Date.now(),
      newId,
      fired,
      made,
    });
    if (!effects.length) continue;
    const result = getSession().executeAll(effects);
    if (!result.ok) toast(result.error, { tone: 'error' });
    else done.push(...effects);
  }
  if (!done.length) return;
  // a relation an automation set is two-way like one set by hand
  syncBackRelations(start, done);
  if (round + 1 < AUTOMATION_ROUNDS) runAutomations(start, done, round + 1, fired, made);
}

// property values and types live outside a page's text, so the editor's undo never sees them. ctrl+z away
// from the text steps back through them here, a type change and the values it converted as one step
const PROPERTY_COMMANDS = new Set<Command['type']>(['database.set', 'page.setProperties', 'page.setFields']);
const MAX_PROPERTY_STEPS = 100;
type Snapshot = Array<{
  id: PageId;
  database: PageMeta['database'];
  properties: PageMeta['properties'];
  extra: PageMeta['extra'];
}>;
let undoStack: Array<{ before: Snapshot; after: Snapshot }> = [];
let redoStack: Array<{ before: Snapshot; after: Snapshot }> = [];
let replaying = false;
let recorded = 0;

function snapshot(ids: PageId[]): Snapshot {
  const pages = getState().pages;
  return ids.flatMap((id) => {
    const page = pages[id];
    return page ? [{ id, database: page.database, properties: page.properties, extra: page.extra }] : [];
  });
}

function propertySnapshots(commands: Command[]): Snapshot | null {
  if (replaying || !session) return null;
  const ids = commands
    .filter((command) => PROPERTY_COMMANDS.has(command.type))
    .map((command) => ('id' in command ? command.id : null));
  return ids.length > 0 ? snapshot([...new Set(ids.filter((id): id is PageId => id !== null))]) : null;
}

function recordProperties(before: Snapshot): void {
  const after = snapshot(before.map((page) => page.id));
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  undoStack = [...undoStack, { before, after }].slice(-MAX_PROPERTY_STEPS);
  redoStack = [];
  recorded += 1;
}

// how many property changes have been recorded, so a field can tell whether its own change was one
export function propertyChangeCount(): number {
  return recorded;
}

export function clearPropertyHistory(): void {
  undoStack = [];
  redoStack = [];
}

// puts the properties back as they were before the last change, false when there is nothing to undo
export function stepProperties(direction: 'undo' | 'redo'): boolean {
  const [from, to] = direction === 'undo' ? [undoStack, redoStack] : [redoStack, undoStack];
  const step = from.pop();
  if (!step) return false;
  const target = direction === 'undo' ? step.before : step.after;
  const pages = getState().pages;
  const commands: Command[] = target.flatMap(({ id, database, properties, extra }): Command[] => {
    const page = pages[id];
    if (!page) return [];
    const now = Date.now();
    return [
      ...(page.kind === 'database' && database ? [{ type: 'database.set' as const, id, database, now }] : []),
      { type: 'page.setFields' as const, id, properties, extra, now },
    ];
  });
  replaying = true;
  try {
    const result = getSession().executeAll(commands);
    if (!result.ok) {
      toast(result.error, { tone: 'error' });
      return true;
    }
  } finally {
    replaying = false;
  }
  to.push(step);
  return true;
}

export function useWorkspace(): WorkspaceState {
  const current = getSession();
  return useSyncExternalStore(current.subscribe, current.getState);
}

export function useSaveStatus(): SaveStatus {
  const queue = getSession().queue;
  return useSyncExternalStore(
    (listener) => queue.subscribe(listener),
    () => queue.status,
  );
}
