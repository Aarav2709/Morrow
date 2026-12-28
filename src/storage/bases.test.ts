import { describe, expect, it } from 'vitest';
import { baseDoc, baseText } from '../core/bases/page';
import { canvasFromDoc } from '../core/canvas';
import type { Command } from '../core/commands';
import type { DocNode, PageId } from '../core/model';
import { resolveLinkTarget } from '../core/search';
import { MemoryVault } from './memoryVault';
import { WorkspaceSession } from './session';
import { VaultRepository } from './vaultRepository';

let counter = 0;
const newId = () => `id${++counter}`;

// comments, odd spacing and a key nothing here knows, all of which have to stay
const BOOKS =
  '# my books\nfilters:\n  and:\n    - file.hasTag("book")   # only these\nviews:\n  - type: table\n    name: All\n    myPlugin: { a: 1 }\n';

const doc = (text: string): DocNode => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function open(vault: MemoryVault): Promise<WorkspaceSession> {
  const session = await WorkspaceSession.open(new VaultRepository(vault, newId), { delayMs: 0 });
  if (!session.ok) throw new Error(session.error);
  return session.value;
}

function idOf(session: WorkspaceSession, title: string, kind?: string): PageId {
  const page = Object.values(session.getState().pages).find(
    (candidate) => candidate.title === title && (!kind || candidate.kind === kind),
  );
  if (!page) throw new Error(`no page ${title}`);
  return page.id;
}

async function run(session: WorkspaceSession, command: Command): Promise<void> {
  const result = session.execute(command);
  if (!result.ok) throw new Error(result.error);
  await session.flush();
}

const linksOf = (session: WorkspaceSession, id: PageId): unknown[] => {
  const found: unknown[] = [];
  const visit = (node: DocNode) => {
    if (node.type === 'pageLink') found.push(node.attrs?.id);
    node.content?.forEach(visit);
  };
  visit(session.getState().docs[id]!);
  return found;
};

describe('base files', () => {
  it('open as pages of their own, beside a note and a folder of the same name', async () => {
    const files = {
      'Books.base': BOOKS,
      'Books.md': 'What I read\n',
      'Books/Dune.md': 'Sand\n',
      'Films/Films.base': 'views: []\n',
    };
    const vault = new MemoryVault(files);
    const session = await open(vault);
    await session.flush();
    const { pages, docs } = session.getState();
    const base = idOf(session, 'Books', 'base');
    expect(pages[base]).toMatchObject({ kind: 'base', title: 'Books', parentId: null });
    expect(baseText(docs[base])).toBe(BOOKS);
    expect(pages[idOf(session, 'Dune')]!.parentId).toBe(idOf(session, 'Books', 'page'));
    expect(pages[idOf(session, 'Films', 'base')]!.parentId).toBe(idOf(session, 'Films', 'folder'));
    // opening it writes nothing
    expect(vault.paths()).toEqual(Object.keys(files).sort());
    for (const [path, text] of Object.entries(files)) expect(vault.text(path)).toBe(text);
    // the same pages again the next time, once there is something to save
    await run(session, { type: 'page.setIcon', id: idOf(session, 'Dune'), icon: '🏜️', now: 5 });
    const again = await open(vault);
    expect(again.getState().pages[base]).toMatchObject({ kind: 'base', title: 'Books' });
  });

  it('keep the letters of a file and how its lines end', async () => {
    const windows = `\uFEFF${BOOKS.replace(/\n/g, '\r\n')}`;
    const vault = new MemoryVault({ 'Books.base': windows });
    const session = await open(vault);
    const id = idOf(session, 'Books');
    const text = baseText(session.getState().docs[id]);
    expect(text).toBe(BOOKS);
    // saved for another reason, its text is the same to the letter
    await run(session, { type: 'page.setDoc', id, doc: baseDoc(text), now: 5 });
    expect(vault.text('Books.base')).toBe(windows);
    await run(session, { type: 'page.setDoc', id, doc: baseDoc(text.replace('All', 'Every')), now: 6 });
    expect(vault.text('Books.base')).toBe(windows.replace('All', 'Every'));
  });

  it('are renamed, moved, trashed and deleted without touching the folder of that name', async () => {
    const vault = new MemoryVault({
      'Books.base': BOOKS,
      'Books/Dune.md': 'Sand\n',
      'Lists/Old.md': 'x\n',
    });
    const session = await open(vault);
    const id = idOf(session, 'Books', 'base');
    const lists = idOf(session, 'Lists');
    await run(session, { type: 'page.rename', id, title: 'Library', now: 5 });
    expect(vault.paths()).toEqual(['Books/Dune.md', 'Library.base', 'Lists/Old.md']);
    await run(session, { type: 'page.move', id, parentId: lists, index: 0 });
    expect(vault.paths()).toEqual(['Books/Dune.md', 'Lists/Library.base', 'Lists/Old.md']);
    await run(session, { type: 'page.trash', id, now: 6 });
    expect(vault.paths()).toEqual(['.trash/Library.base', 'Books/Dune.md', 'Lists/Old.md']);
    await run(session, { type: 'page.restore', id });
    expect(vault.paths()).toEqual(['Books/Dune.md', 'Lists/Library.base', 'Lists/Old.md']);
    expect(vault.text('Lists/Library.base')).toBe(BOOKS);
    await run(session, { type: 'page.trash', id, now: 7 });
    await run(session, { type: 'page.deleteForever', id });
    expect(vault.paths()).toEqual(['Books/Dune.md', 'Lists/Old.md']);
  });

  it('move along with the folder they are in', async () => {
    const vault = new MemoryVault({ 'Work.md': 'w\n', 'Work/Tasks.base': BOOKS, 'Work/Tasks.md': 't\n' });
    const session = await open(vault);
    await run(session, { type: 'page.rename', id: idOf(session, 'Work'), title: 'Job', now: 5 });
    expect(vault.paths()).toEqual(['Job.md', 'Job/Tasks.base', 'Job/Tasks.md']);
    expect(vault.text('Job/Tasks.base')).toBe(BOOKS);
  });

  it('get a number before their extension, and names can trade places', async () => {
    const vault = new MemoryVault({ 'One.base': 'views: [] # one\n', 'Two.base': 'views: [] # two\n' });
    const session = await open(vault);
    const one = idOf(session, 'One');
    const two = idOf(session, 'Two');
    session.execute({ type: 'page.rename', id: one, title: 'Two', now: 5 });
    session.execute({ type: 'page.rename', id: two, title: 'One', now: 5 });
    await session.flush();
    expect(vault.text('Two.base')).toBe('views: [] # one\n');
    expect(vault.text('One.base')).toBe('views: [] # two\n');
    await run(session, {
      type: 'page.create',
      id: 'three',
      parentId: null,
      title: 'One',
      kind: 'base',
      now: 6,
    });
    expect(vault.text('One 2.base')).toBe('');
    // its name stays when it is saved again
    await run(session, { type: 'page.setDoc', id: 'three', doc: baseDoc('views: []\n'), now: 7 });
    expect(vault.paths()).toEqual(['One 2.base', 'One.base', 'Two.base']);
    // a note that ends in .base in its title is a note, whose folder can't be where a base is
    await run(session, { type: 'page.create', id: 'note', parentId: null, title: 'Six.base', now: 8 });
    await run(session, { type: 'page.create', id: 'other', parentId: null, title: 'One.base', now: 8 });
    expect(vault.paths()).toEqual(['One 2.base', 'One.base', 'One.base 2.md', 'Six.base.md', 'Two.base']);
    const again = await open(vault);
    expect(again.getState().pages['note']).toMatchObject({ kind: 'page', title: 'Six.base' });
    expect(again.getState().pages['other']).toMatchObject({ kind: 'page', title: 'One.base' });
    expect(again.getState().pages['three']).toMatchObject({ kind: 'base', title: 'One 2' });
  });

  it('are found by links that name them with their extension', async () => {
    const vault = new MemoryVault({
      'Books.base': BOOKS,
      'Books.md': 'What I read\n',
      'Plan.canvas': '{"nodes":[],"edges":[]}',
      'Plan.md': 'A plan\n',
      'Notes/Links.md':
        '[[Books]] [[Books.base]] [[Books.base#All]] [the base](../Books.base) [[Plan.canvas]] [[Plan]] [[../Books.base]] ' +
        '[[Deep/Plan.canvas]] [[Deep/Plan]]\n',
      'Very/Deep/Plan.canvas': '{"nodes":[],"edges":[]}',
      'Very/Deep/Plan.md': 'Deep plan\n',
      'Map.canvas': JSON.stringify({
        nodes: [
          { id: 'a', type: 'file', file: 'Books.base', x: 0, y: 0, width: 200, height: 80 },
          { id: 'b', type: 'file', file: 'Books.md', x: 0, y: 0, width: 200, height: 80 },
        ],
        edges: [],
      }),
    });
    const session = await open(vault);
    const base = idOf(session, 'Books', 'base');
    const note = idOf(session, 'Books', 'page');
    const at = (path: string) =>
      Object.keys(session.getState().pages).find((id) => session.pathOf(id) === path);
    expect(linksOf(session, idOf(session, 'Links'))).toEqual([
      note,
      base,
      base,
      base,
      at('Plan.canvas'),
      at('Plan.md'),
      base,
      at('Very/Deep/Plan.canvas'),
      at('Very/Deep/Plan.md'),
    ]);
    const map = canvasFromDoc(session.getState().docs[idOf(session, 'Map')]!);
    expect(map.nodes.map((node) => 'pageId' in node && node.pageId)).toEqual([base, note]);
    const state = session.getState();
    expect(resolveLinkTarget(state, 'Books.base')).toBe(base);
    expect(resolveLinkTarget(state, 'Notes/Books')).not.toBe(null);
    expect(state.pages[resolveLinkTarget(state, 'Plan.canvas')!]!.kind).toBe('canvas');
    expect(resolveLinkTarget(state, 'Films.base')).toBe(null);
  });

  it('are named with their extension in links written here, which follow a new name', async () => {
    const vault = new MemoryVault({
      'Books.base': BOOKS,
      'Books.md': 'x\n',
      'Start.md': 'See [[Books.base]] and [[Books]]\n',
    });
    const session = await open(vault);
    await run(session, { type: 'page.rename', id: idOf(session, 'Books', 'base'), title: 'Library', now: 5 });
    expect(vault.paths()).toEqual(['Books.md', 'Library.base', 'Start.md']);
    expect(vault.text('Start.md')).toMatch(/^See \[\[Library\.base.*\]\] and \[\[Books\]\]\n$/);
  });

  it('take edits made in another app, and go when their file does', async () => {
    const vault = new MemoryVault({ 'Books.base': BOOKS, 'Books/Dune.md': 'Sand\n' });
    const session = await open(vault);
    const id = idOf(session, 'Books', 'base');
    vault.external({ 'Books.base': 'views: []\n', 'Books/New.base': BOOKS });
    expect(baseText(session.getState().docs[id])).toBe('views: []\n');
    const added = idOf(session, 'New');
    expect(session.getState().pages[added]).toMatchObject({
      kind: 'base',
      parentId: idOf(session, 'Books', 'folder'),
    });
    // renamed elsewhere, it is still the same page
    vault.external({ 'Books/New.base': null, 'Moved.base': BOOKS });
    expect(session.getState().pages[added]).toMatchObject({ title: 'Moved', kind: 'base', parentId: null });
    vault.external({ 'Moved.base': null });
    expect(session.getState().pages[added]).toBeUndefined();
    expect(session.getState().pages[idOf(session, 'Dune')]).toBeDefined();
  });

  it('keep both versions when one was changed here and elsewhere', async () => {
    const vault = new MemoryVault({ 'Books.base': BOOKS });
    const session = await open(vault);
    const id = idOf(session, 'Books');
    session.execute({ type: 'page.setDoc', id, doc: baseDoc('views: [] # mine\n'), now: 5 });
    vault.external({ 'Books.base': 'views: [] # theirs\n' });
    await session.flush();
    expect(vault.text('Books.base')).toBe('views: [] # mine\n');
    const history = await session.listSnapshots(id);
    expect(history.map((snapshot) => baseText(snapshot.doc))).toContain('views: [] # theirs\n');
  });

  it('keep their icon, and are called what their file is', async () => {
    const vault = new MemoryVault({ 'Books.base': BOOKS });
    const session = await open(vault);
    const id = idOf(session, 'Books');
    await run(session, { type: 'page.setIcon', id, icon: '📚', now: 5 });
    await run(session, { type: 'page.rename', id, title: 'Books: 2026', now: 6 });
    expect(session.getState().pages[id]!.title).toBe('Books 2026');
    expect(vault.text('Books 2026.base')).toBe(BOOKS);
    const again = await open(vault);
    expect(again.getState().pages[id]).toMatchObject({ title: 'Books 2026', icon: '📚' });
  });

  it('hold no pages, only what a base says', async () => {
    const vault = new MemoryVault({ 'Books.base': BOOKS, 'Lists/Films.base': BOOKS, 'Lists/Z.md': 'z\n' });
    const session = await open(vault);
    const books = idOf(session, 'Books');
    const films = idOf(session, 'Films');
    // words, a kind, or a password would leave a file that is no base any more
    for (const command of [
      { type: 'page.setDoc', id: books, doc: doc('Words'), now: 5 },
      { type: 'page.setKind', id: books, kind: 'page', now: 5 },
      { type: 'page.setKind', id: idOf(session, 'Z'), kind: 'base', now: 5 },
      { type: 'page.setEncrypted', id: books, encrypted: true, now: 5 },
      { type: 'page.create', id: 'bad', parentId: null, kind: 'base', doc: doc('Words'), now: 5 },
    ] as Command[])
      expect(session.execute(command).ok).toBe(false);
    // a page put in a base goes beside it
    await run(session, { type: 'page.create', id: 'dune', parentId: films, title: 'Dune', now: 5 });
    expect(vault.paths()).toContain('Lists/Dune.md');
    await run(session, { type: 'page.move', id: idOf(session, 'Z'), parentId: books, index: 0 });
    expect(vault.paths()).toEqual(['Books.base', 'Lists/Dune.md', 'Lists/Films.base', 'Z.md']);
    expect(vault.text('Books.base')).toBe(BOOKS);
  });

  it('are copied as what they are, a canvas too', async () => {
    const canvas = JSON.stringify({
      nodes: [{ id: 'a', type: 'text', text: 'hello', x: 0, y: 0, width: 200, height: 80 }],
      edges: [],
    });
    const vault = new MemoryVault({ 'Books.base': BOOKS, 'Board.canvas': canvas });
    const session = await open(vault);
    const copy = async (title: string) =>
      run(session, {
        type: 'page.duplicate',
        id: idOf(session, title),
        newId: `${title}-copy`,
        childIds: {},
        now: 5,
      } as Command);
    await copy('Books');
    await copy('Board');
    expect(vault.text('Books (copy).base')).toBe(BOOKS);
    expect(vault.text('Board (copy).canvas')).toContain('hello');
  });

  it('keep the cards of a canvas from being written over by words', async () => {
    const vault = new MemoryVault({ 'Board.canvas': '{"nodes":[],"edges":[]}' });
    const session = await open(vault);
    const id = idOf(session, 'Board');
    expect(session.execute({ type: 'page.setDoc', id, doc: doc('Words'), now: 5 }).ok).toBe(false);
    // one that is made with nothing on it is fine
    await run(session, {
      type: 'page.create',
      id: 'new',
      parentId: null,
      title: 'New',
      kind: 'canvas',
      now: 5,
    });
    expect(JSON.parse(vault.text('New.canvas')!)).toEqual({ nodes: [], edges: [] });
  });
});
