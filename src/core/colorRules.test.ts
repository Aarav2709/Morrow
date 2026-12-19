import { describe, expect, it } from 'vitest';
import { colorRulesWithout, matchesColorRule, NO_TINT, rowTint, TITLE_PROP } from './database';
import { MAX_COLOR_RULES, normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { ColorRule, DatabaseDef, ViewDef } from './model';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const database: DatabaseDef = {
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'todo', name: 'To do', color: 'gray' },
        { id: 'late', name: 'Overdue', color: 'red' },
        { id: 'done', name: 'Done', color: 'green' },
      ],
    },
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'flag', name: 'Flagged', type: 'checkbox', options: [] },
  ],
  views: [],
};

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

const row = (id: string, title: string, properties: Record<string, string | number | boolean>) =>
  newPageMeta({ id, parentId: 'db', title, properties });

const overdue: ColorRule = {
  id: 'r1',
  color: 'red',
  match: 'all',
  conditions: [{ id: 'c1', prop: 'status', op: 'is', value: 'late' }],
};

describe('colour rules', () => {
  it('colour a whole row while it matches, and nothing otherwise', () => {
    expect(rowTint(row('a', 'Report', { status: 'late' }), [overdue], database)).toEqual({
      row: 'red',
      cells: {},
    });
    expect(rowTint(row('b', 'Report', { status: 'done' }), [overdue], database)).toBe(NO_TINT);
    expect(rowTint(row('b', 'Report', { status: 'done' }), undefined, database)).toBe(NO_TINT);
  });

  it('give the colour of the first rule that matches, for the row and for each cell on its own', () => {
    const rules: ColorRule[] = [
      overdue,
      { ...overdue, id: 'r2', color: 'yellow' },
      {
        id: 'r3',
        color: 'blue',
        cell: 'hours',
        match: 'all',
        conditions: [{ id: 'c3', prop: 'hours', op: 'gt', value: 8 }],
      },
      {
        id: 'r4',
        color: 'green',
        cell: 'hours',
        match: 'all',
        conditions: [{ id: 'c4', prop: 'hours', op: 'gt', value: 2 }],
      },
      {
        id: 'r5',
        color: 'purple',
        cell: TITLE_PROP,
        match: 'all',
        conditions: [{ id: 'c5', prop: TITLE_PROP, op: 'contains', value: 'urgent' }],
      },
    ];
    expect(rowTint(row('a', 'Urgent call', { status: 'late', hours: 10 }), rules, database)).toEqual({
      row: 'red',
      cells: { hours: 'blue', title: 'purple' },
    });
    expect(rowTint(row('b', 'Call', { status: 'todo', hours: 4 }), rules, database)).toEqual({
      row: null,
      cells: { hours: 'green' },
    });
  });

  it('need every condition, or any one of them when the rule says so', () => {
    const both: ColorRule = {
      id: 'r',
      color: 'orange',
      match: 'all',
      conditions: [
        { id: 'c1', prop: 'status', op: 'is', value: 'late' },
        { id: 'c2', prop: 'flag', op: 'checked', value: null },
      ],
    };
    const late = row('a', 'A', { status: 'late' });
    const flagged = row('b', 'B', { status: 'todo', flag: true });
    expect(matchesColorRule(late, both, database)).toBe(false);
    expect(matchesColorRule(row('c', 'C', { status: 'late', flag: true }), both, database)).toBe(true);
    const either = { ...both, match: 'any' as const };
    expect(matchesColorRule(late, either, database)).toBe(true);
    expect(matchesColorRule(flagged, either, database)).toBe(true);
    expect(matchesColorRule(row('d', 'D', { status: 'done' }), either, database)).toBe(false);
  });

  it('colour nothing while a rule has no condition, or only ones still waiting for a value', () => {
    const late = row('a', 'A', { status: 'late' });
    expect(matchesColorRule(late, { ...overdue, conditions: [] }, database)).toBe(false);
    const waiting: ColorRule = {
      ...overdue,
      conditions: [
        { id: 'c1', prop: 'status', op: 'is', value: null },
        { id: 'c2', prop: TITLE_PROP, op: 'contains', value: '' },
      ],
    };
    expect(matchesColorRule(late, waiting, database)).toBe(false);
    // the conditions that have their value still count
    expect(
      matchesColorRule(
        late,
        { ...waiting, conditions: [...waiting.conditions, overdue.conditions[0]!] },
        database,
      ),
    ).toBe(true);
    // a condition that needs no value is ready as it is
    expect(
      matchesColorRule(
        late,
        { ...overdue, conditions: [{ id: 'c', prop: 'hours', op: 'empty', value: null }] },
        database,
      ),
    ).toBe(true);
  });

  it('let go of a property when it is deleted', () => {
    const rules: ColorRule[] = [
      overdue,
      {
        id: 'r2',
        color: 'blue',
        cell: 'hours',
        match: 'all',
        conditions: [{ id: 'c', prop: TITLE_PROP, op: 'contains', value: 'x' }],
      },
      {
        id: 'r3',
        color: 'green',
        match: 'any',
        conditions: [
          { id: 'c1', prop: 'status', op: 'is', value: 'done' },
          { id: 'c2', prop: 'flag', op: 'checked', value: null },
        ],
      },
    ];
    expect(colorRulesWithout(rules, 'hours')).toEqual([overdue, rules[2]]);
    expect(colorRulesWithout(rules, 'status')).toEqual([
      rules[1],
      { ...rules[2], conditions: [{ id: 'c2', prop: 'flag', op: 'checked', value: null }] },
    ]);
    expect(colorRulesWithout(undefined, 'status')).toBeUndefined();
  });

  it('keep each view’s rules through its file', () => {
    const rules: ColorRule[] = [
      overdue,
      {
        id: 'r2',
        color: 'blue',
        cell: 'hours',
        match: 'any',
        conditions: [
          { id: 'c2', prop: 'hours', op: 'gt', value: 8 },
          { id: 'c3', prop: 'flag', op: 'checked', value: null },
        ],
      },
    ];
    const saved: DatabaseDef = {
      ...database,
      views: [
        { ...view, colorRules: rules },
        { ...view, id: 'w' },
      ],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database: saved });
    const frontmatter = Object.fromEntries(managedFrontmatter(page, 'Tasks', null));
    const written = frontmatter.database as { views: Array<Record<string, unknown>> };
    // all is the default and is not written, and a view without rules writes nothing
    expect(written.views[0]!.colorRules).toEqual([
      { id: 'r1', color: 'red', conditions: [{ id: 'c1', prop: 'status', op: 'is', value: 'late' }] },
      {
        id: 'r2',
        color: 'blue',
        cell: 'hours',
        match: 'any',
        conditions: [
          { id: 'c2', prop: 'hours', op: 'gt', value: 8 },
          { id: 'c3', prop: 'flag', op: 'checked', value: null },
        ],
      },
    ]);
    expect('colorRules' in written.views[1]!).toBe(false);
    const read = readPageText(renderPageText(frontmatter, null, 'Body\n'));
    expect(read.database?.views).toEqual(saved.views);
  });

  it('drop rules and conditions from a file that morrow can not use', () => {
    const database = normalizeDatabase({
      properties: [],
      views: [
        {
          id: 'v',
          name: 'Table',
          type: 'table',
          colorRules: [
            { id: 'a', color: 'teal', conditions: [] },
            'red',
            { color: 'red', conditions: [] },
            {
              id: 'b',
              color: 'red',
              cell: 7,
              match: 'some',
              conditions: [
                { id: 'c1', prop: 'status', op: 'is', value: 'late' },
                { id: 'c2', prop: 'status', op: 'resembles', value: 'late' },
                { id: 'c3', prop: 'status', op: 'is', value: { nested: true } },
              ],
            },
          ],
        },
        { id: 'w', name: 'Table', type: 'table', colorRules: [{ id: 'a', color: 'plaid' }] },
        {
          id: 'x',
          name: 'Table',
          type: 'table',
          colorRules: Array.from({ length: MAX_COLOR_RULES + 5 }, (_, index) => ({
            id: `r${index}`,
            color: 'red',
            conditions: [],
          })),
        },
      ],
    });
    expect(database?.views[0]?.colorRules).toEqual([
      {
        id: 'b',
        color: 'red',
        match: 'all',
        conditions: [{ id: 'c1', prop: 'status', op: 'is', value: 'late' }],
      },
    ]);
    expect(database?.views[1] && 'colorRules' in database.views[1]).toBe(false);
    expect(database?.views[2]?.colorRules).toHaveLength(MAX_COLOR_RULES);
  });
});
