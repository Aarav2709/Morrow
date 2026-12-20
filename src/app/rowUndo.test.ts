// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseDef } from '../core/model';
import { MemoryVault } from '../storage/memoryVault';
import { WorkspaceSession } from '../storage/session';
import { VaultRepository } from '../storage/vaultRepository';
import { createRow } from './components/database/data';
import { newId } from './platform/files';
import {
  clearPropertyHistory,
  getState,
  movePropertyHistory,
  run,
  runAll,
  setSession,
  stepProperties,
} from './workspace';

const database: DatabaseDef = {
  properties: [
    { id: 'pages', name: 'Pages', type: 'number', options: [] },
    { id: 'number', name: 'ID', type: 'uniqueId', options: [], prefix: 'BOOK' },
  ],
  views: [
    {
      id: 'v1',
      name: 'Table',
      type: 'table',
      filters: [],
      sorts: [],
      hidden: [],
      groupBy: null,
      dateProp: null,
    },
  ],
};
let vault: MemoryVault;
let session: WorkspaceSession;
const live = () =>
  Object.values(getState().pages)
    .filter((page) => page.parentId === 'db' && page.trashedAt === null)
    .map((page) => page.title);

describe('undoing rows added to a database', () => {
  beforeEach(async () => {
    vault = new MemoryVault();
    const opened = await WorkspaceSession.open(new VaultRepository(vault, newId), { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    session = opened.value;
    setSession(session);
    clearPropertyHistory();
    run({
      type: 'page.create',
      id: 'db',
      parentId: null,
      title: 'Books',
      kind: 'database',
      database,
      now: 1,
    });
  });

  it('takes rows away one at a time and brings them back', async () => {
    createRow('db');
    createRow('db', { pages: 12 });
    expect(live()).toHaveLength(2);
    expect(stepProperties('undo')).toBe(true);
    expect(live()).toHaveLength(1);
    expect(stepProperties('undo')).toBe(true);
    // rows nobody wrote in leave nothing behind, not in the trash and not in the vault
    expect(Object.keys(getState().pages)).toEqual(['db']);
    await session.queue.flush();
    expect([...vault.files.keys()].filter((path) => path.startsWith('Books/'))).toEqual([]);
    expect(stepProperties('undo')).toBe(false);
    expect(stepProperties('redo')).toBe(true);
    expect(stepProperties('redo')).toBe(true);
    expect(stepProperties('redo')).toBe(false);
    expect(Object.values(getState().pages).map((page) => page.properties.pages)).toEqual([
      undefined,
      undefined,
      12,
    ]);
  });

  it('keeps what was written in a row in the trash', () => {
    const id = createRow('db')!;
    run({ type: 'page.rename', id, title: 'Dune', now: 2 });
    expect(stepProperties('undo')).toBe(true);
    expect(live()).toEqual([]);
    expect(getState().pages[id]).toMatchObject({ title: 'Dune' });
    expect(getState().pages[id]!.trashedAt).not.toBeNull();
    const number = getState().pages[id]!.properties.number;
    expect(stepProperties('redo')).toBe(true);
    expect(live()).toEqual(['Dune']);
    expect(getState().pages[id]!.properties.number).toBe(number);
  });

  it('takes rows added at once back in one step, in order with other changes', () => {
    const first = createRow('db', {}, 'Dune')!;
    run({ type: 'page.setProperties', id: first, values: { pages: 412 }, now: 2 });
    runAll(
      ['Emma', 'Ulysses'].map((title, index) => ({
        type: 'page.create',
        id: `r${index}`,
        parentId: 'db',
        title,
        now: 3,
      })),
    );
    run({ type: 'page.duplicate', id: first, newId: 'copy', now: 4 });
    expect(live()).toHaveLength(4);
    stepProperties('undo');
    expect(live().sort()).toEqual(['Dune', 'Emma', 'Ulysses']);
    stepProperties('undo');
    expect(live()).toEqual(['Dune']);
    stepProperties('undo');
    expect(getState().pages[first]!.properties.pages).toBeUndefined();
    stepProperties('undo');
    expect(live()).toEqual([]);
  });

  it('skips rows that are gone already and leaves pages outside databases alone', () => {
    run({ type: 'page.create', id: 'note', parentId: null, title: 'Note', now: 2 });
    createRow('db', {}, 'Dune');
    const second = createRow('db', {}, 'Emma')!;
    run({ type: 'page.trash', id: second, now: 3 });
    expect(stepProperties('undo')).toBe(true);
    expect(live()).toEqual([]);
    expect(stepProperties('undo')).toBe(false);
    expect(getState().pages.note!.trashedAt).toBeNull();
  });

  it('can take a row back after it was opened, but not changes made to values before', () => {
    movePropertyHistory('db');
    const row = createRow('db')!;
    run({ type: 'page.setProperties', id: row, values: { pages: 3 }, now: 2 });
    movePropertyHistory(row);
    expect(stepProperties('undo')).toBe(false);
    run({ type: 'page.setProperties', id: row, values: { pages: 4 }, now: 3 });
    movePropertyHistory('db');
    expect(stepProperties('undo')).toBe(true);
    expect(getState().pages[row]).toMatchObject({ properties: { pages: 4 } });
    expect(getState().pages[row]!.trashedAt).not.toBeNull();
    clearPropertyHistory();
    expect(stepProperties('undo')).toBe(false);
  });
});
