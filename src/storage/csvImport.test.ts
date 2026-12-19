import { describe, expect, it } from 'vitest';
import type { Command } from '../core/commands';
import { applyCsvMapping, databaseFromCsv } from '../core/csvMerge';
import type { CsvTarget } from '../core/csvMerge';
import { rowsOf } from '../core/database';
import type { PageId } from '../core/model';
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

const BOOKS =
  '---\nkind: database\ndatabase:\n  properties:\n    - id: status\n      name: Status\n      type: select\n      options:\n        - id: read\n          name: Read\n          color: green\n    - id: pages\n      name: Pages\n      type: number\n  views:\n    - id: t\n      name: Table\n      type: table\n---\n';

describe('a csv merged into a database on disk', () => {
  it("fills the rows it names in their files, keeping what it doesn't map, and adds the rest", async () => {
    const vault = new MemoryVault({
      'Books.md': BOOKS,
      'Books/Dune.md': '---\nStatus: Read\nowner: Ursula\n---\nA long book.\n',
    });
    const session = await open(vault);
    const books = idOf(session, 'Books');
    const header = ['Title', 'Length', 'Shelf', 'Ignored'];
    const lines = [
      ['dune', '412', 'Sci-fi', 'x'],
      ['Emma', '474', 'Classics', 'y'],
    ];
    const mapping: CsvTarget[] = [
      { kind: 'title' },
      { kind: 'prop', id: 'pages' },
      { kind: 'new', name: 'Shelf', type: 'select' },
      { kind: 'skip' },
    ];
    const state = session.getState();
    const merged = applyCsvMapping(
      state.pages[books]!.database!,
      header,
      lines,
      mapping,
      newId,
      rowsOf(state, books),
    );
    await runAll(session, [
      { type: 'database.set', id: books, database: merged.database, now: 2 },
      ...merged.rows.map((row, index): Command => ({
        type: 'page.create',
        id: newId(),
        parentId: books,
        now: 2,
        title: row.title,
        properties: row.values,
        index: 1 + index,
      })),
      ...merged.updates.map((update): Command => ({
        type: 'page.setProperties',
        id: update.id,
        values: update.values,
        now: 2,
      })),
    ]);
    expect(vault.text('Books/Dune.md')).toBe(
      '---\nStatus: Read\nowner: Ursula\nPages: 412\nShelf: Sci-fi\n---\nA long book.\n',
    );
    expect(vault.text('Books/Emma.md')).toBe('---\nPages: 474\nShelf: Classics\n---\n');
    await session.close();

    // and read back as the same values
    const again = await open(vault);
    const database = again.getState().pages[idOf(again, 'Books')]!.database!;
    const shelf = database.properties.find((prop) => prop.name === 'Shelf')!;
    expect(shelf.type).toBe('select');
    expect(shelf.options.map((option) => option.name)).toEqual(['Sci-fi', 'Classics']);
    const emma = again.getState().pages[idOf(again, 'Emma')]!;
    expect(emma.properties).toEqual({
      pages: 474,
      [shelf.id]: shelf.options.find((option) => option.name === 'Classics')!.id,
    });
    expect(again.getState().pages[idOf(again, 'Dune')]!.extra).toEqual({ owner: 'Ursula' });
    await again.close();
  });

  it('writes a csv made a database of its own and reads it back', async () => {
    const vault = new MemoryVault({});
    const session = await open(vault);
    const made = databaseFromCsv(
      ['Name', 'Due', 'Done', 'Notes'],
      [
        ['Call', '2024-03-05', '1', 'ignored'],
        ['Write', '', 'no', 'ignored'],
      ],
      [
        { kind: 'title' },
        { kind: 'new', name: 'Due', type: 'date' },
        { kind: 'new', name: 'Done', type: 'checkbox' },
        { kind: 'skip' },
      ],
      newId,
    );
    await runAll(session, [
      {
        type: 'page.create',
        id: 'db',
        parentId: null,
        now: 1,
        title: 'Tasks',
        kind: 'database',
        database: made.database,
      },
      ...made.rows.map((row, index): Command => ({
        type: 'page.create',
        id: `row${index}`,
        parentId: 'db',
        now: 1,
        title: row.title,
        properties: row.values,
        index,
      })),
    ]);
    expect(vault.text('Tasks/Call.md')).toBe('---\nDue: 2024-03-05\nDone: true\n---\n');
    // an unchecked box is what a row without one already has, so nothing is written for it
    expect(vault.text('Tasks/Write.md')).toBe('');
    await session.close();
    const again = await open(vault);
    const database = again.getState().pages[idOf(again, 'Tasks')]!.database!;
    expect(database.properties.map((prop) => [prop.name, prop.type])).toEqual([
      ['Due', 'date'],
      ['Done', 'checkbox'],
    ]);
    expect(database.views.map((view) => view.type)).toEqual(['table', 'calendar']);
    await again.close();
  });
});
