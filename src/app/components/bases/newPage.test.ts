// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { baseDoc, baseText } from '../../../core/bases/page';
import { Base } from '../../../core/bases/run';
import { Vault } from '../../../core/bases/vault';
import type { PageMeta } from '../../../core/model';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { newId } from '../../platform/files';
import {
  clearPropertyHistory,
  getSession,
  getState,
  recordElsewhere,
  run,
  setSession,
  stepProperties,
} from '../../workspace';
import { fittingOf, newPageIn } from './newPage';

const open = async (files: Record<string, string>) => {
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(files), newId), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  setSession(opened.value);
  clearPropertyHistory();
};
const titled = (title: string) => Object.values(getState().pages).find((page) => page.title === title)!;
const vaultNow = () => new Vault(getState(), { pathOf: (id) => getSession().pathOf(id) });

// what New makes in the first view of a base, in one of its groups when a value is given for that
function made(source: string, self: string | null = null, value?: string): PageMeta {
  const before = new Set(Object.keys(getState().pages));
  const vault = vaultNow();
  const base = new Base(source, vault, { self });
  const view = base.view(0);
  const group = value === undefined ? undefined : { key: value, value, rows: [] };
  newPageIn(base, view, vault, self, group);
  const page = Object.values(getState().pages).find((item) => !before.has(item.id) && item.kind === 'page')!;
  // whatever it is given, it has to be in the view afterwards
  expect(new Base(source, vaultNow(), { self }).view(0).rows.map((row) => row.pageId)).toContain(page.id);
  return page;
}

describe('a new page made in a view of a base', () => {
  beforeEach(async () => {
    await open({
      'Reading.md': '# Reading\n',
      'Reading/Emma.md': '---\nauthor: "[[Jane Austen]]"\nstatus: done\ngenres:\n  - novel\n---\nx\n',
      'Jane Austen.md': 'y\n',
    });
  });

  it('is in the folder and has the tags and values the filters ask for', () => {
    const page = made(`filters:
  and:
    - file.inFolder("Reading")
    - file.hasTag("book")
views:
  - type: table
    name: To read
    filters:
      and:
        - status == "to read"
        - genres.contains("essay")
        - pages != 3
`);
    expect(page.parentId).toBe(titled('Reading').id);
    expect(page.tags).toEqual(['book']);
    expect(page.extra).toEqual({ status: 'to read', genres: ['essay'] });
  });

  it('makes the folder when it is not there yet', () => {
    const page = made('filters: file.folder == "Reading/Later"\n');
    const later = getState().pages[page.parentId!]!;
    expect([later.title, later.kind, later.parentId]).toEqual(['Later', 'folder', titled('Reading').id]);
  });

  it('has what the cards of its column have in common', () => {
    const source = 'views:\n  - type: kanban\n    name: Board\n    groupBy:\n      property: status\n';
    expect(made(source, null, 'done').extra).toEqual({ status: 'done' });
  });

  it('links to the page the base is on when that is asked for', () => {
    const self = titled('Jane Austen').id;
    expect(made('filters: author == this\n', self).extra).toEqual({ author: '[[Jane Austen]]' });
  });

  it('is not offered among pictures', () => {
    const vault = vaultNow();
    const files = (source: string) => {
      const base = new Base(source, vault);
      return fittingOf(base, base.view(0), vault, null).files;
    };
    expect(files('filters: file.ext == "png"\n')).toBe(true);
    expect(files('filters: file.inFolder("Reading")\n')).toBe(false);
  });
});

describe('undoing a change to a base', () => {
  it('goes back to the text it had, and forward again', async () => {
    await open({ 'Books.base': 'views:\n  - type: table\n    name: All\n' });
    const { id } = titled('Books');
    const text = () => baseText(getState().docs[id]);
    const change = (source: string) =>
      run({ type: 'page.setDoc', id, doc: baseDoc(source), now: Date.now() });
    const before = text();
    change('views:\n  - type: cards\n    name: All\n');
    change('views:\n  - type: list\n    name: All\n');
    expect(stepProperties('undo')).toBe(true);
    expect(text()).toContain('type: cards');
    expect(stepProperties('undo')).toBe(true);
    expect(text()).toBe(before);
    expect(stepProperties('undo')).toBe(false);
    expect(stepProperties('redo')).toBe(true);
    expect(text()).toContain('type: cards');
  });

  it('asks where the change is kept when that is in the text of a page', async () => {
    await open({ 'Books.base': 'views:\n  - type: table\n    name: All\n' });
    let text = 'new';
    const swap = (from: string, to: string) => () => {
      if (text !== from) return false;
      text = to;
      return true;
    };
    recordElsewhere({ undo: swap('new', 'old'), redo: swap('old', 'new') });
    expect(stepProperties('undo')).toBe(true);
    expect(text).toBe('old');
    expect(stepProperties('redo')).toBe(true);
    expect(text).toBe('new');
    // written over since, there is nothing to go back to
    text = 'other';
    expect(stepProperties('undo')).toBe(false);
    expect(text).toBe('other');
  });
});
