import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { findDatabaseOf, linkedView, mergedTabs, rowsOf, sourceTab } from './database';
import { normalizeDatabase } from './migrations';
import { emptyWorkspace, newPageMeta } from './model';
import type { DatabaseDef, ViewDef, WorkspaceState } from './model';
import { fieldsForMove, withoutProperty } from './properties';
import { managedFrontmatter } from './vault/pageFile';

const view = (id: string, name: string, type: ViewDef['type'] = 'table'): ViewDef => ({
  id,
  name,
  type,
  filters: [],
  sorts: [],
  groupBy: null,
  dateProp: null,
  hidden: [],
});
const books: DatabaseDef = {
  properties: [{ id: 'n', name: 'Number', type: 'uniqueId', options: [] }],
  views: [view('b1', 'Table')],
};
const films: DatabaseDef = {
  properties: [{ id: 'd', name: 'Director', type: 'text', options: [] }],
  views: [view('f1', 'Table'), view('f2', 'Shelf', 'list'), { ...view('f3', 'Other page'), linked: true }],
};

let count = 0;
const newId = () => `new${++count}`;

function workspace(): WorkspaceState {
  const commands: Command[] = [
    {
      type: 'page.create',
      id: 'books',
      parentId: null,
      now: 1,
      title: 'Books',
      kind: 'database',
      database: books,
    },
    {
      type: 'page.create',
      id: 'films',
      parentId: null,
      now: 1,
      title: 'Films',
      kind: 'database',
      database: films,
    },
    { type: 'page.create', id: 'dune', parentId: 'books', now: 2, title: 'Dune' },
    { type: 'page.create', id: 'alien', parentId: 'films', now: 2, title: 'Alien' },
  ];
  return commands.reduce(apply, emptyWorkspace());
}
function apply(state: WorkspaceState, command: Command): WorkspaceState {
  const result = applyCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.value.state;
}

describe('deleting a property', () => {
  it('takes it out of every view and leaves what else the database has as it was', () => {
    const database: DatabaseDef = {
      properties: films.properties,
      views: [{ ...view('f1', 'Table'), sorts: [{ prop: 'd', dir: 'asc' }], hidden: ['d'], groupBy: 'd' }],
      uniqueNames: true,
      openIn: 'side',
      titleName: 'Film',
      description: 'What we saw',
      layout: { d: 'side', other: 'top' },
    };
    const page = newPageMeta({ id: 'films', parentId: null, kind: 'database', database });
    expect(normalizeDatabase(managedFrontmatter(page, 'Films', null).get('database'))).toEqual(database);
    expect(withoutProperty(database, 'd')).toEqual({
      ...database,
      layout: { other: 'top' },
      properties: [],
      views: [view('f1', 'Table')],
    });
  });
});

describe('views of another database', () => {
  it('make a merged database a source of the other instead of one of its rows', () => {
    let state = workspace();
    const tabs = mergedTabs(books, { id: 'films', title: 'Films', database: films }, newId);
    expect(tabs.map((tab) => [tab.name, tab.type, tab.source, tab.sourceView])).toEqual([
      ['Films: Table', 'table', 'films', 'f1'],
      ['Films: Shelf', 'list', 'films', 'f2'],
    ]);
    const merged = { ...books, views: [...books.views, ...tabs] };
    state = apply(state, { type: 'database.set', id: 'books', database: merged, now: 3 });
    expect(fieldsForMove(state.pages, 'films', 'books', newId)).toBeNull();
    state = apply(state, { type: 'page.move', id: 'films', parentId: 'books' });
    expect(rowsOf(state, 'books').map((row) => row.id)).toEqual(['dune']);
    expect(rowsOf(state, 'films').map((row) => row.id)).toEqual(['alien']);
    expect(findDatabaseOf(state, state.pages.films!)).toBeNull();
    // it is no row, so it gets no number of its own either
    expect(state.pages.films!.properties).toEqual({});
    // merged again, the tabs are there already
    expect(mergedTabs(merged, { id: 'films', title: 'Films', database: films }, newId)).toEqual([]);
  });

  it('keep where their rows come from in the file', () => {
    const own = linkedView(films, 'Books', newId);
    const tab = sourceTab('films', own, 'Films', newId);
    const page = newPageMeta({
      id: 'books',
      parentId: null,
      kind: 'database',
      database: { ...books, views: [...books.views, tab] },
    });
    const read = normalizeDatabase(managedFrontmatter(page, 'Books', null).get('database'))!;
    expect(read.views[1]).toMatchObject({ name: 'Films', source: 'films', sourceView: own.id });
  });
});
