// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryVault } from '../storage/memoryVault';
import { WorkspaceSession } from '../storage/session';
import { VaultRepository } from '../storage/vaultRepository';
import { createPage } from './operations';
import { newId } from './platform/files';
import { setPreferences } from './platform/preferences';
import { getState, run, setSession } from './workspace';

const parentOf = (id: string | null) => getState().pages[id!]!.parentId;

describe('where a new page goes', () => {
  beforeEach(async () => {
    const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), newId), { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    setSession(opened.value);
    run({ type: 'page.create', id: 'inbox', parentId: null, title: 'Inbox', kind: 'folder', now: 1 });
    run({ type: 'page.create', id: 'work', parentId: null, title: 'Work', now: 1 });
    setPreferences({ newPagesIn: null });
  });

  it('is the top level until a place is picked', () => {
    expect(parentOf(createPage({ open: false }))).toBeNull();
    setPreferences({ newPagesIn: 'inbox' });
    expect(parentOf(createPage({ open: false }))).toBe('inbox');
    expect(parentOf(createPage({ open: false, kind: 'canvas' }))).toBe('inbox');
  });

  it('is where it was asked for, whatever is picked', () => {
    setPreferences({ newPagesIn: 'inbox' });
    expect(parentOf(createPage({ open: false, parentId: 'work' }))).toBe('work');
    expect(parentOf(createPage({ open: false, parentId: null }))).toBeNull();
  });

  it('is the top level for a folder and once the place is gone', () => {
    setPreferences({ newPagesIn: 'inbox' });
    expect(parentOf(createPage({ open: false, kind: 'folder' }))).toBeNull();
    run({ type: 'page.setArchived', id: 'inbox', now: 2 });
    expect(parentOf(createPage({ open: false }))).toBeNull();
    setPreferences({ newPagesIn: 'never was' });
    expect(parentOf(createPage({ open: false }))).toBeNull();
  });
});
