import { describe, expect, it } from 'vitest';
import { Base } from './bases/run';
import { Vault } from './bases/vault';
import { applyCommand } from './commands';
import type { Command } from './commands';
import {
  convertValue,
  CREATED_PROP,
  filterOpsFor,
  formatValue,
  formulaResult,
  matchesFilter,
  rowsByMonth,
  sortRows,
  timeText,
  UPDATED_PROP,
  valueOf,
} from './database';
import { tableIntoDatabase } from './csvMerge';
import { normalizeDatabase } from './migrations';
import { emptyWorkspace, isAutomatic, isRowTime, newPageMeta, PROP_TYPES } from './model';
import { parseRelativeDays, relativeRange } from './dates';
import type { DatabaseDef, FilterRule, PageMeta, PropDef, PropValue, WorkspaceState } from './model';
import {
  managedFrontmatter,
  readPageText,
  readProperty,
  takeProperties,
  writeProperty,
} from './vault/pageFile';

const created: PropDef = { id: 'made', name: 'Created', type: 'createdTime', options: [] };
const edited: PropDef = { id: 'changed', name: 'Edited', type: 'editedTime', options: [] };
const notes: PropDef = { id: 'notes', name: 'Notes', type: 'text', options: [] };
const tasks = (props: PropDef[] = [created, edited, notes]): DatabaseDef => ({
  properties: props,
  views: [],
});

// local times, so the days they fall on are the same wherever the tests run
const at = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).getTime();

function apply(state: WorkspaceState, ...commands: Command[]): WorkspaceState {
  for (const command of commands) {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(result.error);
    state = result.value.state;
  }
  return state;
}

function workspace(database: DatabaseDef = tasks()): WorkspaceState {
  return apply(emptyWorkspace(), {
    type: 'page.create',
    id: 'db',
    parentId: null,
    now: 1,
    title: 'Tasks',
    kind: 'database',
    database,
  });
}

const row = (id: string, createdAt: number, updatedAt = createdAt): PageMeta =>
  newPageMeta({ id, parentId: 'db', title: id, createdAt, updatedAt });

const rule = (prop: string, op: FilterRule['op'], value: PropValue): FilterRule => ({
  id: 'f',
  prop,
  op,
  value,
});

describe('created and last edited time properties', () => {
  it('are types to pick that morrow fills in itself', () => {
    expect(PROP_TYPES).toEqual(expect.arrayContaining(['createdTime', 'editedTime']));
    expect(isAutomatic('createdTime')).toBe(true);
    expect(isAutomatic('editedTime')).toBe(true);
    expect(isRowTime('createdTime')).toBe(true);
    expect(isRowTime('date')).toBe(false);
  });

  it('give when a row was made and when it last changed, without a value of their own', () => {
    let state = workspace();
    state = apply(state, { type: 'page.create', id: 'a', parentId: 'db', now: 100, title: 'A' });
    const database = state.pages.db!.database!;
    expect(state.pages.a!.properties).toEqual({});
    expect(valueOf(state.pages.a!, 'made', database)).toBe(100);
    expect(valueOf(state.pages.a!, 'changed', database)).toBe(100);

    // editing the row moves its last edited time on and leaves the created time alone
    state = apply(state, { type: 'page.setProperties', id: 'a', values: { notes: 'hi' }, now: 250 });
    expect(valueOf(state.pages.a!, 'made', database)).toBe(100);
    expect(valueOf(state.pages.a!, 'changed', database)).toBe(250);
    state = apply(state, { type: 'page.rename', id: 'a', title: 'Renamed', now: 300 });
    expect(valueOf(state.pages.a!, 'changed', database)).toBe(300);
  });

  it('keep the last edited time when a row is given the values it already has', () => {
    let state = workspace();
    state = apply(
      state,
      { type: 'page.create', id: 'a', parentId: 'db', now: 100, title: 'A' },
      { type: 'page.setProperties', id: 'a', values: { notes: 'hi' }, now: 200 },
      // such as every row when a property changes type and its values stay as they were
      { type: 'page.setProperties', id: 'a', values: { notes: 'hi', made: null }, now: 900 },
    );
    expect(state.pages.a!.updatedAt).toBe(200);
    // and when undoing a type change puts back the values and frontmatter the row still has
    state = apply(state, {
      type: 'page.setFields',
      id: 'a',
      properties: { notes: 'hi' },
      extra: {},
      now: 920,
    });
    expect(state.pages.a!.updatedAt).toBe(200);
    state = apply(state, { type: 'page.setProperties', id: 'a', values: { notes: 'bye' }, now: 950 });
    expect(state.pages.a!.updatedAt).toBe(950);
    state = apply(state, {
      type: 'page.setFields',
      id: 'a',
      properties: { notes: 'hi' },
      now: 960,
    });
    expect(state.pages.a!.updatedAt).toBe(960);
    state = apply(state, { type: 'page.setFields', id: 'a', extra: { source: 'web' }, now: 970 });
    expect(state.pages.a!.updatedAt).toBe(970);
  });

  it('move the last edited time on when the row page itself is written in', () => {
    let state = workspace();
    state = apply(
      state,
      { type: 'page.create', id: 'a', parentId: 'db', now: 100, title: 'A' },
      {
        type: 'page.setDoc',
        id: 'a',
        now: 400,
        doc: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'notes' }] }],
        },
      },
    );
    const database = state.pages.db!.database!;
    expect(valueOf(state.pages.a!, 'made', database)).toBe(100);
    expect(valueOf(state.pages.a!, 'changed', database)).toBe(400);
  });

  it('read as the day and time, the same in every language', () => {
    expect(formatValue(created, at(2026, 3, 7, 9, 5))).toBe('2026-03-07 09:05');
    expect(timeText(at(2026, 12, 31, 23, 59))).toBe('2026-12-31 23:59');
    expect(formatValue(edited, null)).toBe('');
  });

  it('are filtered by the day they fall on', () => {
    const database = tasks();
    const page = row('a', at(2026, 1, 10, 8), at(2026, 2, 3, 18, 30));
    const matches = (filter: FilterRule) => matchesFilter(page, filter, database);
    expect(filterOpsFor('createdTime')).toEqual(filterOpsFor('date'));
    expect(matches(rule('made', 'is', '2026-01-10'))).toBe(true);
    expect(matches(rule('made', 'is', '2026-01-11'))).toBe(false);
    expect(matches(rule('made', 'isNot', '2026-01-11'))).toBe(true);
    expect(matches(rule('made', 'gt', '2026-01-09'))).toBe(true);
    expect(matches(rule('made', 'gt', '2026-01-10'))).toBe(false);
    expect(matches(rule('made', 'lt', '2026-01-11'))).toBe(true);
    expect(matches(rule('made', 'lt', '2026-01-10'))).toBe(false);
    expect(matches(rule('changed', 'is', '2026-02-03'))).toBe(true);
    expect(matches(rule('changed', 'gt', '2026-02-01'))).toBe(true);
    // a filter not given a day yet finds nothing, as for a date
    expect(matches(rule('made', 'gt', ''))).toBe(false);
    expect(matches(rule('made', 'contains', '2026-01'))).toBe(true);
    // the created and updated times every row has go by the day too
    expect(matches(rule(CREATED_PROP, 'is', '2026-01-10'))).toBe(true);
    expect(matches(rule(UPDATED_PROP, 'lt', '2026-02-04'))).toBe(true);
  });

  it('sort by the time itself', () => {
    const database = tasks();
    const rows = [row('b', at(2026, 1, 2), at(2026, 1, 9)), row('a', at(2026, 1, 1), at(2026, 1, 20))];
    expect(sortRows(rows, [{ prop: 'made', dir: 'asc' }], database).map((item) => item.id)).toEqual([
      'a',
      'b',
    ]);
    expect(sortRows(rows, [{ prop: 'changed', dir: 'asc' }], database).map((item) => item.id)).toEqual([
      'b',
      'a',
    ]);
  });

  it('can be used in formulas and in a chart by month', () => {
    const database = tasks([
      created,
      edited,
      { id: 'f', name: 'Year', type: 'formula', options: [], formula: 'year(prop("Created"))' },
      { id: 'g', name: 'Hour', type: 'formula', options: [], formula: 'hour(prop("Edited"))' },
    ]);
    const page = row('a', at(2025, 6, 1, 9), at(2026, 1, 2, 17));
    expect(formulaResult(page, database.properties[2]!, database).value).toBe(2025);
    expect(formulaResult(page, database.properties[3]!, database).value).toBe(17);
    const months = rowsByMonth([page], 'changed', new Date(2026, 1, 15), database);
    expect(months.find((month) => month.month === '2026-01')?.count).toBe(1);
  });

  it('turn into the time they show when they become another type, and take nothing from one', () => {
    const date: PropDef = { id: 'made', name: 'Created', type: 'date', options: [] };
    const text: PropDef = { ...notes, id: 'made' };
    expect(convertValue(created, date, at(2026, 4, 5, 10))).toBe('2026-04-05T10:00');
    expect(convertValue(created, text, at(2026, 4, 5, 10, 30))).toBe('2026-04-05 10:30');
    expect(convertValue(text, created, 'hello')).toBeNull();
  });

  it('keep the times a column had before it became one, and give the other rows their own', () => {
    const date: PropDef = { id: 'made', name: 'Created', type: 'date', options: [] };
    const text: PropDef = { ...notes, id: 'made' };
    expect(convertValue(date, edited, '2026-04-05')).toBe('2026-04-05');
    expect(convertValue(date, created, '2026-04-05T09:30/2026-04-07')).toBe('2026-04-05T09:30');
    expect(convertValue(text, created, 'December 19, 2024 11:19 AM')).toBe('2024-12-19T11:19');
    const database = tasks();
    const old = { ...row('a', at(2026, 1, 1)), properties: { made: '2024-12-19T11:19' } };
    expect(valueOf(old, 'made', database)).toBe(at(2024, 12, 19, 11, 19));
    expect(valueOf(old, 'changed', database)).toBe(old.updatedAt);
    expect(formatValue(created, at(2024, 12, 19, 0))).toBe('2024-12-19');
    // a copy is made now
    let state = workspace();
    state = apply(
      state,
      { type: 'page.create', id: 'a', parentId: 'db', now: 100, title: 'A' },
      { type: 'page.setProperties', id: 'a', values: { made: '2024-12-19', notes: 'n' }, now: 200 },
      { type: 'page.duplicate', id: 'a', newId: 'b', now: 300 },
    );
    expect(state.pages.b!.properties).toEqual({ notes: 'n' });
  });

  it('are found by days on, before, after, between and counted from today', () => {
    const database = tasks([{ id: 'made', name: 'Due', type: 'date', options: [] }, edited]);
    const page = { ...row('a', 1, at(2026, 4, 5, 18)), properties: { made: '2026-04-05/2026-04-08' } };
    const fits = (prop: string, op: FilterRule['op'], value: PropValue) =>
      matchesFilter(page, { id: 'f', prop, op, value }, database);
    expect([fits('changed', 'gte', '2026-04-05'), fits('changed', 'gte', '2026-04-06')]).toEqual([
      true,
      false,
    ]);
    expect([fits('changed', 'lte', '2026-04-05'), fits('changed', 'lte', '2026-04-04')]).toEqual([
      true,
      false,
    ]);
    expect(fits('changed', 'between', ['2026-04-06', '2026-04-01'])).toBe(true);
    expect(fits('made', 'between', ['2026-04-07', '2026-04-30'])).toBe(true);
    expect(fits('made', 'between', ['2026-04-09', '2026-04-30'])).toBe(false);
    expect(fits('made', 'between', ['2026-04-01', ''])).toBe(false);
    expect(fits('changed', 'relative', 'past 9999 year')).toBe(true);
    const today = new Date(2026, 0, 31, 15);
    const range = (text: string) => relativeRange(parseRelativeDays(text)!, today);
    expect(range('this week')).toEqual(['2026-01-26', '2026-02-01']);
    expect(range('this month')).toEqual(['2026-01-01', '2026-01-31']);
    expect(range('next 1 month')).toEqual(['2026-01-31', '2026-02-28']);
    expect(range('past 2 week')).toEqual(['2026-01-17', '2026-01-31']);
    expect(range('past 1 year')).toEqual(['2025-01-31', '2026-01-31']);
    expect(parseRelativeDays('past week or so')).toBeNull();
  });

  it('are left alone by a csv put into the database', () => {
    const merged = tableIntoDatabase(
      tasks(),
      ['Name', 'Created', 'Notes'],
      [['One', '2020-01-01', 'hi']],
      () => 'x',
    );
    expect(merged.rows[0]!.values).toEqual({ notes: 'hi' });
  });

  it('show in an obsidian base as dates', () => {
    let state = workspace();
    state = apply(state, { type: 'page.create', id: 'a', parentId: 'db', now: 100, title: 'A' });
    state = apply(state, { type: 'page.setProperties', id: 'a', values: { notes: 'n' }, now: 200 });
    const base = new Base(
      'views:\n  - type: table\n    order: [file.name, Created, edited]\n',
      new Vault(state, { pathOf: (id) => (id === 'a' ? 'Tasks/A.md' : null) }),
    );
    const { columns, rows } = base.view(0);
    expect(rows.map((row) => columns.map((column) => row.value(column.id)))).toEqual([
      ['A', { date: 100 }, { date: 200 }],
    ]);
  });
});

describe('created and last edited times in files', () => {
  it('keep their type in the database file', () => {
    const page = newPageMeta({ id: 'db', parentId: null, kind: 'database', database: tasks() });
    const yaml = managedFrontmatter(page, 'Tasks', null).get('database') as Record<string, unknown>;
    expect((yaml.properties as Array<Record<string, unknown>>).map((prop) => prop.type)).toEqual([
      'createdTime',
      'editedTime',
      'text',
    ]);
    expect(normalizeDatabase(yaml)?.properties).toEqual(tasks().properties);
  });

  it('are only written into a row that came with one, under the key its file had', () => {
    expect(writeProperty(created, 123)).toBeUndefined();
    expect(writeProperty(created, '2020-01-01')).toBe('2020-01-01');
    expect(readProperty(edited, '2020-01-01', () => 'x').value).toBe('2020-01-01');
    expect(readProperty(edited, 'some day', () => 'x').value).toBeNull();
    const database = tasks();
    const page = newPageMeta({
      id: 'r',
      parentId: 'db',
      title: 'Fix it',
      createdAt: 5,
      updatedAt: 9,
      properties: { notes: 'n' },
    });
    expect(Object.fromEntries(managedFrontmatter(page, 'Fix it', database))).toEqual({ Notes: 'n' });
    const read = readPageText(`---\nCreated: 2020-01-01\nNotes: n\n---\n`);
    const properties: Record<string, PropValue> = {};
    const extra = { ...read.extra };
    takeProperties(database, extra, properties, () => 'x');
    expect(properties).toEqual({ made: '2020-01-01', notes: 'n' });
    expect(extra).toEqual({});
  });
});
