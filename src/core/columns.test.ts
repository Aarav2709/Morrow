import { describe, expect, it } from 'vitest';
import { moveKey, placeColumn, TITLE_PROP, viewColumns, wrapsValues } from './database';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { DatabaseDef, PropDef, ViewDef } from './model';
import { managedFrontmatter } from './vault/pageFile';

const prop = (id: string): PropDef => ({ id, name: id, type: 'text', options: [] }) as PropDef;
const view: ViewDef = {
  id: 'v',
  name: 'Table',
  type: 'table',
  filters: [],
  sorts: [],
  groupBy: null,
  dateProp: null,
  hidden: [],
};

describe('database columns', () => {
  it('keep the order they were dragged into, the name column included', () => {
    const props = [prop('a'), prop('b'), prop('c')];
    const keys = (columns: ReturnType<typeof viewColumns>) =>
      columns.map((column) => (column === TITLE_PROP ? TITLE_PROP : column.id));
    expect(keys(viewColumns(view, props))).toEqual(['title', 'a', 'b', 'c']);
    const moved = moveKey(keys(viewColumns(view, props)), 'title', 'c');
    expect(moved).toEqual(['a', 'b', 'title', 'c']);
    // a property added later goes after the ones in the saved order
    expect(keys(viewColumns({ ...view, columns: moved }, [...props, prop('d')]))).toEqual([
      'a',
      'b',
      'title',
      'c',
      'd',
    ]);
  });

  it('read the saved order back from the file', () => {
    const database = normalizeDatabase({
      properties: [],
      views: [{ id: 'v', name: 'Table', type: 'table', columns: ['b', 'title', 7] }],
    });
    expect(database?.views[0]?.columns).toEqual(['b', 'title']);
  });
});

describe('the properties a view shows', () => {
  const props = [prop('a'), prop('b'), prop('c')];

  it('move to a place among the properties, the name column staying where it is', () => {
    const ordered = { ...view, columns: ['a', 'title', 'b', 'c'] };
    // down past the name column, which the panel does not list
    expect(placeColumn(ordered, props, 'a', 1)).toEqual(['title', 'b', 'a', 'c']);
    // to the end and to the start
    expect(placeColumn(ordered, props, 'a', 2)).toEqual(['title', 'b', 'c', 'a']);
    expect(placeColumn(ordered, props, 'c', 0)).toEqual(['c', 'a', 'title', 'b']);
    // past either end it stops there, and the name column itself is not moved
    expect(placeColumn(ordered, props, 'c', 9)).toEqual(['a', 'title', 'b', 'c']);
    expect(placeColumn(ordered, props, 'title', 0)).toEqual(['a', 'title', 'b', 'c']);
    // a view with no saved order starts from the database's
    expect(placeColumn(view, props, 'c', 0)).toEqual(['title', 'c', 'a', 'b']);
  });

  it('wrap on cards and stay on one line in tables and lists unless the view says otherwise', () => {
    expect(wrapsValues(view)).toBe(false);
    expect(wrapsValues({ ...view, type: 'list' })).toBe(false);
    expect(wrapsValues({ ...view, type: 'board' })).toBe(true);
    expect(wrapsValues({ ...view, type: 'gallery' })).toBe(true);
    expect(wrapsValues({ ...view, wrap: true })).toBe(true);
    expect(wrapsValues({ ...view, type: 'gallery', wrap: false })).toBe(false);
  });

  it('keep whether each view wraps through the file', () => {
    const database: DatabaseDef = {
      properties: props,
      views: [
        { ...view, id: 't', wrap: true, hidden: ['b'], columns: ['c', 'title', 'a', 'b'] },
        { ...view, id: 'g', type: 'gallery', wrap: false },
        { ...view, id: 'l', type: 'list' },
      ],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
    const written = managedFrontmatter(page, 'Tasks', null).get('database') as Record<string, unknown>;
    const views = written.views as Array<Record<string, unknown>>;
    expect(views.map((item) => item.wrap)).toEqual([true, false, undefined]);
    const read = normalizeDatabase(written);
    expect(read?.views).toEqual(database.views);
    // anything but true or false is left out
    const odd = normalizeDatabase({
      properties: [],
      views: [{ id: 'v', name: 'T', type: 'table', wrap: 'yes' }],
    });
    expect(odd?.views[0]).not.toHaveProperty('wrap');
  });
});
