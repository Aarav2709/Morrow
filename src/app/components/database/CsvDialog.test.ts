// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { childrenOf } from '../../../core/tree';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import type { WorkspaceSession as Session } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { openDialog, getUi } from '../../ui';
import { setSession } from '../../workspace';
import { CsvDialog } from './CsvDialog';

let root: ReturnType<typeof createRoot> | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function start(): Promise<Session> {
  let seq = 0;
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  setSession(opened.value);
  const seeded = opened.value.executeAll([
    {
      type: 'page.create',
      id: 'db',
      parentId: null,
      title: 'Books',
      kind: 'database',
      now: 1,
      database: {
        properties: [{ id: 'pages', name: 'Pages', type: 'number', options: [] }],
        views: [],
      },
    },
    { type: 'page.create', id: 'dune', parentId: 'db', title: 'Dune', now: 1, properties: { pages: 1 } },
  ]);
  if (!seeded.ok) throw new Error(seeded.error);
  return opened.value;
}

async function render(props: Parameters<typeof CsvDialog>[0]): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(CsvDialog, props)));
}

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

describe('the csv dialog', () => {
  it('maps a column by hand and fills the row a line names', async () => {
    const session = await start();
    const header = ['Title', 'Length', 'Shelf'];
    const rows = [
      ['Dune', '412', 'Sci-fi'],
      ['Emma', 'long', 'Classics'],
    ];
    openDialog({ kind: 'csv', fileName: 'books.csv', header, rows, dropped: 0, into: { dbId: 'db' } });
    await render({ fileName: 'books.csv', header, rows, dropped: 0, into: { dbId: 'db' } });
    expect(document.body.querySelector('h2')?.textContent).toBe('Import books.csv into Books');
    // Length has no property of that name, so it starts as a new one, and is mapped onto Pages by hand
    const length = document.body.querySelector<HTMLButtonElement>('[aria-label="Where Length goes"]')!;
    expect(length.textContent).toBe('New property');
    await act(async () => length.click());
    await act(async () => button('PagesNumber').click());
    expect(length.textContent).toBe('Pages');
    expect(document.body.textContent).toContain("Cells that can't be read as Number: 1.");
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Update rows with the same name"]')!
        .click(),
    );
    expect(document.body.querySelector('.csv-summary')?.textContent).toBe(
      'Rows to add: 1 · Rows to update: 1',
    );
    await act(async () => button('Import').click());
    const state = session.getState();
    const shelf = state.pages.db!.database!.properties.find((prop) => prop.name === 'Shelf')!;
    expect(state.pages.dune!.properties.pages).toBe(412);
    expect(childrenOf(state.pages, 'db').map((row) => row.title)).toEqual(['Dune', 'Emma']);
    const emma = childrenOf(state.pages, 'db')[1]!;
    expect(emma.properties[shelf.id]).toBe(shelf.options.find((option) => option.name === 'Classics')!.id);
    expect(emma.properties.pages).toBeUndefined();
    expect(getUi().dialog).toBeNull();
    await session.close();
  });

  it('leaves the database and its rows as they were when the file says nothing new', async () => {
    const session = await start();
    const before = session.getState().pages;
    const header = ['Name', 'Pages'];
    const rows = [['dune', '1']];
    await render({ fileName: 'books.csv', header, rows, dropped: 0, into: { dbId: 'db' } });
    await act(async () =>
      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Update rows with the same name"]')!
        .click(),
    );
    await act(async () => button('Import').click());
    const after = session.getState().pages;
    expect(after.db).toBe(before.db);
    expect(after.dune).toBe(before.dune);
    expect(childrenOf(after, 'db')).toHaveLength(1);
    await session.close();
  });

  it('makes a csv picked on its own a database named as typed', async () => {
    const session = await start();
    const header = ['Task', 'Due'];
    const rows = [['Call', '2024-03-05']];
    await render({ fileName: 'todo.csv', header, rows, dropped: 7, into: { parentId: null } });
    expect(document.body.textContent).toContain('Only the first 1 lines are imported, 7 more are left out.');
    const name = document.body.querySelector<HTMLInputElement>('.csv-dialog input.text-input')!;
    expect(name.value).toBe('todo');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(name, 'Errands');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Import').click());
    const made = Object.values(session.getState().pages).find((page) => page.title === 'Errands')!;
    expect(made.kind).toBe('database');
    expect(made.database!.properties.map((prop) => [prop.name, prop.type])).toEqual([['Due', 'date']]);
    expect(childrenOf(session.getState().pages, made.id).map((row) => row.title)).toEqual(['Call']);
    await session.close();
  });
});
