import { describe, expect, it } from 'vitest';
import { relationRenameUpdates } from './backRelations';
import { descendantsOf, foldTree, rowTree, withRelationPair } from './hierarchy';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { DatabaseDef, PageMeta, PropDef, PropValue, WorkspaceState } from './model';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const relation = (id: string, backProp: string): PropDef => ({
  id,
  name: id,
  type: 'relation',
  options: [],
  relation: 'db',
  backProp,
});
const database: DatabaseDef = {
  properties: [relation('parent', 'children'), relation('children', 'parent')],
  views: [],
  subItems: { parent: 'parent', children: 'children' },
};
const row = (id: string, title: string, parent?: string | string[]) =>
  newPageMeta({ id, parentId: 'db', title, properties: parent ? { parent: [parent].flat() } : {} });
const shape = (entries: ReturnType<typeof rowTree>) =>
  entries.map((entry) => `${entry.row.id}:${entry.depth}`);

describe('sub-items', () => {
  const rows = [
    row('a', 'Launch'),
    row('b', 'Write copy', 'Launch'),
    row('c', 'Ship'),
    row('d', 'Proofread', 'write copy'),
    row('e', 'Design', 'Launch'),
  ];

  it('nest each row under its parent, keeping the order rows came in among the ones under a parent', () => {
    const tree = rowTree(rows, database);
    expect(shape(tree)).toEqual(['a:0', 'b:1', 'd:2', 'e:1', 'c:0']);
    expect(tree.find((entry) => entry.row.id === 'a')?.childCount).toBe(2);
    expect(tree.find((entry) => entry.row.id === 'b')?.parentId).toBe('a');
    expect(descendantsOf('a', tree)).toEqual(['b', 'd', 'e']);
  });

  it('show every row at the top level while the database has no sub-items', () => {
    const { subItems: _off, ...flat } = database;
    expect(shape(rowTree(rows, flat))).toEqual(['a:0', 'b:0', 'c:0', 'd:0', 'e:0']);
  });

  it('show a row whose parent is filtered out at the top level', () => {
    const shown = rows.filter((item) => item.id !== 'a');
    expect(shape(rowTree(shown, database, rows))).toEqual(['b:0', 'd:1', 'c:0', 'e:0']);
  });

  it('fold the rows under a row until it is expanded, at any depth', () => {
    const tree = rowTree(rows, database);
    expect(shape(foldTree(tree, new Set()))).toEqual(['a:0', 'c:0']);
    expect(shape(foldTree(tree, new Set(['a'])))).toEqual(['a:0', 'b:1', 'e:1', 'c:0']);
    expect(shape(foldTree(tree, new Set(['a', 'b'])))).toEqual(['a:0', 'b:1', 'd:2', 'e:1', 'c:0']);
    // a row expanded under a folded one stays hidden with it
    expect(shape(foldTree(tree, new Set(['b'])))).toEqual(['a:0', 'c:0']);
  });

  it('break rows that name each other as parents where the loop closes, and never nest a row in itself', () => {
    const loop = [row('x', 'X', 'Y'), row('y', 'Y', 'X'), row('z', 'Z', 'Z')];
    expect(shape(rowTree(loop, database))).toEqual(['z:0', 'x:0', 'y:1']);
  });

  it('take the first of two rows with the same name as the parent, and the first parent that is a row', () => {
    const twins = [row('a', 'Plan'), row('b', 'Plan'), row('c', 'Step', ['Nowhere', 'plan'])];
    const tree = rowTree(twins, database);
    expect(shape(tree)).toEqual(['a:0', 'c:1', 'b:0']);
  });

  it('are kept in the database file and dropped once either relation is gone', () => {
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
    const frontmatter = Object.fromEntries(managedFrontmatter(page, 'Tasks', null));
    expect((frontmatter.database as Record<string, unknown>).subItems).toEqual({
      parent: 'parent',
      children: 'children',
    });
    const read = readPageText(renderPageText(frontmatter, null, 'Body\n'));
    expect(read.database).toEqual(database);
    expect(
      normalizeDatabase({ ...database, properties: [database.properties[0]] })?.subItems,
    ).toBeUndefined();
    expect(
      normalizeDatabase({ ...database, subItems: { parent: 'parent', children: 'parent' } })?.subItems,
    ).toBeUndefined();
    expect(
      normalizeDatabase({
        ...database,
        properties: [database.properties[0], { id: 'children', name: 'Sub', type: 'text', options: [] }],
      })?.subItems,
    ).toBeUndefined();
  });
});

describe('the relations sub-items and dependencies are kept in', () => {
  const view = {
    id: 'v',
    name: 'Table',
    type: 'table' as const,
    filters: [],
    sorts: [],
    groupBy: null,
    dateProp: null,
    hidden: ['x'],
  };
  let next = 0;
  const newId = () => `new${++next}`;

  it('are made pointing at each other and hidden from the views, with names no other property has', () => {
    const start: DatabaseDef = {
      properties: [{ id: 'x', name: 'Parent item', type: 'text', options: [] }],
      views: [view],
    };
    const { database: made, ids } = withRelationPair(start, 'db', ['Parent item', 'Sub-items'], newId);
    expect(ids).toEqual(['new1', 'new2']);
    expect(made.properties.slice(1)).toEqual([
      { id: 'new1', name: 'Parent item 2', type: 'relation', options: [], relation: 'db', backProp: 'new2' },
      { id: 'new2', name: 'Sub-items', type: 'relation', options: [], relation: 'db', backProp: 'new1' },
    ]);
    expect(made.views[0]!.hidden).toEqual(['x', 'new1', 'new2']);
  });

  it('are found again by their names when they are already there', () => {
    const again = withRelationPair(database, 'db', ['PARENT', 'children'], newId);
    expect(again.ids).toEqual(['parent', 'children']);
    expect(again.database).toBe(database);
    // a pair by other names is someone's own relation and is left to them
    expect(withRelationPair(database, 'db', ['Blocked by', 'Blocking'], newId).ids).toEqual(['new3', 'new4']);
  });
});

describe('a renamed row', () => {
  const db = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
  const other = newPageMeta({
    id: 'notes',
    parentId: null,
    title: 'Notes',
    kind: 'database',
    database: {
      properties: [{ id: 'task', name: 'Task', type: 'relation', options: [], relation: 'db' }],
      views: [],
    },
  });
  const state = (...rows: PageMeta[]): WorkspaceState => ({
    pages: Object.fromEntries([db, other, ...rows].map((page) => [page.id, page])),
    docs: {},
  });
  const note = (id: string, task: PropValue) =>
    newPageMeta({ id, parentId: 'notes', title: id, properties: { task } });

  it('keeps the links to it, in its own database and in others that relate to it', () => {
    const parent = row('p', 'Launch');
    const child = row('c', 'Copy', ['Launch', 'Other']);
    const prior = state(parent, child, note('n', ['launch']));
    const next = state({ ...parent, title: 'Release' }, child, note('n', ['launch']));
    expect(relationRenameUpdates(prior, next, ['p'])).toEqual([
      { id: 'c', values: { parent: ['Release', 'Other'] } },
      { id: 'n', values: { task: ['Release'] } },
    ]);
  });

  it('leaves the links alone while another row had the same name', () => {
    const prior = state(row('p', 'Launch'), row('q', 'Launch'), row('c', 'Copy', 'Launch'));
    const next = state(row('p', 'Release'), row('q', 'Launch'), row('c', 'Copy', 'Launch'));
    expect(relationRenameUpdates(prior, next, ['p'])).toEqual([]);
  });

  it('still changes the link back from a row it links to through a two-way relation', () => {
    const parent = (title: string) =>
      newPageMeta({ id: 'p', parentId: 'db', title, properties: { children: ['Copy'] } });
    const prior = state(parent('Launch'), row('q', 'Launch'), row('c', 'Copy', 'Launch'));
    const next = state(parent('Release'), row('q', 'Launch'), row('c', 'Copy', 'Launch'));
    expect(relationRenameUpdates(prior, next, ['p'])).toEqual([{ id: 'c', values: { parent: ['Release'] } }]);
  });

  it('gives a row it links to through a two-way relation its new name when that row had lost the old one', () => {
    // two sub-items added without names are listed once as Untitled, which the first one named took
    const parent = newPageMeta({
      id: 'p',
      parentId: 'db',
      title: 'Launch',
      properties: { children: ['Copy'] },
    });
    const prior = state(parent, row('c', 'Copy', 'Launch'), row('d', '', 'Launch'));
    const next = state(parent, row('c', 'Copy', 'Launch'), row('d', 'Design', 'Launch'));
    expect(relationRenameUpdates(prior, next, ['d'])).toEqual([
      { id: 'p', values: { children: ['Copy', 'Design'] } },
    ]);
  });

  it('renames the links an earlier rename wrote again, even through a name another row has', () => {
    // Tasks typed over as Taskz passes through Task, the name of another row
    const notes = (task: string) => note('n', [task]);
    const prior = state(row('p', 'Task'), row('q', 'Task'), notes('Task'));
    const next = state(row('p', 'Taskz'), row('q', 'Task'), notes('Task'));
    expect(relationRenameUpdates(prior, next, ['p'])).toEqual([]);
    const earlier = new Map([['p', { title: 'Task', links: [{ id: 'n', prop: 'task' }] }]]);
    expect(relationRenameUpdates(prior, next, ['p'], earlier)).toEqual([
      { id: 'n', values: { task: ['Taskz'] } },
    ]);
    // links written under another title are not the row's any more
    const stale = new Map([['p', { title: 'Tasks', links: [{ id: 'n', prop: 'task' }] }]]);
    expect(relationRenameUpdates(prior, next, ['p'], stale)).toEqual([]);
  });
});
