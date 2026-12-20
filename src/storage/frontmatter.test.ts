import { describe, expect, it } from 'vitest';
import type { Command } from '../core/commands';
import { planArchiveImport } from '../core/importer';
import { emptyWorkspace } from '../core/model';
import type { PageId } from '../core/model';
import { planMarkdownImport } from '../core/portability';
import { databaseFromSubpages, fieldsForMove, releaseRow } from '../core/properties';
import { defaultDatabase } from '../core/database';
import { readDateText } from '../core/dates';
import { MemoryVault } from './memoryVault';
import { WorkspaceSession } from './session';
import { VaultRepository } from './vaultRepository';

let counter = 0;
const newId = () => `id${++counter}`;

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

async function runAll(session: WorkspaceSession, commands: Command[]): Promise<void> {
  const result = session.executeAll(commands);
  if (!result.ok) throw new Error(result.error);
  await session.flush();
}

// what the app's move does: carry the page's values along, then move it
async function move(session: WorkspaceSession, id: PageId, parentId: PageId | null): Promise<void> {
  const plan = fieldsForMove(session.getState().pages, id, parentId, newId);
  await runAll(session, [
    ...(plan?.database
      ? [{ type: 'database.set', id: plan.database.id, database: plan.database.database, now: 5 } as const]
      : []),
    ...(plan
      ? [
          {
            type: 'page.setFields',
            id,
            properties: plan.fields.properties,
            extra: plan.fields.extra,
            now: 5,
          } as const,
        ]
      : []),
    { type: 'page.move', id, parentId },
  ]);
}

const NOTE = '---\ndate: 2024-05-01\nauthor: Ursula\nrating: 4\n---\nA note from obsidian.\n';

describe('frontmatter from other apps', () => {
  it('shows obsidian properties on the page and saves edits to them in place', async () => {
    const vault = new MemoryVault({ 'Note.md': NOTE });
    const session = await open(vault);
    const note = idOf(session, 'Note');
    expect(session.getState().pages[note]!.extra).toEqual({
      date: '2024-05-01',
      author: 'Ursula',
      rating: 4,
    });
    await runAll(session, [
      {
        type: 'page.setFields',
        id: note,
        extra: { date: '2024-05-01', author: 'Ursula K. Le Guin', rating: 4, read: true },
        now: 2,
      },
    ]);
    expect(vault.text('Note.md')).toBe(
      '---\ndate: 2024-05-01\nauthor: Ursula K. Le Guin\nrating: 4\nread: true\n---\nA note from obsidian.\n',
    );
    await session.close();
  });

  it('rewrites only the property that changed, leaving the style and comments of the rest', async () => {
    const text = '---\n# from obsidian\naliases: [Earthsea note]\nauthor: Ursula\nread: true\n---\nBody\n';
    const vault = new MemoryVault({ 'Note.md': text });
    const session = await open(vault);
    const note = idOf(session, 'Note');
    await runAll(session, [
      {
        type: 'page.setFields',
        id: note,
        extra: { aliases: ['Earthsea note'], author: 'Ursula K. Le Guin', rating: 5 },
        now: 2,
      },
    ]);
    expect(vault.text('Note.md')).toBe(
      '---\n# from obsidian\naliases: [Earthsea note]\nauthor: Ursula K. Le Guin\nrating: 5\n---\nBody\n',
    );
    await session.close();
  });

  it('fills a database column whatever the case of the key, and keeps the file spelling', async () => {
    const database = defaultDatabase(newId);
    const vault = new MemoryVault({
      'Reading.md': `---\nkind: database\ndatabase:\n  properties:\n    - id: ${database.properties[1]!.id}\n      name: Date\n      type: date\n  views: []\n---\n`,
      'Reading/Note.md': NOTE,
    });
    const session = await open(vault);
    const note = session.getState().pages[idOf(session, 'Note')]!;
    expect(note.properties[database.properties[1]!.id]).toBe('2024-05-01');
    expect(note.extra).toEqual({ author: 'Ursula', rating: 4 });
    await runAll(session, [{ type: 'page.rename', id: note.id, title: 'Renamed', now: 3 }]);
    // date stays date, no empty Date is added beside it
    expect(vault.text('Reading/Renamed.md')).toBe(
      '---\ndate: 2024-05-01\nauthor: Ursula\nrating: 4\n---\nA note from obsidian.\n',
    );
    await session.close();
  });

  it('reads email and phone columns as written and saves them back unchanged', async () => {
    const vault = new MemoryVault({
      'People.md':
        '---\nkind: database\ndatabase:\n  properties:\n    - id: mail\n      name: Email\n      type: email\n    - id: tel\n      name: Phone\n      type: phone\n  views: []\n---\n',
      'People/Ada.md': "---\nEmail: ada@example.com\nPhone: '+44 20 7946 0000'\n---\n",
      'People/Bo.md': '---\nEmail: bo at home\nPhone: 5550100\n---\n',
    });
    const session = await open(vault);
    const people = session.getState().pages[idOf(session, 'People')]!.database!;
    expect(people.properties.map((prop) => prop.type)).toEqual(['email', 'phone']);
    const ada = idOf(session, 'Ada');
    const bo = idOf(session, 'Bo');
    expect(session.getState().pages[ada]!.properties).toEqual({
      mail: 'ada@example.com',
      tel: '+44 20 7946 0000',
    });
    // a typo and a number written without quotes are kept as they are
    expect(session.getState().pages[bo]!.properties).toEqual({ mail: 'bo at home', tel: '5550100' });
    await runAll(session, [
      { type: 'page.rename', id: bo, title: 'Bo Li', now: 3 },
      { type: 'page.setProperties', id: ada, values: { tel: '+1 555 123 4567' }, now: 3 },
    ]);
    expect(vault.text('People/Bo Li.md')).toBe('---\nEmail: bo at home\nPhone: 5550100\n---\n');
    expect(vault.text('People/Ada.md')).toBe("---\nEmail: ada@example.com\nPhone: '+1 555 123 4567'\n---\n");
    // the database page keeps both types
    await runAll(session, [{ type: 'page.rename', id: idOf(session, 'People'), title: 'Contacts', now: 4 }]);
    expect(vault.text('Contacts.md')).toContain('type: email');
    expect(vault.text('Contacts.md')).toContain('type: phone');
    await session.close();
  });

  it('reads place columns as written and saves an address with its point as one line of text', async () => {
    const vault = new MemoryVault({
      'Trips.md':
        '---\nkind: database\ndatabase:\n  properties:\n    - id: where\n      name: Where\n      type: place\n  views: []\n---\n',
      'Trips/Lisbon.md': '---\nWhere: Rua Augusta 10, Lisboa (geo:38.7101,-9.1368)\n---\n',
      'Trips/Home.md': "---\nWhere: '51.5, -0.12'\nnotes: keep me\n---\n",
      'Trips/Park.md': '---\nWhere: Central Park\n---\n',
    });
    const session = await open(vault);
    const trips = session.getState().pages[idOf(session, 'Trips')]!.database!;
    expect(trips.properties.map((prop) => prop.type)).toEqual(['place']);
    const lisbon = idOf(session, 'Lisbon');
    const park = idOf(session, 'Park');
    expect(session.getState().pages[lisbon]!.properties).toEqual({
      where: 'Rua Augusta 10, Lisboa (geo:38.7101,-9.1368)',
    });
    expect(session.getState().pages[idOf(session, 'Home')]!.properties).toEqual({ where: '51.5, -0.12' });
    await runAll(session, [
      { type: 'page.rename', id: lisbon, title: 'Lisboa', now: 3 },
      {
        type: 'page.setProperties',
        id: park,
        values: { where: 'Central Park, New York (geo:40.782865,-73.965355)' },
        now: 3,
      },
    ]);
    // written back exactly as it was read, and readable by any other app
    expect(vault.text('Trips/Lisboa.md')).toBe(
      '---\nWhere: Rua Augusta 10, Lisboa (geo:38.7101,-9.1368)\n---\n',
    );
    expect(vault.text('Trips/Park.md')).toBe(
      '---\nWhere: Central Park, New York (geo:40.782865,-73.965355)\n---\n',
    );
    expect(vault.text('Trips/Home.md')).toBe("---\nWhere: '51.5, -0.12'\nnotes: keep me\n---\n");
    const reopened = await open(vault);
    expect(reopened.getState().pages[idOf(reopened, 'Park')]!.properties).toEqual({
      where: 'Central Park, New York (geo:40.782865,-73.965355)',
    });
    await runAll(session, [{ type: 'page.rename', id: idOf(session, 'Trips'), title: 'Travel', now: 4 }]);
    expect(vault.text('Travel.md')).toContain('type: place');
    await session.close();
    await reopened.close();
  });

  it('keeps a value the column can not hold instead of dropping it', async () => {
    const vault = new MemoryVault({
      'Tasks.md':
        '---\nkind: database\ndatabase:\n  properties:\n    - id: due\n      name: Due\n      type: date\n  views: []\n---\n',
      'Tasks/Call.md': '---\nDue: next tuesday\n---\n',
    });
    const session = await open(vault);
    const call = idOf(session, 'Call');
    expect(session.getState().pages[call]!.extra).toEqual({ Due: 'next tuesday' });
    await runAll(session, [{ type: 'page.rename', id: call, title: 'Call mum', now: 3 }]);
    expect(vault.text('Tasks/Call mum.md')).toBe('---\nDue: next tuesday\n---\n');
    await session.close();
  });

  it('keeps the time and the end of a date written in a row when the row is saved', async () => {
    const vault = new MemoryVault({
      'Tasks.md':
        '---\nkind: database\ndatabase:\n  properties:\n    - id: due\n      name: Due\n      type: date\n      dateStyle: custom\n      datePattern: ddd D MMM\n      timeStyle: 24h\n      timeZone: Europe/Lisbon\n      remind:\n        - 60\n        - 1440\n  views: []\n---\n',
      'Tasks/Call.md': '---\nDue: 2026-01-05T14:30\n---\n',
      'Tasks/Trip.md': '---\nDue: 2026-01-05/2026-01-08\nwho: Ada\n---\n',
      'Tasks/Talk.md': '---\nDue: 2026-01-05 09:00:00\n---\n',
      'Tasks/Zoned.md': '---\nDue: 2026-01-05T09:00:00Z\n---\n',
    });
    const session = await open(vault);
    const pages = session.getState().pages;
    expect(pages[idOf(session, 'Call')]!.properties).toEqual({ due: '2026-01-05T14:30' });
    expect(pages[idOf(session, 'Trip')]!.properties).toEqual({ due: '2026-01-05/2026-01-08' });
    expect(pages[idOf(session, 'Talk')]!.properties).toEqual({ due: '2026-01-05 09:00:00' });
    // a time with a zone is read as the time here, and its file keeps it as it was written
    const here = readDateText('2026-01-05T09:00:00Z');
    expect(here).toMatch(/^2026-01-0[456]T\d\d:\d\d$/);
    expect(pages[idOf(session, 'Zoned')]!.properties).toEqual({ due: here });
    expect(pages[idOf(session, 'Tasks')]!.database!.properties[0]).toMatchObject({
      dateStyle: 'custom',
      datePattern: 'ddd D MMM',
      timeStyle: '24h',
      timeZone: 'Europe/Lisbon',
      remind: [60, 1440],
    });
    await runAll(session, [
      { type: 'page.rename', id: idOf(session, 'Call'), title: 'Call mum', now: 3 },
      { type: 'page.rename', id: idOf(session, 'Trip'), title: 'Lisbon', now: 3 },
      { type: 'page.rename', id: idOf(session, 'Zoned'), title: 'Zoned call', now: 3 },
      {
        type: 'page.setProperties',
        id: idOf(session, 'Talk'),
        values: { due: '2026-01-06T09:00/2026-01-06T10:30' },
        now: 3,
      },
    ]);
    expect(vault.text('Tasks/Call mum.md')).toBe('---\nDue: 2026-01-05T14:30\n---\n');
    expect(vault.text('Tasks/Lisbon.md')).toBe('---\nDue: 2026-01-05/2026-01-08\nwho: Ada\n---\n');
    expect(vault.text('Tasks/Talk.md')).toBe('---\nDue: 2026-01-06T09:00/2026-01-06T10:30\n---\n');
    expect(vault.text('Tasks/Zoned call.md')).toBe('---\nDue: 2026-01-05T09:00:00Z\n---\n');
    const reopened = await open(vault);
    expect(reopened.getState().pages[idOf(reopened, 'Talk')]!.properties).toEqual({
      due: '2026-01-06T09:00/2026-01-06T10:30',
    });
    await session.close();
    await reopened.close();
  });

  it('writes how a date property shows and reminds into its database', async () => {
    const vault = new MemoryVault();
    const session = await open(vault);
    await runAll(session, [
      { type: 'page.create', id: 'db', parentId: null, now: 1, title: 'Plans', kind: 'database' },
      {
        type: 'database.set',
        id: 'db',
        now: 1,
        database: {
          properties: [
            {
              id: 'when',
              name: 'When',
              type: 'date',
              options: [],
              dateStyle: 'relative',
              timeStyle: '12h',
              timeZone: 'America/New_York',
              remind: [1440, 0, 0, -5],
            },
            // what only a date can have is left out of others
            { id: 'note', name: 'Note', type: 'text', options: [], timeZone: 'UTC', remind: [5] },
          ],
          views: [],
        },
      },
    ]);
    const text = vault.text('Plans.md');
    expect(text).toContain(
      '      dateStyle: relative\n      timeStyle: 12h\n      timeZone: America/New_York\n      remind:\n        - 0\n        - 1440\n',
    );
    expect(text).not.toContain('timeZone: UTC');
    const reopened = await open(vault);
    expect(reopened.getState().pages[idOf(reopened, 'Plans')]!.database!.properties).toEqual([
      {
        id: 'when',
        name: 'When',
        type: 'date',
        options: [],
        dateStyle: 'relative',
        timeStyle: '12h',
        timeZone: 'America/New_York',
        remind: [0, 1440],
      },
      { id: 'note', name: 'Note', type: 'text', options: [] },
    ]);
    await session.close();
    await reopened.close();
  });

  it('turns frontmatter into columns when a page moves into a database, and back when it leaves', async () => {
    const vault = new MemoryVault({ 'Note.md': NOTE });
    const session = await open(vault);
    const note = idOf(session, 'Note');
    await runAll(session, [
      { type: 'page.create', id: 'db', parentId: null, now: 1, title: 'Books', kind: 'database' },
      { type: 'database.set', id: 'db', database: defaultDatabase(newId), now: 1 },
    ]);
    await move(session, note, 'db');
    const db = session.getState().pages.db!.database!;
    expect(db.properties.map((prop) => [prop.name, prop.type])).toEqual([
      ['Status', 'status'],
      ['Date', 'date'],
      ['author', 'text'],
      ['rating', 'number'],
    ]);
    const row = session.getState().pages[note]!;
    expect(row.extra).toEqual({});
    expect(Object.values(row.properties).sort()).toEqual([4, '2024-05-01', 'Ursula'].sort());
    expect(vault.text('Books/Note.md')).toBe(
      '---\ndate: 2024-05-01\nauthor: Ursula\nrating: 4\n---\nA note from obsidian.\n',
    );

    await move(session, note, null);
    expect(session.getState().pages[note]!.properties).toEqual({});
    expect(vault.text('Note.md')).toBe(NOTE);
    await session.close();
  });

  it('keeps the spelling of a key added in morrow when it later fills a column', async () => {
    const vault = new MemoryVault({ 'Note.md': 'Body\n' });
    const session = await open(vault);
    const note = idOf(session, 'Note');
    // added empty first, the way the page header adds one, then filled in
    await runAll(session, [{ type: 'page.setFields', id: note, extra: { status: '' }, now: 2 }]);
    await runAll(session, [{ type: 'page.setFields', id: note, extra: { status: 'Finished' }, now: 2 }]);
    await runAll(session, [
      { type: 'page.create', id: 'db', parentId: null, now: 3, title: 'Books', kind: 'database' },
      { type: 'database.set', id: 'db', database: defaultDatabase(newId), now: 3 },
    ]);
    await move(session, note, 'db');
    expect(vault.text('Books/Note.md')).toBe('---\nstatus: Finished\n---\nBody\n');
    await session.close();
  });

  it('turns a folder of notes into a database with columns from their frontmatter', async () => {
    const vault = new MemoryVault({
      'Books/Dune.md': '---\nstatus: Read\nyear: 1965\ngenre: [sci-fi]\n---\n',
      'Books/Emma.md': '---\nstatus: Reading\nyear: 1815\n---\n',
      'Books/Kindred.md': '---\nstatus: Read\nyear: 1979\nurl: https://example.com\n---\n',
    });
    const session = await open(vault);
    const books = idOf(session, 'Books');
    const adopted = databaseFromSubpages(session.getState().pages, books, newId, () =>
      defaultDatabase(newId),
    );
    expect(adopted.database.properties.map((prop) => [prop.name, prop.type])).toEqual([
      ['status', 'select'],
      ['year', 'number'],
      ['genre', 'multiSelect'],
      ['url', 'url'],
    ]);
    expect(adopted.database.views.map((view) => view.type)).toEqual(['table', 'board']);
    expect(adopted.rows).toHaveLength(3);
    await runAll(session, [
      { type: 'page.setKind', id: books, kind: 'database', now: 2 },
      { type: 'database.set', id: books, database: adopted.database, now: 2 },
      ...adopted.rows.map((row): Command => ({ type: 'page.setFields', ...row, now: 2 })),
    ]);
    // the folder gets a note saying it is a database, the rows' files are unchanged
    expect(vault.text('Books.md')).toContain('kind: database');
    expect(vault.text('Books/Emma.md')).toBe('---\nstatus: Reading\nyear: 1815\n---\n');
    const emma = session.getState().pages[idOf(session, 'Emma')]!;
    expect(releaseRow(emma, session.getState().pages[books]!.database!)).toEqual({
      status: 'Reading',
      year: 1815,
    });
    await session.close();
  });
  it("keeps each view's wrapping in the database file next to keys it does not know", async () => {
    const vault = new MemoryVault({
      'Tasks.md':
        '---\nkind: database\nowner: Ursula\ndatabase:\n  properties: []\n  views:\n    - id: t\n      name: Table\n      type: table\n    - id: g\n      name: Gallery\n      type: gallery\n      wrap: false\n---\n',
    });
    const session = await open(vault);
    const tasks = idOf(session, 'Tasks');
    const database = session.getState().pages[tasks]!.database!;
    expect(database.views.map((view) => view.wrap)).toEqual([undefined, false]);
    await runAll(session, [
      {
        type: 'database.set',
        id: tasks,
        database: { ...database, views: database.views.map((view) => ({ ...view, wrap: true })) },
        now: 2,
      },
    ]);
    const text = vault.text('Tasks.md') ?? '';
    expect(text).toContain('owner: Ursula');
    expect(text.match(/wrap: true/g)).toHaveLength(2);
    await session.close();
    const reopened = await open(vault);
    expect(reopened.getState().pages[tasks]!.database!.views.map((view) => view.wrap)).toEqual([true, true]);
    await reopened.close();
  });
  it("keeps what each view's groups work out in the database file next to keys it does not know", async () => {
    const vault = new MemoryVault({
      'Tasks.md':
        '---\nkind: database\nowner: Ursula\ndatabase:\n  properties:\n    - id: h\n      name: Hours\n      type: number\n  views:\n    - id: b\n      name: Board\n      type: board\n      groupCalc:\n        total: sum\n        prop: h\n    - id: t\n      name: Table\n      type: table\n---\n',
    });
    const session = await open(vault);
    const tasks = idOf(session, 'Tasks');
    const database = session.getState().pages[tasks]!.database!;
    expect(database.views.map((view) => view.groupCalc)).toEqual([{ total: 'sum', prop: 'h' }, undefined]);
    await runAll(session, [
      {
        type: 'database.set',
        id: tasks,
        database: {
          ...database,
          views: database.views.map((view) =>
            view.id === 't' ? { ...view, groupCalc: { total: 'percentEmpty' as const, prop: 'h' } } : view,
          ),
        },
        now: 2,
      },
    ]);
    const text = vault.text('Tasks.md') ?? '';
    expect(text).toContain('owner: Ursula');
    expect(text).toContain('total: percentEmpty');
    await session.close();
    const reopened = await open(vault);
    expect(reopened.getState().pages[tasks]!.database!.views.map((view) => view.groupCalc)).toEqual([
      { total: 'sum', prop: 'h' },
      { total: 'percentEmpty', prop: 'h' },
    ]);
    await reopened.close();
  });
});

describe('importing notes with frontmatter', () => {
  const text =
    '---\ntitle: Real title\nicon: 🌱\ntags: [garden, ideas]\nmood: calm\n---\n# Real title\n\nBody\n';

  it('reads loose files into page fields instead of text', () => {
    const plan = planMarkdownImport(emptyWorkspace(), [{ name: 'note.md', text }], null, newId, 0);
    const page = plan.pages[0]!;
    expect(page).toMatchObject({
      title: 'Real title',
      icon: '🌱',
      tags: ['garden', 'ideas'],
      extra: { mood: 'calm' },
    });
    expect(plan.docs[page.id]).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }],
    });
  });

  it('keeps a first heading that differs from the title, and reads archives the same way', () => {
    const data = new TextEncoder().encode('---\ntitle: Short\n---\n# A longer heading\n');
    const plan = planArchiveImport(emptyWorkspace(), [{ path: 'Folder/Short.md', data }], null, newId, 0);
    const page = plan.pages.find((candidate) => candidate.title === 'Short')!;
    expect(plan.docs[page.id]!.content![0]).toMatchObject({ type: 'heading', attrs: { level: 1 } });
  });
});
