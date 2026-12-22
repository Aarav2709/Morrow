import { describe, expect, it } from 'vitest';
import {
  aggregate,
  arrangeGroups,
  columnTotal,
  dayKey,
  formatAggregate,
  groupCalcOf,
  groupRows,
  groupSummary,
  groupValue,
  linkedView,
  moveGroup,
  NO_VALUE_GROUP,
  subGroups,
  TITLE_PROP,
  totalsFor,
} from './database';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { DatabaseDef, ViewDef } from './model';
import { managedFrontmatter } from './vault/pageFile';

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

describe('grouping by a number', () => {
  const priced: DatabaseDef = {
    properties: [{ id: 'price', name: 'Price', type: 'number', options: [], format: 'dollar' }],
    views: [],
  };
  const rows = (...values: Array<number | null>) =>
    values.map((value, index) =>
      newPageMeta({ id: `r${index}`, parentId: 'db', properties: value === null ? {} : { price: value } }),
    );
  const cut = (values: Array<number | null>, step?: number) =>
    groupRows(rows(...values), 'price', priced, step).map((group) => [group.key, group.rows.length]);

  it('makes ranges between round numbers from the lowest to the highest', () => {
    expect(cut([20, 480, 500, 2100, null])).toEqual([
      [null, 1],
      ['0:500', 2],
      ['500:1000', 1],
      ['1000:1500', 0],
      ['1500:2000', 0],
      ['2000:2500', 1],
    ]);
    expect(groupRows(rows(20, 2100), 'price', priced)[1]!.label).toBe('$0.00 to $500.00');
    // the highest one ends the last range
    expect(cut([0, 1000], 500)).toEqual([
      [null, 0],
      ['0:500', 1],
      ['500:1000', 1],
    ]);
    expect(cut([-3, 7], 5).map(([key]) => key)).toEqual([null, '-5:0', '0:5', '5:10']);
    expect(cut([0.1, 0.3], 0.1)).toEqual([
      [null, 0],
      ['0.1:0.2', 1],
      ['0.2:0.3', 1],
    ]);
    expect(cut([7, 7])).toEqual([
      [null, 0],
      ['7:8', 2],
    ]);
    expect(cut([null])).toEqual([[null, 1]]);
    expect(cut([1, 1_000_000], 1).length).toBe(3);
  });

  it('makes a group for each number, and gives a row put in one a number of it', () => {
    expect(cut([5, 2, 5], 0)).toEqual([
      [null, 0],
      ['2', 1],
      ['5', 2],
    ]);
    const prop = priced.properties[0]!;
    expect(groupValue(prop, '500:1000')).toBe(500);
    expect(groupValue(prop, '-2.5')).toBe(-2.5);
    expect(groupValue(prop, null)).toBeNull();
  });

  it('keeps how far a range goes in the file', () => {
    const page = newPageMeta({
      id: 'db',
      parentId: null,
      kind: 'database',
      database: { ...priced, views: [{ ...view, groupBy: 'price', groupStep: 250 }] },
    });
    const yaml = managedFrontmatter(page, 'Shop', null).get('database');
    expect(normalizeDatabase(yaml)!.views[0]!.groupStep).toBe(250);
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

  it('works out the median, the range and the part of the rows with a value or without', () => {
    expect(aggregate('median', rows, 'h', costs)).toBe(2.5);
    expect(aggregate('median', rows.slice(0, 1), 'h', costs)).toBe(2);
    const more = [...rows, newPageMeta({ id: 'r9', parentId: 'db', properties: { h: 10 } })];
    expect(aggregate('median', more, 'h', costs)).toBe(3);
    expect(aggregate('range', more, 'h', costs)).toBe(8);
    expect(aggregate('range', more, 'pay', costs)).toBe(80);
    expect(aggregate('percentFilled', rows, 'h', costs)).toBeCloseTo(66.67, 2);
    expect(aggregate('percentEmpty', more, 'h', costs)).toBe(25);
    // an unticked box counts as empty, as in a filter
    const ticks = [true, false, true, true].map((done, i) =>
      newPageMeta({ id: `t${i}`, parentId: 'db', properties: { done } }),
    );
    expect(aggregate('percentFilled', ticks, 'done', costs)).toBe(75);
  });

  it('has nothing to show for no rows or no numbers', () => {
    expect(aggregate('median', [], 'h', costs)).toBeNull();
    expect(aggregate('range', rows.slice(2), 'h', costs)).toBeNull();
    expect(aggregate('percentFilled', [], 'h', costs)).toBeNull();
    expect(aggregate('sum', [], 'h', costs)).toBe(0);
    expect(aggregate('count', [], 'h', costs)).toBe(0);
  });

  it('works out the earliest and latest day of a date and the days between them', () => {
    const dated: DatabaseDef = {
      properties: [{ id: 'due', name: 'Due', type: 'date', options: [] }],
      views: [],
    };
    const days = ['2026-03-10', '2026-01-31T09:30', null, 'soon'].map((due, i) =>
      newPageMeta({ id: `d${i}`, parentId: 'db', properties: due === null ? {} : { due } }),
    );
    expect(dayKey(aggregate('min', days, 'due', dated)!)).toBe('2026-01-31');
    expect(dayKey(aggregate('max', days, 'due', dated)!)).toBe('2026-03-10');
    expect(aggregate('range', days, 'due', dated)).toBe(38);
    expect(aggregate('min', days.slice(2), 'due', dated)).toBeNull();
    expect(aggregate('filled', days, 'due', dated)).toBe(3);
    expect(totalsFor('date')).toEqual([
      'count',
      'filled',
      'empty',
      'percentFilled',
      'percentEmpty',
      'min',
      'max',
      'range',
    ]);
    expect(totalsFor('text')).not.toContain('min');
    expect(totalsFor('formula')).toContain('median');
  });

  it('works out the days a row was made and last edited on, on the calendar of this computer', () => {
    const timed: DatabaseDef = {
      properties: [
        { id: 'made', name: 'Created', type: 'createdTime', options: [] },
        { id: 'edited', name: 'Edited', type: 'editedTime', options: [] },
      ],
      views: [],
    };
    const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();
    const rows = [
      newPageMeta({ id: 'a', parentId: 'db', createdAt: at(10, 23), updatedAt: at(12, 1) }),
      newPageMeta({ id: 'b', parentId: 'db', createdAt: at(1, 0), updatedAt: at(20, 12) }),
    ];
    expect(dayKey(aggregate('min', rows, 'made', timed)!)).toBe('2026-03-01');
    expect(dayKey(aggregate('max', rows, 'made', timed)!)).toBe('2026-03-10');
    expect(aggregate('range', rows, 'edited', timed)).toBe(8);
    expect(totalsFor('createdTime')).toEqual(totalsFor('date'));
    expect(totalsFor('editedTime')).toContain('range');
  });

  it('shows a part of the rows with a per cent sign', () => {
    expect(formatAggregate('percentFilled', 200 / 3)).toBe('66.7%');
    expect(formatAggregate('percentEmpty', 0)).toBe('0%');
    expect(formatAggregate('average', 2.5)).toBe('2.5');
    expect(formatAggregate('sum', 7)).toBe('7');
    expect(formatAggregate('median', null)).toBe('—');
  });
});

describe('group calculations', () => {
  const tasks: DatabaseDef = {
    properties: [
      ...database.properties,
      { id: 'h', name: 'Hours', type: 'number', options: [] },
      { id: 'note', name: 'Note', type: 'text', options: [] },
    ],
    views: [],
  };
  const task = (id: string, status: string, h?: number, note?: string) =>
    newPageMeta({
      id,
      parentId: 'db',
      properties: { status, ...(h === undefined ? {} : { h }), ...(note ? { note } : {}) },
    });
  const rows = [task('a', 'todo', 1, 'x'), task('b', 'todo', 4), task('c', 'done', 10, 'y')];
  const groups = groupRows(rows, 'status', tasks);
  const todo = groups.find((group) => group.key === 'todo')!;

  it('count the rows of each group when the view picks nothing', () => {
    expect(groupSummary(todo.rows, view, tasks)).toEqual({ total: 'count', prop: null, value: 2 });
  });

  it('work out what the view picks over each group alone', () => {
    const summing = { ...view, groupCalc: { total: 'sum' as const, prop: 'h' } };
    expect(groupSummary(todo.rows, summing, tasks)?.value).toBe(5);
    expect(groupSummary(groups.find((group) => group.key === 'done')!.rows, summing, tasks)?.value).toBe(10);
    const ranging = { ...view, groupCalc: { total: 'range' as const, prop: 'h' } };
    expect(groupSummary(todo.rows, ranging, tasks)?.value).toBe(3);
    const filled = { ...view, groupCalc: { total: 'percentFilled' as const, prop: 'note' } };
    expect(groupSummary(todo.rows, filled, tasks)?.value).toBe(50);
    const named = { ...view, groupCalc: { total: 'filled' as const, prop: TITLE_PROP } };
    expect(groupSummary(todo.rows, named, tasks)).toEqual({ total: 'filled', prop: TITLE_PROP, value: 2 });
  });

  it('show nothing when the view picks none', () => {
    expect(groupSummary(todo.rows, { ...view, groupCalc: { total: 'none' } }, tasks)).toBeNull();
  });

  it('count the rows again when what was picked no longer fits', () => {
    // the property was deleted, or it gives no numbers to add up
    expect(groupCalcOf({ ...view, groupCalc: { total: 'sum', prop: 'gone' } }, tasks)).toEqual({
      total: 'count',
      prop: null,
    });
    expect(groupCalcOf({ ...view, groupCalc: { total: 'average', prop: 'note' } }, tasks).total).toBe(
      'count',
    );
    expect(groupCalcOf({ ...view, groupCalc: { total: 'median', prop: TITLE_PROP } }, tasks).total).toBe(
      'count',
    );
    expect(groupCalcOf({ ...view, groupCalc: { total: 'empty' } }, tasks).total).toBe('count');
    // a date keeps its earliest day, but has nothing to add up
    const dated = {
      ...tasks,
      properties: [...tasks.properties, { id: 'due', name: 'Due', type: 'date' as const, options: [] }],
    };
    expect(groupCalcOf({ ...view, groupCalc: { total: 'min', prop: 'due' } }, dated)).toEqual({
      total: 'min',
      prop: 'due',
    });
    expect(groupCalcOf({ ...view, groupCalc: { total: 'sum', prop: 'due' } }, dated).total).toBe('count');
  });

  it('keep what each view picks through the file', () => {
    const saved: DatabaseDef = {
      ...tasks,
      views: [
        { ...view, id: 's', groupCalc: { total: 'median', prop: 'h' } },
        { ...view, id: 'n', groupCalc: { total: 'none' } },
        { ...view, id: 'c' },
      ],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database: saved });
    const written = managedFrontmatter(page, 'Tasks', null).get('database') as Record<string, unknown>;
    const views = written.views as Array<Record<string, unknown>>;
    expect(views.map((item) => item.groupCalc)).toEqual([
      { total: 'median', prop: 'h' },
      { total: 'none' },
      undefined,
    ]);
    expect(normalizeDatabase(written)?.views).toEqual(saved.views);
    // a kind morrow does not know, a count, or a kind without its property are left out
    const odd = normalizeDatabase({
      properties: [],
      views: [
        { id: 'a', name: 'T', type: 'table', groupCalc: { total: 'mode', prop: 'h' } },
        { id: 'b', name: 'T', type: 'table', groupCalc: { total: 'count', prop: 'h' } },
        { id: 'c', name: 'T', type: 'table', groupCalc: { total: 'sum' } },
        { id: 'd', name: 'T', type: 'table', groupCalc: 'sum' },
      ],
    });
    expect(odd?.views.every((item) => !('groupCalc' in item))).toBe(true);
  });
});
