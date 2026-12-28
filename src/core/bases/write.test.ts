import { describe, expect, it } from 'vitest';
import { applyCommand } from '../commands';
import { emptyWorkspace, newPageMeta } from '../model';
import type { PropDef, WorkspaceState } from '../model';
import { Vault } from './vault';
import { rowProperty, setByName, writtenValue } from './write';

const prop = (id: string, name: string, type: PropDef['type']): PropDef => ({ id, name, type, options: [] });

const state: WorkspaceState = {
  ...emptyWorkspace(),
  pages: {
    note: newPageMeta({
      id: 'note',
      parentId: null,
      title: 'Dune',
      extra: { Rating: 4, author: '[[Frank Herbert]]' },
    }),
    books: newPageMeta({
      id: 'books',
      parentId: null,
      title: 'Books',
      kind: 'database',
      database: {
        properties: [
          prop('p1', 'Status', 'select'),
          prop('p2', 'Pages', 'number'),
          prop('p3', 'Made', 'createdTime'),
        ],
        views: [],
      },
    }),
    row: newPageMeta({ id: 'row', parentId: 'books', title: 'Emma', extra: { pages: 'many' } }),
  },
};

const set = (id: string, values: Record<string, unknown>) => {
  let next = state;
  let made = 0;
  for (const command of setByName(state, id, values, 5, () => `new${++made}`)) {
    const result = applyCommand(next, command);
    if (!result.ok) throw new Error(result.error);
    next = result.value.state;
  }
  return next.pages;
};

describe('changing properties by the names a base has for them', () => {
  it('writes the frontmatter of a page, under the key it is written with', () => {
    expect(set('note', { rating: 5, started: '2026-11-02' }).note!.extra).toEqual({
      Rating: 5,
      author: '[[Frank Herbert]]',
      started: '2026-11-02',
    });
    expect(set('note', { rating: undefined }).note!.extra).toEqual({ author: '[[Frank Herbert]]' });
  });

  it('knows tags, and leaves what kind of page it is alone', () => {
    expect(set('note', { tags: ['Book', '#scifi'] }).note!.tags).toEqual(['Book', 'scifi']);
    expect(set('note', { icon: 'x', cover: 'y' }).note).toMatchObject({ icon: null, cover: null });
  });

  it('writes the property of a database in one of its rows, with an option it did not have', () => {
    const pages = set('row', { status: 'Reading' });
    const [status] = pages.books!.database!.properties;
    expect(status!.options.map((option) => option.name)).toEqual(['Reading']);
    expect(pages.row!.properties.p1).toBe(status!.options[0]!.id);
    // the row has something else under this name, which is what the base shows
    expect(rowProperty(state, 'row', 'pages')).toBeNull();
    expect(set('row', { pages: 474 }).row).toMatchObject({ extra: { pages: 474 }, properties: {} });
    expect(setByName(state, 'row', { made: '2026-01-01' }, 5, () => 'x')).toEqual([]);
  });
});

describe('a value as frontmatter holds it', () => {
  const vault = new Vault(state, { pathOf: () => 'Dune.md', files: [] });
  const written = (raw: unknown) => writtenValue(vault.read(raw));

  it('stays what it was written as', () => {
    for (const raw of [
      'words',
      4,
      true,
      '2026-11-02',
      '2026-11-02T09:30:15',
      '[[Frank Herbert]]',
      ['a', 'b'],
    ])
      expect(written(raw)).toEqual(raw);
  });

  it('is nothing where there is nothing', () => {
    expect(writtenValue(null)).toBeUndefined();
    expect(writtenValue('')).toBeUndefined();
    expect(writtenValue([null, 'a'])).toEqual(['a']);
  });
});
