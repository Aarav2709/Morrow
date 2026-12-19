import { describe, expect, it } from 'vitest';
import { runBase } from './bases';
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
    expect(filterOpsFor('createdTime')).toEqual(['is', 'isNot', 'gt', 'lt']);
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
    expect(convertValue(date, edited, '2026-04-05')).toBeNull();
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
    const [view] = runBase('views:\n  - type: table\n    order: [file.name, Created, edited]\n', state, {
      pathOf: (id) => (id === 'a' ? 'Tasks/A.md' : null),
      now: 300,
    });
    expect(view!.rows.map((item) => item.values)).toEqual([
      { 'file.name': 'A', Created: { date: 100 }, edited: { date: 200 } },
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

  it('are never written into a row and leave a key of the same name in its file as it was', () => {
    expect(writeProperty(created, 123)).toBeUndefined();
    expect(readProperty(edited, '2020-01-01', () => 'x').value).toBeNull();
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
    expect(properties).toEqual({ notes: 'n' });
    expect(extra).toEqual({ Created: '2020-01-01' });
  });
});
