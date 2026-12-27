import { describe, expect, it } from 'vitest';
import { filterApplies, matchesFilter, sortedBy, TITLE_PROP, visibleRows, waitsForValue } from './database';
import { changeFilters, conditionsOf, copyFilter } from './filters';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type {
  DatabaseDef,
  FilterGroup,
  FilterNode,
  FilterOp,
  FilterRule,
  PageMeta,
  PropValue,
  ViewDef,
} from './model';
import { withoutProperty } from './properties';
import { groupValueOf, withoutStages } from './status';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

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
const database: DatabaseDef = {
  properties: [
    {
      id: 'diet',
      name: 'Diet',
      type: 'multiSelect',
      options: [
        { id: 'vegan', name: 'Vegan', color: 'green' },
        { id: 'nuts', name: 'Nut free', color: 'brown' },
      ],
    },
    {
      id: 'stage',
      name: 'Stage',
      type: 'status',
      options: [
        { id: 'idea', name: 'Idea', color: 'gray', group: 'todo' },
        { id: 'made', name: 'Made', color: 'green', group: 'done' },
      ],
    },
    { id: 'minutes', name: 'Minutes', type: 'number', options: [] },
    { id: 'day', name: 'Day', type: 'date', options: [] },
  ],
  views: [view],
};
const row = (title: string, properties: Record<string, PropValue>, order: number): PageMeta => ({
  ...newPageMeta({ id: title, parentId: 'db', title, properties }),
  order,
});
const rows = [
  row('Tahini', { diet: ['vegan'], stage: 'made', minutes: 10, day: '2027-01-05' }, 1),
  row('Citrus', { diet: ['vegan', 'nuts'], stage: 'idea', minutes: 5 }, 2),
  row('Gravy', { minutes: 30, day: '2027-02-01' }, 3),
];
const rule = (prop: string, op: FilterOp, value: PropValue, off?: boolean): FilterRule => ({
  id: `${prop}-${op}`,
  prop,
  op,
  value,
  ...(off ? { off } : {}),
});
const shown = (change: Partial<ViewDef>) =>
  visibleRows(rows, { ...view, ...change }, database).map((page) => page.title);

describe('filters and sorts that are kept', () => {
  it('have no say while they are off', () => {
    expect(shown({ filters: [rule('diet', 'is', 'vegan')] })).toEqual(['Tahini', 'Citrus']);
    expect(shown({ filters: [rule('diet', 'is', 'vegan', true)] })).toEqual(['Tahini', 'Citrus', 'Gravy']);
    expect(shown({ filters: [rule('diet', 'is', 'vegan', true), rule('minutes', 'gt', 8)] })).toEqual([
      'Tahini',
      'Gravy',
    ]);
    expect(shown({ sorts: [{ prop: 'minutes', dir: 'asc' }] })).toEqual(['Citrus', 'Tahini', 'Gravy']);
    expect(
      shown({
        sorts: [
          { prop: 'minutes', dir: 'asc', off: true },
          { prop: TITLE_PROP, dir: 'desc' },
        ],
      }),
    ).toEqual(['Tahini', 'Gravy', 'Citrus']);
  });

  it('let every row through until they have what they ask for', () => {
    const waiting = [
      rule('diet', 'is', []),
      rule('diet', 'isNot', []),
      rule(TITLE_PROP, 'notContains', ''),
      rule('minutes', 'gt', null),
      rule('day', 'between', ['2027-01-01', '']),
      rule('day', 'relative', null),
    ];
    for (const item of waiting) {
      expect(waitsForValue(item), item.id).toBe(true);
      expect(shown({ filters: [item] }), item.id).toHaveLength(3);
    }
    expect(waitsForValue(rule('diet', 'empty', null))).toBe(false);
    // the way it was in files from before: with nothing to compare with, whether there is a value
    expect(shown({ filters: [rule('stage', 'is', null)] })).toEqual(['Gravy']);
    expect(shown({ filters: [rule('stage', 'isNot', '')] })).toEqual(['Tahini', 'Citrus']);
  });

  it('can take any of several options', () => {
    const either = rule('stage', 'is', ['idea', groupValueOf('done')]);
    expect(rows.map((page) => matchesFilter(page, either, database))).toEqual([true, true, false]);
    expect(shown({ filters: [rule('diet', 'isNot', ['nuts', 'gone'])] })).toEqual(['Tahini', 'Gravy']);
  });

  it('stay when a view is sorted by one property from its column', () => {
    const sorts = sortedBy(
      [
        { prop: 'minutes', dir: 'desc' },
        { prop: 'day', dir: 'asc' },
      ],
      'day',
      'desc',
    );
    expect(sorts).toEqual([
      { prop: 'day', dir: 'desc' },
      { prop: 'minutes', dir: 'desc', off: true },
    ]);
  });

  it('are written to the file of the database, off only when they are', () => {
    const saved: DatabaseDef = {
      ...database,
      views: [
        {
          ...view,
          filters: [rule('diet', 'is', ['vegan', 'nuts'], true), rule('minutes', 'gt', 8)],
          sorts: [
            { prop: 'day', dir: 'desc' },
            { prop: 'minutes', dir: 'asc', off: true },
          ],
        },
      ],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Food', kind: 'database', database: saved });
    const text = renderPageText(Object.fromEntries(managedFrontmatter(page, 'Food', null)), null, 'Body\n');
    expect(text.match(/off: true/g)).toHaveLength(2);
    expect(readPageText(text).database?.views).toEqual(saved.views);
  });

  it('on a stage go when the property is no longer a status', () => {
    const filters = [rule('stage', 'is', ['idea', groupValueOf('done')]), rule('stage', 'isNot', ['made'])];
    const next = withoutStages({ ...database, views: [{ ...view, filters }] }, 'stage');
    expect(next.views[0]!.filters).toEqual([filters[1]]);
  });
});

describe('filters in groups', () => {
  const group = (id: string, match: 'all' | 'any', ...rules: FilterNode[]): FilterGroup => ({
    id,
    match,
    rules,
  });
  const vegan = rule('diet', 'is', ['vegan']);
  const nuts = rule('diet', 'is', ['nuts']);
  const long = rule('minutes', 'gt', 20);
  const quick = rule('minutes', 'lt', 8);

  it('let through what meets any one of them, or all of them', () => {
    expect(shown({ filters: [quick, long] })).toEqual([]);
    expect(shown({ filters: [quick, long], filterMatch: 'any' })).toEqual(['Citrus', 'Gravy']);
    // vegan and made, or long
    const made = group('g', 'all', vegan, rule('stage', 'is', ['made']));
    expect(shown({ filters: [made, long], filterMatch: 'any' })).toEqual(['Tahini', 'Gravy']);
    // vegan, and either nut free or long
    expect(shown({ filters: [vegan, group('g', 'any', nuts, long)] })).toEqual(['Citrus']);
    // groups in groups: quick, or long and in february
    const deep = group('a', 'any', quick, group('b', 'all', long, rule('day', 'gt', '2027-01-31')));
    expect(shown({ filters: [deep] })).toEqual(['Citrus', 'Gravy']);
  });

  it('leave out what is off, waiting or empty, wherever it is', () => {
    const waits = rule(TITLE_PROP, 'contains', '');
    expect(shown({ filters: [group('g', 'any', waits, quick)] })).toEqual(['Citrus']);
    expect(shown({ filters: [group('g', 'any', { ...long, off: true }, quick)] })).toEqual(['Citrus']);
    expect(shown({ filters: [group('g', 'any'), quick] })).toEqual(['Citrus']);
    expect(shown({ filters: [group('g', 'all', waits), quick], filterMatch: 'any' })).toEqual(['Citrus']);
    expect(shown({ filters: [{ ...group('g', 'all', quick), off: true }] })).toHaveLength(3);
    expect(filterApplies(group('g', 'any', waits, group('h', 'all')))).toBe(false);
  });

  it('are changed, copied and taken away wherever they are', () => {
    const tree = [vegan, group('g', 'any', quick, group('h', 'all', long))];
    expect(changeFilters(tree, long.id, () => [])).toEqual([
      vegan,
      group('g', 'any', quick, group('h', 'all')),
    ]);
    expect(changeFilters(tree, 'h', (node) => (node as FilterGroup).rules)).toEqual([
      vegan,
      group('g', 'any', quick, long),
    ]);
    let next = 0;
    const copy = copyFilter(tree[1]!, () => `new-${next++}`) as FilterGroup;
    expect(copy).toEqual(
      group('new-0', 'any', { ...quick, id: 'new-1' }, group('new-2', 'all', { ...long, id: 'new-3' })),
    );
  });

  it('lose the conditions on a property that is deleted, and go with the last of them', () => {
    const filters = [group('g', 'any', vegan, quick), group('h', 'all', nuts, group('i', 'any', vegan))];
    const next = withoutProperty({ ...database, views: [{ ...view, filters }] }, 'diet');
    expect(next.views[0]!.filters).toEqual([group('g', 'any', quick)]);
  });

  it('are kept in the file of the database', () => {
    const filters: FilterNode[] = [
      vegan,
      { ...group('g', 'any', quick, { ...group('h', 'all', long), off: true }), name: 'Weekday' },
    ];
    const saved: DatabaseDef = { ...database, views: [{ ...view, filters, filterMatch: 'any' }] };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Food', kind: 'database', database: saved });
    const text = renderPageText(Object.fromEntries(managedFrontmatter(page, 'Food', null)), null, 'Body\n');
    expect(readPageText(text).database?.views).toEqual(saved.views);
  });

  it('are read from a file without what makes no sense', () => {
    let deep: unknown = { ...long };
    for (let level = 0; level < 40; level++) deep = { id: `d${level}`, match: 'all', rules: [deep] };
    const read = normalizeDatabase({
      properties: [],
      views: [
        {
          ...view,
          filterMatch: 'some',
          filters: [
            { id: 'g', match: 'maybe', rules: [quick, { id: 'x' }, 'words'] },
            { match: 'any', rules: [quick] },
            deep,
          ],
        },
      ],
    })!.views[0]!;
    expect(read.filterMatch).toBeUndefined();
    expect(read.filters[0]).toEqual(group('g', 'all', quick));
    expect(read.filters).toHaveLength(2);
    expect(conditionsOf(read.filters)).toEqual([quick]);
  });
});
