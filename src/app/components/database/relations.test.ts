import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PropDef } from '../../../core/model';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { getState, run, setSession } from '../../workspace';
import { setValue } from './data';
import { makeTwoWay, stopTwoWay } from './relations';

let session: WorkspaceSession;
let vault: MemoryVault;

const table = { id: 'v1', name: 'Table', type: 'table' as const, filters: [], sorts: [], hidden: [] };
const view = { ...table, groupBy: null, dateProp: null };

beforeEach(async () => {
  let seq = 0;
  vault = new MemoryVault();
  const opened = await WorkspaceSession.open(new VaultRepository(vault, () => `id${++seq}`), { delayMs: 0 });
  if (!opened.ok) throw new Error(opened.error);
  session = opened.value;
  setSession(session);
  const next: PropDef = { id: 'next', name: 'Next', type: 'relation', options: [], relation: 'tasks' };
  const now = 1000;
  session.executeAll([
    {
      type: 'page.create',
      id: 'tasks',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      now,
      database: { properties: [next], views: [view] },
    },
    { type: 'page.create', id: 'draft', parentId: 'tasks', title: 'Draft', now },
    { type: 'page.create', id: 'plan', parentId: 'tasks', title: 'Plan', now },
    { type: 'page.create', id: 'ship', parentId: 'tasks', title: 'Ship', now },
  ]);
  setValue('draft', 'next', ['Plan']);
});

afterEach(() => {
  vi.useRealTimers();
});

const props = () => getState().pages.tasks!.database!.properties;
const value = (id: string, prop: string) => getState().pages[id]!.properties[prop] ?? null;

describe('relations of a database to itself', () => {
  it('make a separate property on the way back, filled and kept in step, like next and previous', () => {
    makeTwoWay('tasks', 'next', true);
    const back = props().find((prop) => prop.id !== 'next')!;
    expect(back).toMatchObject({ type: 'relation', relation: 'tasks', backProp: 'next' });
    expect(props().find((prop) => prop.id === 'next')!.backProp).toBe(back.id);
    expect(value('plan', back.id)).toEqual(['Draft']);
    setValue('plan', 'next', ['Ship']);
    expect(value('ship', back.id)).toEqual(['Plan']);
    // the next property itself is not made to link both ways
    expect(value('plan', 'next')).toEqual(['Ship']);
    expect(value('ship', 'next')).toBeNull();

    stopTwoWay('tasks', 'next');
    expect(props().every((prop) => prop.backProp === undefined)).toBe(true);
    expect(value('ship', back.id)).toEqual(['Plan']);
  });

  it('links both ways through one property when it is the same one', () => {
    makeTwoWay('tasks', 'next');
    expect(props()).toHaveLength(1);
    expect(value('plan', 'next')).toEqual(['Draft']);
  });
});

describe('a renamed row', () => {
  it('is renamed in the relations that name it as it is typed, and in their files', async () => {
    vi.useFakeTimers();
    for (const title of ['P', 'Pl', 'Plans']) run({ type: 'page.rename', id: 'plan', title, now: 2000 });
    // followed on every key typed, and still so once the typing stops
    expect(value('draft', 'next')).toEqual(['Plans']);
    vi.advanceTimersByTime(1300);
    expect(value('draft', 'next')).toEqual(['Plans']);
    vi.useRealTimers();
    await session.flush();
    const draft = vault.paths().find((path) => path.endsWith('Draft.md'))!;
    expect(vault.text(draft)).toContain('[[Plans]]');
  });

  it('is followed before another change to the relations, so a two-way pair stays the same', () => {
    vi.useFakeTimers();
    makeTwoWay('tasks', 'next', true);
    const back = props().find((prop) => prop.id !== 'next')!.id;
    run({ type: 'page.rename', id: 'plan', title: 'Plans', now: 2000 });
    // unlinked straight after the rename, before the rename was followed on its own
    setValue('plan', back, null);
    expect(value('draft', 'next')).toBeNull();
    expect(value('plan', back)).toBeNull();
  });
});
