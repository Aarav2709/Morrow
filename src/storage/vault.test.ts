import { emptyDoc } from '../core/model';
import { describe, expect, it } from 'vitest';
import { canvasFromDoc } from '../core/canvas';
import type { Command } from '../core/commands';
import type { DocNode, PageId } from '../core/model';
import { sampleCommands } from '../core/sample';
import { childrenOf } from '../core/tree';
import { MemoryVault } from './memoryVault';
import { WorkspaceSession } from './session';
import { VaultRepository } from './vaultRepository';

let counter = 0;
const newId = () => `id${++counter}`;

const doc = (...texts: string[]): DocNode => ({
  type: 'doc',
  content: texts.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});

async function open(vault: MemoryVault): Promise<WorkspaceSession> {
  const session = await WorkspaceSession.open(new VaultRepository(vault, newId), { delayMs: 0 });
  if (!session.ok) throw new Error(session.error);
  return session.value;
}

function idOf(session: WorkspaceSession, title: string): PageId {
  const page = Object.values(session.getState().pages).find((candidate) => candidate.title === title);
  if (!page) throw new Error(`no page ${title}`);
  return page.id;
}

async function run(session: WorkspaceSession, command: Command): Promise<void> {
  const result = session.execute(command);
  if (!result.ok) throw new Error(result.error);
  await session.flush();
}

const OBSIDIAN = {
  'Welcome.md': '---\ntags: [start]\ncssclasses: wide\n---\n# Hello\n\nSee [[Projects/Garden|the garden]].\n',
  'Projects.md': 'All my projects.\n',
  'Projects/Garden.md': 'Back to [[Welcome]].\n\n* loose   formatting  kept\n',
  'Ideas/Loose idea.md': 'Just a thought with ![[pic.png]]\n',
  'attachments/pic.png': 'PNG',
  'Board.canvas': JSON.stringify({
    nodes: [
      { id: 'a', type: 'text', text: 'hello', x: 0, y: 0, width: 200, height: 80 },
      { id: 'b', type: 'file', file: 'Projects/Garden.md', x: 300, y: 0, width: 200, height: 80 },
    ],
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }],
  }),
  '.obsidian/app.json': '{}',
};

describe('folders', () => {
  it('are folders in the vault, without a note', async () => {
    const vault = new MemoryVault({
      'Recipes/Soup.md': 'Hot\n',
      'Books.md': '---\nkind: database\n---\n',
      'Books/Dune/Notes.md': 'x\n',
    });
    const session = await open(vault);
    const pages = () => session.getState().pages;
    expect(pages()[idOf(session, 'Recipes')]!.kind).toBe('folder');
    // a row of a database is a row
    expect(pages()[idOf(session, 'Dune')]!.kind).toBe('page');

    const now = Date.now();
    await run(session, {
      type: 'page.create',
      id: 'work',
      parentId: null,
      title: 'Work: 2026',
      kind: 'folder',
      now,
    });
    expect(pages()['work']).toMatchObject({ kind: 'folder', title: 'Work 2026' });
    expect(vault.dirs.has('Work 2026')).toBe(true);
    expect(vault.paths()).not.toContain('Work 2026.md');

    await run(session, { type: 'page.create', id: 'plan', parentId: 'work', title: 'Plan', now });
    await run(session, { type: 'page.rename', id: 'work', title: 'Job', now });
    expect(vault.paths()).toContain('Job/Plan.md');
    expect(vault.paths()).not.toContain('Job.md');

    // icons are kept beside the folder, and all of it is there the next time
    await run(session, { type: 'page.setIcon', id: 'work', icon: '💼', now });
    const again = await open(vault);
    expect(again.getState().pages['work']).toMatchObject({ kind: 'folder', title: 'Job', icon: '💼' });
  });

  it.each(['page', 'database'] as const)(
    'preserves a %s on the next unrelated trash operation',
    async (kind) => {
      const vault = new MemoryVault({ 'Archive/Old.md': 'Keep in trash\n' });
      const session = await open(vault);
      const note = kind === 'page' ? 'Four hours\n' : '---\nkind: database\n---\n';
      vault.external({ 'Plan/Subject.md': 'Study\n', 'Plan.md': note });
      const id = idOf(session, 'Plan');
      await run(session, { type: 'page.trash', id: idOf(session, 'Archive'), now: 99 });
      expect(vault.text('.trash/Archive/Old.md')).toBe('Keep in trash\n');
      expect(vault.trashed).toEqual([]);
      expect(vault.text('Plan.md')).toBe(note);
      expect(vault.text('Plan/Subject.md')).toBe('Study\n');
      const reopened = await open(vault);
      expect(reopened.getState().pages[id]?.kind).toBe(kind);
      expect(reopened.getState().pages[idOf(reopened, 'Subject')]?.parentId).toBe(id);
    },
  );

  it('keeps an external edit that arrives while an empty page is becoming a folder', async () => {
    const vault = new MemoryVault({ 'Plan.md': '' });
    const session = await open(vault);
    const id = idOf(session, 'Plan');
    expect(session.execute({ type: 'page.setKind', id, kind: 'folder', now: 99 }).ok).toBe(true);
    vault.files.set('Plan.md', 'Updated elsewhere\n');
    expect(await session.flush()).toBe(false);
    expect(vault.trashed).toEqual([]);
    expect(vault.text('Plan.md')).toBe('Updated elsewhere\n');
  });

  it('become a page once something is written on them, and an empty page a folder', async () => {
    const vault = new MemoryVault({ 'Recipes/Soup.md': 'Hot\n' });
    const session = await open(vault);
    const id = idOf(session, 'Recipes');
    const now = Date.now();
    const kind = () => session.getState().pages[id]!.kind;
    await run(session, { type: 'page.setDoc', id, doc: doc('For winter'), now });
    expect(kind()).toBe('page');
    expect(vault.text('Recipes.md')).toContain('For winter');
    expect(session.execute({ type: 'page.setKind', id, kind: 'folder', now }).ok).toBe(false);
    await run(session, { type: 'page.setDoc', id, doc: emptyDoc(), now });
    await run(session, { type: 'page.setKind', id, kind: 'folder', now });
    expect(vault.paths()).toEqual(['Recipes/Soup.md']);
    await run(session, { type: 'page.setKind', id, kind: 'page', now });
    expect(vault.paths()).toContain('Recipes.md');
    await run(session, { type: 'page.setKind', id, kind: 'folder', now });
    await run(session, { type: 'page.setTags', id, tags: ['food'], now });
    expect(kind()).toBe('page');
    expect(vault.text('Recipes.md')).toContain('food');
  });
});

describe('files whose names are not their titles', () => {
  // the letter é, and an e with an accent after it, the way a mac may spell a file's name
  const nfc = 'Caf\u00e9';
  const nfd = 'Cafe\u0301';

  it('opens a note whose name spells its accents another way than its title', async () => {
    const files = {
      [`${nfd}.md`]: `---\ntitle: ${nfc}\n---\nHello\n`,
      [`${nfd}/Menu.md`]: 'Coffee\n',
      'Links.md': `See [[${nfc}]].\n`,
    };
    const vault = new MemoryVault(files);
    const session = await open(vault);
    await session.flush();
    expect(vault.paths()).toEqual(Object.keys(files).sort());
    for (const [path, text] of Object.entries(files)) expect(vault.text(path)).toBe(text);
    expect(session.getState().pages[idOf(session, 'Menu')]!.parentId).toBe(idOf(session, nfc));
    // editing one keeps its name too
    await run(session, { type: 'page.setDoc', id: idOf(session, nfc), doc: doc('Bye'), now: Date.now() });
    expect(vault.paths()).toEqual(Object.keys(files).sort());
    expect(vault.text(`${nfd}.md`)).toContain('Bye');
  });

  it('keeps both of two files that only spell a name another way', async () => {
    const vault = new MemoryVault({ [`${nfc}.md`]: 'One\n', [`${nfd}.md`]: 'Two\n' });
    const session = await open(vault);
    await session.flush();
    expect(vault.text(`${nfc}.md`)).toBe('One\n');
    expect(vault.text(`${nfd}.md`)).toBe('Two\n');
  });

  it('leaves the names other apps gave until the title is changed here', async () => {
    const vault = new MemoryVault({
      'Clips/apnews.md': '---\ntitle: "Storms | AP News"\n---\nWords\n',
      'Clips/Storms AP News.md': '---\ntitle: apnews\n---\nOther words\n',
      'Archive.md': 'Old things\n',
    });
    const before = vault.paths();
    const session = await open(vault);
    await session.flush();
    expect(vault.paths()).toEqual(before);
    const clip = idOf(session, 'Storms | AP News');
    await run(session, { type: 'page.setDoc', id: clip, doc: doc('New words'), now: Date.now() });
    expect(vault.paths()).toEqual(before);
    // the name goes along to another folder
    await run(session, { type: 'page.move', id: clip, parentId: idOf(session, 'Archive'), index: 0 });
    expect(vault.paths()).toContain('Archive/apnews.md');
    await run(session, { type: 'page.rename', id: clip, title: 'Weather', now: Date.now() });
    expect(vault.paths()).toContain('Archive/Weather.md');
    expect(vault.text('Clips/Storms AP News.md')).toContain('Other words');
  });
});

describe('opening a folder of markdown files', () => {
  it('reads pages, folders, links, images and canvases', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const state = session.getState();
    const titles = Object.values(state.pages)
      .map((page) => page.title)
      .sort();
    expect(titles).toEqual(['Board', 'Garden', 'Ideas', 'Loose idea', 'Projects', 'Welcome']);
    const garden = idOf(session, 'Garden');
    expect(state.pages[garden]!.parentId).toBe(idOf(session, 'Projects'));
    expect(state.pages[idOf(session, 'Loose idea')]!.parentId).toBe(idOf(session, 'Ideas'));
    expect(state.pages[idOf(session, 'Welcome')]!.tags).toEqual(['start']);
    const link = state.docs[idOf(session, 'Welcome')]!.content![1]!.content![1]!;
    expect(link.attrs).toMatchObject({ id: garden, alias: 'the garden' });
    const image = state.docs[idOf(session, 'Loose idea')]!.content!.find((node) => node.type === 'image');
    expect(image?.attrs?.fileId).toBe('attachments/pic.png');
    const board = canvasFromDoc(state.docs[idOf(session, 'Board')]);
    expect(board.nodes[1]).toMatchObject({ type: 'page', pageId: garden });
    expect(session.firstRun).toBe(false);
    await session.close();
  });

  it('only rewrites the file that was edited and keeps unknown properties', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const welcome = idOf(session, 'Welcome');
    await run(session, { type: 'page.setDoc', id: welcome, doc: doc('Rewritten'), now: 5 });
    expect(vault.text('Welcome.md')).toBe('---\ntags: [start]\ncssclasses: wide\n---\nRewritten\n');
    expect(vault.text('Projects/Garden.md')).toBe(OBSIDIAN['Projects/Garden.md']);
    expect(vault.text('Board.canvas')).toBe(OBSIDIAN['Board.canvas']);
    await session.close();
  });

  it('keeps what a file has under a name Morrow uses for something else', async () => {
    const head = '---\ncover: https://a.example/dune.jpg\nkind: film\ntitle: 1984\ntags:\nrating: 5\n---\n';
    const vault = new MemoryVault({ 'Dune.md': `${head}One\n` });
    const session = await open(vault);
    const id = idOf(session, 'Dune');
    expect(session.getState().pages[id]!.cover).toBeNull();
    await run(session, { type: 'page.setDoc', id, doc: doc('Two'), now: 5 });
    expect(vault.text('Dune.md')).toBe(`${head}Two\n`);
    // a value of Morrow's own takes its place, and does not bring it back when that is taken off again
    await run(session, { type: 'page.setCover', id, cover: 'gradient-3', now: 6 });
    expect(vault.text('Dune.md')).toContain('cover: gradient-3\nkind: film\ntitle: 1984\n');
    await run(session, { type: 'page.setCover', id, cover: null, now: 7 });
    expect(vault.text('Dune.md')).not.toContain('cover');
    expect(vault.text('Dune.md')).toContain('kind: film\n');
    await session.close();
  });

  it('changes only the frontmatter when only an icon or tags change', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const welcome = idOf(session, 'Welcome');
    await run(session, { type: 'page.setIcon', id: welcome, icon: '📝', now: 5 });
    await run(session, { type: 'page.setTags', id: welcome, tags: ['start', 'new'], now: 6 });
    const text = vault.text('Welcome.md')!;
    expect(text.slice(text.indexOf('# Hello'))).toBe(
      OBSIDIAN['Welcome.md'].slice(OBSIDIAN['Welcome.md'].indexOf('# Hello')),
    );
    expect(text).toContain('icon: 📝');
    expect(text).toContain('cssclasses: wide');
    await session.close();
  });

  it('writes the link of a picture again when the page it opens is renamed or moved', async () => {
    const vault = new MemoryVault({
      'Trips/Album.md': 'Before\n\n[![Map|200](https://a.example/m.png)](Plan.md)\n',
      'Plan.md': 'Go\n',
    });
    const session = await open(vault);
    await run(session, { type: 'page.rename', id: idOf(session, 'Plan'), title: 'Big plan', now: 5 });
    const written = '[![Map|200](https://a.example/m.png)](<Big plan.md>)';
    expect(vault.text('Trips/Album.md')).toContain(written);
    const again = await open(vault);
    const album = again.getState().docs[idOf(again, 'Album')]!;
    expect(album.content![1]!.attrs!.link).toBe(`#/page/${idOf(again, 'Big plan')}`);
  });

  it('renames the file and updates links in other files without touching the rest of them', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    await run(session, { type: 'page.rename', id: idOf(session, 'Welcome'), title: 'Start here', now: 5 });
    expect(vault.text('Welcome.md')).toBeUndefined();
    expect(vault.text('Start here.md')).toBe(OBSIDIAN['Welcome.md']);
    expect(vault.text('Projects/Garden.md')).toBe('Back to [[Start here]].\n\n* loose   formatting  kept\n');
    await session.close();
  });

  it('moves pages with their folders and tidies up empty folders', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    await run(session, { type: 'page.move', id: idOf(session, 'Garden'), parentId: null });
    expect(vault.text('Garden.md')).toContain('Back to [[Welcome]]');
    expect(vault.dirs.has('Projects')).toBe(false);
    // the canvas follows the page to its new path
    expect(JSON.parse(vault.text('Board.canvas')!).nodes[1].file).toBe('Garden.md');
    await run(session, {
      type: 'page.move',
      id: idOf(session, 'Garden'),
      parentId: idOf(session, 'Welcome'),
    });
    expect(vault.text('Welcome/Garden.md')).toBeDefined();
    await session.close();
  });

  it('keeps trashed pages in .trash and puts them back on restore', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const projects = idOf(session, 'Projects');
    await run(session, { type: 'page.trash', id: projects, now: 99 });
    expect(vault.paths()).toEqual(
      expect.arrayContaining(['.trash/Projects.md', '.trash/Projects/Garden.md']),
    );
    expect(vault.text('Projects.md')).toBeUndefined();

    const reopened = await open(vault);
    expect(reopened.getState().pages[projects]!.trashedAt).toBe(99);
    await run(reopened, { type: 'page.restore', id: projects });
    expect(vault.text('Projects/Garden.md')).toBe(OBSIDIAN['Projects/Garden.md']);
    await run(reopened, { type: 'page.trash', id: projects, now: 100 });
    await run(reopened, { type: 'page.deleteForever', id: projects });
    expect(vault.trashed).toEqual(
      expect.arrayContaining(['.trash/Projects.md', '.trash/Projects/Garden.md']),
    );
    await session.close();
    await reopened.close();
  });

  it('remembers ids, order and favourites across restarts', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const ideas = idOf(session, 'Ideas');
    await run(session, { type: 'page.setFavorite', id: ideas, favorite: true });
    await run(session, { type: 'page.move', id: ideas, parentId: null, index: 0 });
    const reopened = await open(vault);
    expect(reopened.getState().pages[ideas]).toMatchObject({ favorite: true, order: 0 });
    await reopened.close();
    await session.close();
  });

  it('opens folders above loose pages whatever order the registry remembered', async () => {
    const vault = new MemoryVault({
      'Loose.md': 'loose\n',
      'Folder.md': 'folder\n',
      'Folder/Child.md': 'child\n',
      '.morrow/workspace.json': JSON.stringify({
        version: 1,
        pages: {
          'Loose.md': { id: 'loose', created: 1, order: 0 },
          'Folder.md': { id: 'folder', created: 2, order: 1 },
          'Folder/Child.md': { id: 'child', created: 3, order: 0 },
        },
      }),
    });
    const session = await open(vault);
    expect(childrenOf(session.getState().pages, null).map((page) => page.title)).toEqual(['Folder', 'Loose']);
    await session.close();
  });

  it('treats empty folders as pages, except the attachments folder', async () => {
    const vault = new MemoryVault({ 'Note.md': 'hi\n' });
    vault.dirs.add('attachments');
    vault.dirs.add('Someday');
    const session = await open(vault);
    expect(
      Object.values(session.getState().pages)
        .map((page) => page.title)
        .sort(),
    ).toEqual(['Note', 'Someday']);
    await session.close();
  });

  it('creates files for new pages and suffixes duplicate names', async () => {
    const vault = new MemoryVault();
    const session = await open(vault);
    expect(session.firstRun).toBe(true);
    await run(session, { type: 'page.create', id: 'a', parentId: null, now: 1, doc: doc('one') });
    await run(session, { type: 'page.create', id: 'b', parentId: null, now: 2, doc: doc('two') });
    await run(session, { type: 'page.create', id: 'c', parentId: 'a', now: 3, title: 'Child' });
    expect(vault.text('Untitled.md')).toBe('one\n');
    expect(vault.text('Untitled 2.md')).toBe('---\ntitle: Untitled\n---\ntwo\n');
    expect(vault.text('Untitled/Child.md')).toBe('');
    await session.close();
  });
});

describe('edits made outside morrow', () => {
  it('does not read its own first save back in as new pages', async () => {
    const vault = new MemoryVault();
    const opened = await WorkspaceSession.open(new VaultRepository(vault, newId), { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    expect(session.firstRun).toBe(true);
    // a slow disk: the watcher reports the first files while the rest are still being written
    vault.midway = (done) => {
      if (done === 3) vault.report(vault.paths().filter((path) => path.endsWith('.md')));
    };
    const seeded = session.executeAll(sampleCommands(newId, Date.now()));
    if (!seeded.ok) throw new Error(seeded.error);
    await session.flush();
    vault.midway = null;
    const titles = Object.values(session.getState().pages).map((page) => page.title);
    expect(titles.length).toBe(new Set(titles).size);
    await session.close();
  });

  it('does not take a page caught halfway through a move for an edit made elsewhere', async () => {
    const vault = new MemoryVault({
      'Trip.md': 'Look ![](attachments/pic.png)\n',
      'attachments/pic.png': 'PNG',
    });
    const repository = new VaultRepository(vault, newId);
    const opened = await WorkspaceSession.open(repository, { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    const trip = idOf(session, 'Trip');
    const picture = () => session.getState().docs[trip]!.content!.find((node) => node.type === 'image');
    await run(session, { type: 'page.trash', id: trip, now: 1 });
    await run(session, { type: 'page.restore', id: trip });
    // the watcher read the file right after it was renamed back, before its links were rewritten
    const stale = {
      path: 'Trip.md',
      text: 'Look\n\n![](../attachments/pic.png)\n',
      mtime: Date.now() - 60_000,
      birthtime: 0,
    };
    expect(repository.readChanges([stale], session.getState())).toBeNull();
    expect(picture()?.attrs?.fileId).toBe('attachments/pic.png');
    expect(vault.text('Trip.md')).toBe('Look\n\n![](attachments/pic.png)\n');
    await session.close();
  });

  it('finds a picture that arrives after the note showing it', async () => {
    const vault = new MemoryVault({ 'Notes/Trip.md': 'Start\n' });
    const session = await open(vault);
    const trip = idOf(session, 'Trip');
    const picture = () => session.getState().docs[trip]!.content!.find((node) => node.type === 'image');
    // sync writes the note first and its pictures after, one file at a time
    vault.external({ 'Notes/Trip.md': 'Look ![](../attachments/image%2075.png)\n' });
    expect(picture()?.attrs?.fileId).toBeFalsy();
    const updatedAt = session.getState().pages[trip]!.updatedAt;
    vault.external({ 'attachments/image 75.png': 'PNG' });
    expect(picture()?.attrs?.fileId).toBe('attachments/image 75.png');
    // read again, not changed
    expect(session.getState().pages[trip]!.updatedAt).toBe(updatedAt);
    expect(vault.text('Notes/Trip.md')).toBe('Look ![](../attachments/image%2075.png)\n');
    await session.close();
  });

  it('picks up changed, new and deleted files', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const garden = idOf(session, 'Garden');
    vault.external({
      'Projects/Garden.md': 'Edited in another app.\n',
      'Projects/Orchard.md': 'New from git pull.\n',
      'Ideas/Loose idea.md': null,
    });
    const state = session.getState();
    expect(state.docs[garden]).toEqual(doc('Edited in another app.'));
    expect(idOf(session, 'Orchard')).toBeDefined();
    expect(state.pages[idOf(session, 'Orchard')]!.parentId).toBe(idOf(session, 'Projects'));
    expect(Object.values(state.pages).some((page) => page.title === 'Loose idea')).toBe(false);
    // a save afterwards leaves the outside edit alone
    await run(session, { type: 'page.rename', id: idOf(session, 'Welcome'), title: 'Welcome!', now: 9 });
    expect(vault.text('Projects/Garden.md')).toBe('Edited in another app.\n');
    await session.close();
  });

  it('keeps a page when the folder of its subpages goes away', async () => {
    const vault = new MemoryVault({ 'Parent.md': 'p\n', 'Parent/A.md': 'a\n', 'Parent/B.md': 'b\n' });
    const session = await open(vault);
    const parent = idOf(session, 'Parent');
    await run(session, { type: 'page.trash', id: idOf(session, 'A'), now: 5 });
    await run(session, { type: 'page.trash', id: idOf(session, 'B'), now: 6 });
    expect(vault.dirs.has('Parent')).toBe(false);
    // the watcher then reports the emptied folder morrow tidied away
    vault.folderGone('Parent');
    expect(session.getState().pages[parent]).toMatchObject({ title: 'Parent', trashedAt: null });
    expect(vault.text('Parent.md')).toBe('p\n');
    // a folder page is its folder, so it still goes with it
    vault.dirs.add('Someday');
    vault.external({ 'Someday/Idea.md': 'x\n' });
    const someday = idOf(session, 'Someday');
    vault.external({ 'Someday/Idea.md': null });
    vault.folderGone('Someday');
    expect(session.getState().pages[someday]).toBeUndefined();
    await session.close();
  });

  it('treats a file that moved as the same page', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const welcome = idOf(session, 'Welcome');
    vault.external({ 'Welcome.md': null, 'Projects/Welcome.md': OBSIDIAN['Welcome.md'] });
    expect(session.getState().pages[welcome]!.parentId).toBe(idOf(session, 'Projects'));
    await session.close();
  });

  it('keeps unsaved edits and saves the other version in page history', async () => {
    const vault = new MemoryVault(OBSIDIAN);
    const session = await open(vault);
    const garden = idOf(session, 'Garden');
    session.execute({ type: 'page.setDoc', id: garden, doc: doc('Mine'), now: 5 });
    vault.external({ 'Projects/Garden.md': 'Theirs\n' });
    expect(session.getState().docs[garden]).toEqual(doc('Mine'));
    await session.flush();
    expect(vault.text('Projects/Garden.md')).toBe('Mine\n');
    const history = await session.listSnapshots(garden);
    expect(history.some((snapshot) => JSON.stringify(snapshot.doc).includes('Theirs'))).toBe(true);
    await session.close();
  });
});

describe('page history', () => {
  it('names and deletes versions, and the names survive reopening', async () => {
    const vault = new MemoryVault({ 'Note.md': 'First\n' });
    const session = await open(vault);
    const note = idOf(session, 'Note');
    await session.keepVersion(note);
    await run(session, { type: 'page.setDoc', id: note, doc: doc('Second'), now: 5 });
    await session.keepVersion(note);
    const [newest, older] = await session.listSnapshots(note);
    await session.changeSnapshot(note, older!.id, { name: 'Before the rewrite' });
    await session.changeSnapshot(note, newest!.id, null);
    await session.close();
    const reopened = await open(vault);
    const versions = await reopened.listSnapshots(note);
    expect(versions.map((version) => version.name)).toEqual(['Before the rewrite']);
    await reopened.close();
  });
});

describe('databases and journals in files', () => {
  it('writes row properties as readable frontmatter and reads them back', async () => {
    const vault = new MemoryVault();
    const session = await open(vault);
    const database = {
      properties: [
        {
          id: 'status',
          name: 'Status',
          type: 'select' as const,
          options: [{ id: 'o1', name: 'Reading', color: 'blue' as const }],
        },
        { id: 'pages', name: 'Pages', type: 'number' as const, options: [] },
      ],
      views: [
        {
          id: 'v',
          name: 'All',
          type: 'table' as const,
          filters: [],
          sorts: [],
          groupBy: null,
          dateProp: null,
          hidden: [],
        },
      ],
    };
    await run(session, {
      type: 'page.create',
      id: 'db',
      parentId: null,
      now: 1,
      title: 'Books',
      kind: 'database',
    });
    await run(session, { type: 'database.set', id: 'db', database, now: 2 });
    await run(session, { type: 'page.create', id: 'row', parentId: 'db', now: 3, title: 'Piranesi' });
    await run(session, {
      type: 'page.setProperties',
      id: 'row',
      values: { status: 'o1', pages: 272 },
      now: 4,
    });
    expect(vault.text('Books/Piranesi.md')).toBe('---\nStatus: Reading\nPages: 272\n---\n');
    expect(vault.text('Books.md')).toContain('kind: database');

    vault.external({ 'Books/Jonathan Strange.md': '---\nStatus: Finished\nPages: 782\n---\nLong.\n' });
    const reopened = await open(vault);
    const row = Object.values(reopened.getState().pages).find((page) => page.title === 'Jonathan Strange')!;
    const db = reopened.getState().pages.db!.database!;
    const finished = db.properties[0]!.options.find((option) => option.name === 'Finished');
    expect(row.properties).toEqual({ status: finished!.id, pages: 782 });
    await session.close();
    await reopened.close();
  });

  it('saves unique ids as they show and the next number in the database, without rewriting other rows', async () => {
    const vault = new MemoryVault();
    const session = await open(vault);
    const database = {
      properties: [{ id: 'code', name: 'ID', type: 'uniqueId' as const, options: [], prefix: 'BUG' }],
      views: [],
    };
    await run(session, {
      type: 'page.create',
      id: 'db',
      parentId: null,
      now: 1,
      title: 'Bugs',
      kind: 'database',
      database,
    });
    await run(session, { type: 'page.create', id: 'a', parentId: 'db', now: 2, title: 'Crash' });
    await run(session, { type: 'page.create', id: 'b', parentId: 'db', now: 3, title: 'Typo' });
    expect(vault.text('Bugs/Crash.md')).toBe('---\nID: BUG-1\n---\n');
    expect(vault.text('Bugs/Typo.md')).toBe('---\nID: BUG-2\n---\n');
    expect(vault.text('Bugs.md')).toContain('nextNumber: 3');

    // a new row writes itself and the database's count, the other rows' files are left alone
    const written: string[] = [];
    const apply = vault.apply.bind(vault);
    vault.apply = async (ops) => {
      for (const op of ops) if ('path' in op) written.push(op.path);
      return apply(ops);
    };
    await run(session, { type: 'page.trash', id: 'b', now: 4 });
    await run(session, { type: 'page.deleteForever', id: 'b' });
    written.length = 0;
    await run(session, { type: 'page.create', id: 'c', parentId: 'db', now: 5, title: 'Slow' });
    expect(written.filter((path) => path.endsWith('.md')).sort()).toEqual(['Bugs.md', 'Bugs/Slow.md']);
    expect(vault.text('Bugs/Slow.md')).toBe('---\nID: BUG-3\n---\n');
    await session.close();

    // the count comes back from the file, so a deleted row's number is not given again
    const reopened = await open(vault);
    expect(reopened.getState().pages.c!.properties.code).toBe(3);
    await run(reopened, { type: 'page.trash', id: 'c', now: 6 });
    await run(reopened, { type: 'page.deleteForever', id: 'c' });
    await run(reopened, { type: 'page.create', id: 'd', parentId: 'db', now: 7, title: 'Leak' });
    expect(vault.text('Bugs/Leak.md')).toBe('---\nID: BUG-4\n---\n');

    // a new prefix is written into every row
    const current = reopened.getState().pages.db!.database!;
    await run(reopened, {
      type: 'database.set',
      id: 'db',
      database: { ...current, properties: [{ ...current.properties[0]!, prefix: 'ISSUE' }] },
      now: 8,
    });
    expect(vault.text('Bugs/Crash.md')).toBe('---\nID: ISSUE-1\n---\n');
    await reopened.close();
  });

  it('keeps created and edited times out of row files, leaving a key of the same name alone', async () => {
    const vault = new MemoryVault();
    const session = await open(vault);
    await run(session, {
      type: 'page.create',
      id: 'db',
      parentId: null,
      now: 1,
      title: 'Bugs',
      kind: 'database',
      database: {
        properties: [
          { id: 'made', name: 'Created', type: 'createdTime', options: [] },
          { id: 'changed', name: 'Edited', type: 'editedTime', options: [] },
          { id: 'notes', name: 'Notes', type: 'text', options: [] },
        ],
        views: [],
      },
    });
    await run(session, { type: 'page.create', id: 'a', parentId: 'db', now: 2, title: 'Crash' });
    await run(session, { type: 'page.setProperties', id: 'a', values: { notes: 'hi' }, now: 3 });
    expect(vault.text('Bugs/Crash.md')).toBe('---\nNotes: hi\n---\n');
    expect(vault.text('Bugs.md')).toContain('type: createdTime');
    expect(vault.text('Bugs.md')).toContain('type: editedTime');
    await session.close();

    // another app wrote a key called Created, it stays as it was when the row is edited in morrow
    vault.external({ 'Bugs/Crash.md': '---\nCreated: 2020-01-01\nNotes: hi\n---\n' });
    const reopened = await open(vault);
    const database = reopened.getState().pages.db!.database!;
    expect(database.properties.map((prop) => prop.type)).toEqual(['createdTime', 'editedTime', 'text']);
    // the created time is still the one morrow kept, not the key or the file's
    expect(reopened.getState().pages.a!.createdAt).toBe(2);
    await run(reopened, { type: 'page.setProperties', id: 'a', values: { notes: 'bye' }, now: 9 });
    expect(vault.text('Bugs/Crash.md')).toBe('---\nCreated: 2020-01-01\nNotes: bye\n---\n');
    expect(reopened.getState().pages.a!.updatedAt).toBe(9);
    await reopened.close();
  });

  it('names daily notes by date and titles them in words', async () => {
    const vault = new MemoryVault({
      'Journal.md': '---\nkind: journal\n---\n',
      'Journal/2026-10-15.md': 'Rain.\n',
    });
    const session = await open(vault);
    const day = Object.values(session.getState().pages).find((page) => page.dailyDate === '2026-10-15');
    expect(day?.title).toMatch(/2026/);
    expect(day?.title).not.toBe('2026-10-15');
    await session.close();
  });
});

describe('encrypted pages in files', () => {
  it('keeps only ciphertext on disk and opens with the right password', async () => {
    const vault = new MemoryVault({ 'Diary.md': '---\ntags: [private]\n---\nDear diary.\n' });
    const session = await open(vault);
    const diary = idOf(session, 'Diary');
    await run(session, { type: 'page.setDoc', id: diary, doc: doc('Dear diary, version two.'), now: 5 });
    expect(vault.paths().some((path) => path.includes('history'))).toBe(false);
    expect([...vault.files.keys()].some((path) => path.startsWith('.morrow/history/'))).toBe(true);

    const protectedPage = await session.protectPage(diary, 'hunter2 but longer');
    expect(protectedPage.ok).toBe(true);
    const onDisk = vault.text('Diary.md')!;
    expect(onDisk).not.toContain('diary');
    expect(onDisk).not.toContain('private');
    expect([...vault.files.keys()].some((path) => path.startsWith('.morrow/history/'))).toBe(false);

    // editing an unlocked encrypted page keeps it encrypted
    await run(session, { type: 'page.setDoc', id: diary, doc: doc('Third secret.'), now: 6 });
    expect(vault.text('Diary.md')).not.toContain('Third');
    expect([...vault.files.keys()].some((path) => path.startsWith('.morrow/history/'))).toBe(false);

    const reopened = await open(vault);
    expect(reopened.getState().pages[diary]!.encrypted).toBe(true);
    expect(reopened.getState().docs[diary]).toBeUndefined();
    expect((await reopened.unlockPage(diary, 'wrong')).ok).toBe(false);
    expect((await reopened.unlockPage(diary, 'hunter2 but longer')).ok).toBe(true);
    expect(reopened.getState().docs[diary]).toEqual(doc('Third secret.'));
    expect(reopened.getState().pages[diary]!.tags).toEqual(['private']);

    await reopened.lockPage(diary);
    expect(reopened.getState().docs[diary]).toBeUndefined();
    expect(vault.text('Diary.md')).not.toContain('Third');

    expect((await reopened.unlockPage(diary, 'hunter2 but longer')).ok).toBe(true);
    await reopened.unprotectPage(diary);
    expect(vault.text('Diary.md')).toBe('---\ntags: [private]\n---\nThird secret.\n');
    await session.close();
    await reopened.close();
  });
});

describe('dates in pages', () => {
  it('stay dates when an old note for that day is in the trash', async () => {
    const session = await open(
      new MemoryVault({ 'Plans.md': 'Call on [[2026-11-10]]\n', '.trash/2026-11-10.md': 'old\n' }),
    );
    const line = session.getState().docs[idOf(session, 'Plans')]!.content![0]!;
    expect(line.content![1]).toEqual({ type: 'dateMention', attrs: { date: '2026-11-10' } });
  });
});

describe('deleting a page for good', () => {
  it('takes its history with it, so its pictures can be cleaned up', async () => {
    const vault = new MemoryVault({});
    const session = await open(vault);
    await run(session, { type: 'page.create', id: 'gone', parentId: null, now: 1, title: 'Gone' });
    await run(session, { type: 'page.setDoc', id: 'gone', doc: doc('first'), now: 2 });
    await run(session, { type: 'page.setDoc', id: 'gone', doc: doc('second'), now: 20 * 60_000 });
    expect(await session.listSnapshots('gone')).not.toEqual([]);
    await run(session, { type: 'page.trash', id: 'gone', now: 30 * 60_000 });
    await run(session, { type: 'page.deleteForever', id: 'gone' });
    expect(await session.listSnapshots('gone')).toEqual([]);
    expect(await vault.exists('.morrow/history/gone.json')).toBe(false);
  });
});

describe('where new pictures and files go', () => {
  const png = (name: string) => ({
    meta: { id: 'x', name, type: 'image/png', size: 3, createdAt: 0 },
    data: new TextEncoder().encode('PNG').buffer as ArrayBuffer,
  });

  it('has a file too large to hold written where it goes, and forgets one that could not be', async () => {
    const vault = new MemoryVault({ 'Top.md': 't\n', 'attachments/clip.mp4': 'here already' });
    const repository = new VaultRepository(vault, newId);
    const opened = await WorkspaceSession.open(repository, { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const { meta } = png('clip.mp4');
    const asked: string[] = [];
    const write = async (path: string) => {
      asked.push(path);
      if (asked.length === 2) return false;
      await vault.createFile(path, new ArrayBuffer(2));
      return true;
    };
    const stored = await opened.value.addFiles([
      { meta, write },
      { meta, write },
      { meta, write },
    ]);
    // each has a name of its own before any of them is there
    expect(asked).toEqual(['attachments/clip 2.mp4', 'attachments/clip 3.mp4', 'attachments/clip 4.mp4']);
    expect(stored).toMatchObject({ ok: true, value: asked.map((id) => ({ id })) });
    // the name of the one that could not be written is free again
    const [next] = await repository.putFiles([png('clip.mp4')]);
    expect(next!.id).toBe('attachments/clip 3.mp4');
    const failed = await opened.value.addFiles([
      { meta, write: () => Promise.reject(new Error('disk full')) },
    ]);
    expect(failed).toEqual({ ok: false, error: 'The file could not be saved: disk full' });
    await opened.value.close();
  });

  it('puts them beside the note, in a folder for the note, or in the vault folder', async () => {
    const vault = new MemoryVault({ 'Recipes.md': 'r\n', 'Recipes/Quince Syrup.md': 'q\n', 'Top.md': 't\n' });
    const repository = new VaultRepository(vault, newId);
    const opened = await WorkspaceSession.open(repository, { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    const quince = idOf(session, 'Quince Syrup');
    const top = idOf(session, 'Top');
    let told = 0;
    const stop = repository.onFilesChange(() => told++);
    const [beside] = await repository.putFiles([png('image.png')], { pageId: quince, layout: 'beside' });
    // a list of the files is read again as soon as there is one more
    expect(told).toBe(1);
    stop();
    const [own] = await repository.putFiles([png('image.png')], { pageId: quince, layout: 'perNote' });
    const [shared] = await repository.putFiles([png('image.png')], { pageId: quince, layout: 'vault' });
    const [again] = await repository.putFiles([png('image.png')], { pageId: quince, layout: 'beside' });
    const [atTop] = await repository.putFiles([png('image.png')], { pageId: top, layout: 'beside' });
    expect(beside!.id).toBe('Recipes/attachments/image.png');
    expect(own!.id).toBe('attachments/Quince Syrup/image.png');
    expect(shared!.id).toBe('attachments/image.png');
    expect(again!.id).toBe('Recipes/attachments/image 2.png');
    // a note at the top of the vault keeps its pictures in the vault's own folder
    expect(atTop!.id).toBe('attachments/image 2.png');
    expect((await repository.listFiles()).map((file) => file.id).sort()).toEqual([
      'Recipes/attachments/image 2.png',
      'Recipes/attachments/image.png',
      'attachments/Quince Syrup/image.png',
      'attachments/image 2.png',
      'attachments/image.png',
    ]);
    await session.close();
  });

  it('keeps every link to a picture working when the folder it is in is renamed with its page', async () => {
    const vault = new MemoryVault({
      'Recipes.md': 'All recipes\n',
      'Recipes/Quince.md': 'Look ![](attachments/x.png)\n',
      'Recipes/attachments/x.png': 'PNG',
      'Index.md': '---\ncover: Recipes/attachments/x.png\n---\nSee ![](Recipes/attachments/x.png)\n',
    });
    const repository = new VaultRepository(vault, newId);
    const opened = await WorkspaceSession.open(repository, { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    await run(session, { type: 'page.rename', id: idOf(session, 'Recipes'), title: 'Cooking', now: 5 });
    expect(vault.text('Cooking/attachments/x.png')).toBe('PNG');
    // the note moved with the folder beside it, so its file is left exactly as it was
    expect(vault.text('Cooking/Quince.md')).toBe('Look ![](attachments/x.png)\n');
    // a page elsewhere points at where the picture went, for its words and its cover
    expect(vault.text('Index.md')).toContain('![](Cooking/attachments/x.png)');
    expect(vault.text('Index.md')).toContain('cover: Cooking/attachments/x.png');
    // the picture still shows, and nothing counts it as unused
    expect(session.fileUrl('Recipes/attachments/x.png')).toBe('memory://Cooking/attachments/x.png');
    expect(session.currentFileId('Recipes/attachments/x.png')).toBe('Cooking/attachments/x.png');
    // an edit later writes the link where the picture is
    const quince = idOf(session, 'Quince');
    const doc = session.getState().docs[quince]!;
    await run(session, {
      type: 'page.setDoc',
      id: quince,
      doc: {
        ...doc,
        content: [...doc.content!, { type: 'paragraph', content: [{ type: 'text', text: 'more' }] }],
      },
      now: 6,
    } as Command);
    expect(vault.text('Cooking/Quince.md')).toContain('![](attachments/x.png)');
    await session.close();
  });

  it('keeps the files of a files property in a row working when their folder is renamed with its page', async () => {
    const vault = new MemoryVault({
      'Recipes.md': 'All recipes\n',
      'Recipes/attachments/x.png': 'PNG',
      'Recipes/attachments/menu.pdf': 'PDF',
    });
    const session = await open(vault);
    const database = {
      properties: [{ id: 'files', name: 'Files', type: 'files' as const, options: [] }],
      views: [],
    };
    await run(session, {
      type: 'page.create',
      id: 'db',
      parentId: null,
      now: 1,
      title: 'Dishes',
      kind: 'database',
    });
    await run(session, { type: 'database.set', id: 'db', database, now: 2 });
    await run(session, { type: 'page.create', id: 'row', parentId: 'db', now: 3, title: 'Tart' });
    // put in with the pdf first, and kept in that order
    await run(session, {
      type: 'page.setProperties',
      id: 'row',
      values: { files: ['Recipes/attachments/menu.pdf', 'Recipes/attachments/x.png'] },
      now: 4,
    });
    expect(vault.text('Dishes/Tart.md')).toBe(
      '---\nFiles:\n  - "[[Recipes/attachments/menu.pdf]]"\n  - "[[Recipes/attachments/x.png]]"\n---\n',
    );
    await run(session, { type: 'page.rename', id: idOf(session, 'Recipes'), title: 'Cooking', now: 5 });
    expect(vault.text('Cooking/attachments/x.png')).toBe('PNG');
    // the row points at where its files went, still in its order
    expect(vault.text('Dishes/Tart.md')).toBe(
      '---\nFiles:\n  - "[[Cooking/attachments/menu.pdf]]"\n  - "[[Cooking/attachments/x.png]]"\n---\n',
    );
    const reopened = await open(vault);
    expect(reopened.getState().pages.row!.properties.files).toEqual([
      'Cooking/attachments/menu.pdf',
      'Cooking/attachments/x.png',
    ]);
    await session.close();
    await reopened.close();
  });

  it('never makes a page of a folder of pictures beside notes, even an empty one', async () => {
    const vault = new MemoryVault({ 'Recipes.md': 'r\n', 'Recipes/Quince.md': 'q\n' });
    vault.dirs.add('Recipes/attachments');
    vault.dirs.add('attachments/Quince');
    const session = await open(vault);
    const titles = Object.values(session.getState().pages).map((page) => page.title);
    expect(titles).not.toContain('attachments');
    expect(titles).not.toContain('Quince 2');
    expect(titles.filter((title) => title === 'Quince')).toHaveLength(1);
    await session.close();
  });
});

describe('changing a file in place', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
  const text = (data: ArrayBuffer | null | undefined) => (data ? new TextDecoder().decode(data) : null);

  it('writes over a pdf that was highlighted, and never makes one that has gone again', async () => {
    const vault = new MemoryVault({ 'Paper.md': 'p\n', 'attachments/paper.pdf': 'PDF one' });
    const session = await open(vault);
    expect(session.canReplaceFiles).toBe(true);
    const [file] = await session.listFiles();
    if (!file) throw new Error('no file');
    expect((await session.replaceFile(file.id, bytes('PDF two'))).ok).toBe(true);
    expect(text(await vault.readBytes('attachments/paper.pdf'))).toBe('PDF two');
    expect(text((await session.getFile(file.id))?.data)).toBe('PDF two');

    // deleted outside morrow while the page was open
    vault.external({ 'attachments/paper.pdf': null });
    expect((await session.replaceFile(file.id, bytes('PDF three'))).ok).toBe(false);
    expect(await vault.exists('attachments/paper.pdf')).toBe(false);
    await session.close();
  });
});
