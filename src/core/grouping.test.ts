import { describe, expect, it } from 'vitest';
import {
  arrangeGroups,
  columnTotal,
  groupRows,
  groupValue,
  linkedView,
  moveGroup,
  NO_VALUE_GROUP,
  subGroups,
} from './database';
import { newPageMeta } from './model';
import type { DatabaseDef, ViewDef } from './model';

const database: DatabaseDef = {
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'todo', name: 'To do', color: 'gray' },
        { id: 'doing', name: 'Doing', color: 'blue' },
        { id: 'done', name: 'Done', color: 'green' },
      ],
    },
  ],
  views: [],
};
const row = (id: string, status: string | null) =>
  newPageMeta({ id, parentId: 'db', properties: status ? { status } : {} });
const view: ViewDef = {
  id: 'v',
  name: 'Table',
  type: 'table',
  filters: [],
  sorts: [],
  groupBy: 'status',
  dateProp: null,
  hidden: [],
};

describe('grouping a view', () => {
  const groups = groupRows([row('a', 'todo'), row('b', 'done'), row('c', null)], 'status', database);

  it('puts the groups in the view order, leaving out hidden and empty ones', () => {
    const arranged = arrangeGroups(groups, {
      ...view,
      groupOrder: ['done', 'todo'],
      hiddenGroups: [NO_VALUE_GROUP],
      hideEmptyGroups: true,
    });
    expect(arranged.map((group) => group.key)).toEqual(['done', 'todo']);
  });

  it('moves a group a place up', () => {
    expect(moveGroup(groups, view, 'done', -1)).toEqual([NO_VALUE_GROUP, 'todo', 'done', 'doing']);
  });
});

describe('a dashboard', () => {
  it('works out its numbers and counts rows by month', async () => {
    const { widgetNumber, rowsByMonth } = await import('./database');
    const rows = [
      newPageMeta({ id: 'a', parentId: 'db', properties: { hours: 2, due: '2026-11-03' } }),
      newPageMeta({ id: 'b', parentId: 'db', properties: { hours: 4, due: '2026-10-20' } }),
    ];
    expect(widgetNumber({ id: 'w', kind: 'count', prop: null }, rows)).toBe(2);
    expect(widgetNumber({ id: 'w', kind: 'sum', prop: 'hours' }, rows)).toBe(6);
    expect(widgetNumber({ id: 'w', kind: 'average', prop: 'hours' }, rows)).toBe(3);
    const months = rowsByMonth(rows, 'due', new Date(2026, 10, 18));
    expect(months).toHaveLength(12);
    expect(months.slice(-2)).toEqual([
      { month: '2026-10', count: 1 },
      { month: '2026-11', count: 1 },
    ]);
  });
});

describe('sub-groups', () => {
  const withOwner: DatabaseDef = {
    ...database,
    properties: [
      ...database.properties,
      { id: 'done', name: 'Done', type: 'checkbox', options: [] },
      {
        id: 'owner',
        name: 'Owner',
        type: 'multiSelect',
        options: [
          { id: 'ann', name: 'Ann', color: 'blue' },
          { id: 'bo', name: 'Bo', color: 'pink' },
        ],
      },
    ],
  };
  const rows = [
    newPageMeta({ id: 'a', parentId: 'db', properties: { status: 'todo', owner: ['ann'] } }),
    newPageMeta({ id: 'b', parentId: 'db', properties: { status: 'todo', owner: ['ann', 'bo'] } }),
  ];

  it('splits rows again by a second property, leaving out sub-groups with no rows', () => {
    const subs = subGroups(rows, { ...view, subGroupBy: 'owner' }, withOwner);
    expect(subs.map((group) => [group.label, group.rows.map((row) => row.id)])).toEqual([
      ['Ann', ['a', 'b']],
      ['Bo', ['b']],
    ]);
  });

  it('has no sub-groups without a group, or by the property it already groups by', () => {
    expect(subGroups(rows, { ...view, groupBy: null, subGroupBy: 'owner' }, withOwner)).toEqual([]);
    expect(subGroups(rows, { ...view, subGroupBy: 'status' }, withOwner)).toEqual([]);
  });

  it('gives the value a row takes to go into a group', () => {
    const [status, done, owner] = withOwner.properties;
    expect(groupValue(status!, 'todo')).toBe('todo');
    expect(groupValue(owner!, 'ann')).toEqual(['ann']);
    expect(groupValue(done!, 'true')).toBe(true);
    expect(groupValue(status!, null)).toBeNull();
  });
});

describe('linked views', () => {
  it('names a linked view for its page, with a number when the name is taken', () => {
    let n = 0;
    const id = () => `id${n++}`;
    const first = linkedView(database, 'Dashboard', id);
    expect(first).toMatchObject({ name: 'Dashboard', type: 'table', linked: true });
    const second = linkedView({ ...database, views: [first] }, 'dashboard', id);
    expect(second.name).toBe('dashboard 2');
    expect(linkedView(database, '  ', id).name).toBe('Linked view');
  });
});

describe('column totals', () => {
  const costs: DatabaseDef = {
    properties: [
      { id: 'h', name: 'Hours', type: 'number', options: [] },
      { id: 'pay', name: 'Pay', type: 'formula', options: [], formula: 'prop("Hours") * 10' },
    ],
    views: [],
  };
  const rows = [2, 3, null].map((hours, i) =>
    newPageMeta({ id: `r${i}`, parentId: 'db', properties: hours === null ? {} : { h: hours } }),
  );

  it('counts rows and the ones with a value or without', () => {
    expect(columnTotal('count', rows, 'h', costs)).toBe(3);
    expect(columnTotal('filled', rows, 'h', costs)).toBe(2);
    expect(columnTotal('empty', rows, 'h', costs)).toBe(1);
  });

  it('adds up numbers and what a formula gives', () => {
    expect(columnTotal('sum', rows, 'h', costs)).toBe(5);
    expect(columnTotal('max', rows, 'pay', costs)).toBe(30);
    expect(columnTotal('average', rows.slice(0, 2), 'pay', costs)).toBe(25);
  });
});
