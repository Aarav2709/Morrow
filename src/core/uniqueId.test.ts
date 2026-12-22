import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import type { Command } from './commands';
import {
  convertValue,
  filterOpsFor,
  formatValue,
  formulaResult,
  matchesFilter,
  parseCellValue,
  sortRows,
} from './database';
import { tableIntoDatabase } from './csvMerge';
import { normalizeDatabase } from './migrations';
import { emptyWorkspace, isAutomatic, newPageMeta, PROP_TYPES } from './model';
import type { DatabaseDef, PageMeta, PropDef, PropValue, WorkspaceState } from './model';
import { cleanPrefix, formatUniqueId, nextUniqueId, parseUniqueId } from './uniqueId';
import {
  managedFrontmatter,
  readPageText,
  readProperty,
  takeProperties,
  writeProperty,
} from './vault/pageFile';

const idProp: PropDef = { id: 'code', name: 'ID', type: 'uniqueId', options: [], prefix: 'TASK' };
const notes: PropDef = { id: 'notes', name: 'Notes', type: 'text', options: [] };
const tasks = (props: PropDef[] = [idProp, notes]): DatabaseDef => ({ properties: props, views: [] });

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

const row = (id: string, now: number, extra: Partial<Command & { type: 'page.create' }> = {}): Command => ({
  type: 'page.create',
  id,
  parentId: 'db',
  now,
  title: id,
  ...extra,
});

const idOf = (state: WorkspaceState, id: string) => state.pages[id]!.properties.code;
const prop = (state: WorkspaceState, id = 'code') =>
  state.pages.db!.database!.properties.find((item) => item.id === id)!;

describe('unique id property', () => {
  it('is offered in the type menu and never typed in forms, bulk edits or automations', () => {
    expect(PROP_TYPES).toContain('uniqueId');
    expect(isAutomatic('uniqueId')).toBe(true);
    expect(isAutomatic('number')).toBe(false);
  });

  it('numbers new rows one after another and keeps the next number in the database', () => {
    const state = apply(workspace(), row('a', 2), row('b', 3), row('c', 4));
    expect(['a', 'b', 'c'].map((id) => idOf(state, id))).toEqual([1, 2, 3]);
    expect(prop(state).nextNumber).toBe(4);
  });

  it('marks the database as changed when a row is made, so its count is saved', () => {
    const result = applyCommand(workspace(), row('a', 2));
    expect(result.ok && [...result.value.changes.pages].sort()).toEqual(['a', 'db']);
  });

  it('never gives a deleted row’s number again, and never renumbers the rest', () => {
    let state = apply(workspace(), row('a', 2), row('b', 3), row('c', 4));
    state = apply(
      state,
      { type: 'page.trash', id: 'b', now: 5 },
      { type: 'page.deleteForever', id: 'b' },
      { type: 'page.trash', id: 'c', now: 6 },
      { type: 'page.deleteForever', id: 'c' },
      row('d', 7),
    );
    expect(idOf(state, 'a')).toBe(1);
    expect(idOf(state, 'd')).toBe(4);
    expect(prop(state).nextNumber).toBe(5);
  });

  it('gives a copy, a repeated row or a row made with a number of its own a new one', () => {
    let state = apply(workspace(), row('a', 2));
    state = apply(
      state,
      { type: 'page.duplicate', id: 'a', newId: 'copy', now: 3 },
      row('again', 4, { properties: { code: 1, notes: 'same' } }),
    );
    expect(idOf(state, 'copy')).toBe(2);
    expect(idOf(state, 'again')).toBe(3);
    expect(state.pages.again!.properties.notes).toBe('same');
  });

  it('leaves no gap for the number a new, moved or imported row came with', () => {
    let state = apply(
      workspace(),
      row('a', 2),
      row('big', 3, { properties: { code: 500 } }),
      { type: 'page.create', id: 'other', parentId: null, now: 4, properties: { code: 900 } },
      { type: 'page.move', id: 'other', parentId: 'db' },
    );
    expect([idOf(state, 'big'), idOf(state, 'other')]).toEqual([2, 3]);
    state = apply(state, {
      type: 'pages.insert',
      pages: [newPageMeta({ id: 'in', parentId: 'db', createdAt: 9, properties: { code: 700 } })],
      docs: {},
    });
    expect(idOf(state, 'in')).toBe(4);
    expect(prop(state).nextNumber).toBe(5);
  });

  it('can not be changed by hand, and undoing a change to a row leaves its number alone', () => {
    let state = apply(workspace(), row('a', 2));
    state = apply(state, { type: 'page.setProperties', id: 'a', values: { code: 99, notes: 'x' }, now: 3 });
    expect(idOf(state, 'a')).toBe(1);
    state = apply(state, { type: 'page.setProperties', id: 'a', values: { code: null }, now: 4 });
    expect(idOf(state, 'a')).toBe(1);
    // undo puts the values back with page.setFields
    state = apply(state, { type: 'page.setFields', id: 'a', properties: {}, now: 5 });
    expect(idOf(state, 'a')).toBe(1);
    state = apply(state, { type: 'page.setFields', id: 'a', properties: { code: 7 }, now: 6 });
    expect(idOf(state, 'a')).toBe(1);
  });

  it('gives a row without a number, such as one written in another app, the next one when it is edited', () => {
    let state = apply(workspace(), row('a', 2));
    state = {
      ...state,
      pages: { ...state.pages, loose: newPageMeta({ id: 'loose', parentId: 'db', createdAt: 3, order: 1 }) },
    };
    state = apply(state, { type: 'page.setProperties', id: 'loose', values: { notes: 'hi' }, now: 4 });
    expect(idOf(state, 'loose')).toBe(2);
  });

  it('goes past a number written in a file by hand, even past the database’s count', () => {
    let state = apply(workspace(), row('a', 2));
    state = {
      ...state,
      pages: {
        ...state.pages,
        synced: newPageMeta({ id: 'synced', parentId: 'db', createdAt: 3, properties: { code: 40 } }),
      },
    };
    state = apply(state, row('b', 4));
    expect(idOf(state, 'b')).toBe(41);
    expect(nextUniqueId(state.pages, 'db', prop(state))).toBe(42);
  });

  it('gives a row in the trash back its own number, and counts it while it is there', () => {
    let state = apply(workspace(), row('a', 2), row('b', 3), { type: 'page.trash', id: 'b', now: 4 });
    state = apply(state, row('c', 5), { type: 'page.restore', id: 'b' });
    expect([idOf(state, 'a'), idOf(state, 'b'), idOf(state, 'c')]).toEqual([1, 2, 3]);
  });

  it('gives a page moved in from elsewhere a new number, and keeps its number on a move within', () => {
    let state = apply(
      workspace(),
      row('a', 2),
      { type: 'page.create', id: 'other', parentId: null, now: 3, properties: { code: 1 } },
      { type: 'page.move', id: 'other', parentId: 'db' },
      { type: 'page.move', id: 'a', parentId: 'db', index: 1 },
    );
    expect(idOf(state, 'other')).toBe(2);
    expect(idOf(state, 'a')).toBe(1);
    state = apply(state, row('b', 4));
    expect(idOf(state, 'b')).toBe(3);
  });

  it('gives imported rows of a database here new numbers, and rows of an imported database their own', () => {
    let state = apply(workspace(), row('a', 2));
    const pages: PageMeta[] = [
      newPageMeta({ id: 'in', parentId: 'db', createdAt: 9, properties: { code: 1 } }),
      newPageMeta({ id: 'db2', parentId: null, kind: 'database', database: tasks(), createdAt: 9 }),
      newPageMeta({ id: 'r1', parentId: 'db2', createdAt: 10, properties: { code: 5 } }),
      newPageMeta({ id: 'r2', parentId: 'db2', createdAt: 11, properties: { code: 5 } }),
      newPageMeta({ id: 'r3', parentId: 'db2', createdAt: 12 }),
    ];
    state = apply(state, { type: 'pages.insert', pages, docs: {} });
    expect(idOf(state, 'in')).toBe(2);
    expect(idOf(state, 'r1')).toBe(5);
    // two rows with one number keep it for the first, the other gets a new one
    expect([idOf(state, 'r2'), idOf(state, 'r3')]).toEqual([6, 7]);
    expect(state.pages.db2!.database!.properties[0]!.nextNumber).toBe(8);
  });

  it('numbers the rows already there in the order they were made when the property is added', () => {
    let state = apply(workspace(tasks([notes])), row('late', 5), row('early', 2), row('mid', 3));
    state = apply(state, { type: 'database.set', id: 'db', database: tasks([notes, idProp]), now: 6 });
    expect(['early', 'mid', 'late'].map((id) => idOf(state, id))).toEqual([1, 2, 3]);
    expect(prop(state).nextNumber).toBe(4);
    state = apply(state, row('new', 7));
    expect(idOf(state, 'new')).toBe(4);
  });

  it('keeps the numbers a column turned into a unique id holds, with their prefix, and numbers the rest', () => {
    const text: PropDef = { id: 'code', name: 'Code', type: 'text', options: [] };
    let state = apply(
      workspace(tasks([text])),
      row('a', 2, { properties: { code: 'TASK-5' } }),
      row('b', 3, { properties: { code: 'TASK-5' } }),
      row('c', 4, { properties: { code: 'a sentence' } }),
      row('d', 5, { properties: { code: '2024-05-01' } }),
      row('e', 6),
      row('gone', 7, { properties: { code: 'TASK-9' } }),
      row('junk', 8, { properties: { code: 'junk' } }),
      { type: 'page.trash', id: 'gone', now: 9 },
      { type: 'page.trash', id: 'junk', now: 10 },
    );
    state = apply(state, {
      type: 'database.set',
      id: 'db',
      database: tasks([{ ...text, type: 'uniqueId' }]),
      now: 11,
    });
    // the second TASK-5 and the rows without a number go past the 9 a row in the trash still holds
    expect(['a', 'b', 'c', 'd', 'e', 'gone', 'junk'].map((id) => idOf(state, id))).toEqual([
      5,
      10,
      11,
      12,
      13,
      9,
      undefined,
    ]);
    expect(prop(state)).toMatchObject({ prefix: 'TASK', nextNumber: 14 });
    state = apply(state, { type: 'page.restore', id: 'junk' });
    expect(idOf(state, 'junk')).toBe(14);
  });

  it('takes the numbers notes that joined the database have under its name when it is added', () => {
    let state = apply(
      workspace(tasks([notes])),
      row('a', 2),
      row('b', 3),
      row('c', 4),
      { type: 'page.setFields', id: 'a', extra: { ID: 'TASK-3', keep: 1 }, now: 5 },
      { type: 'page.setFields', id: 'b', extra: { id: 'TASK-8' }, now: 5 },
    );
    state = apply(state, {
      type: 'database.set',
      id: 'db',
      database: tasks([notes, { ...idProp, prefix: undefined }]),
      now: 6,
    });
    expect(['a', 'b', 'c'].map((id) => idOf(state, id))).toEqual([3, 8, 9]);
    expect(prop(state).prefix).toBe('TASK');
  });

  it('comes back unchanged after being turned into text or a number and back, gaps and all', () => {
    let state = apply(workspace(), row('a', 2), row('b', 3), row('c', 4));
    state = apply(state, { type: 'page.trash', id: 'b', now: 5 }, { type: 'page.deleteForever', id: 'b' });
    const before = prop(state);
    for (const type of ['text', 'number'] as const) {
      const other: PropDef = { id: 'code', name: 'ID', type, options: [] };
      const converted = apply(
        state,
        { type: 'database.set', id: 'db', database: tasks([other, notes]), now: 6 },
        ...['a', 'c'].map((id): Command => ({
          type: 'page.setProperties',
          id,
          values: { code: convertValue(before, other, idOf(state, id)!) },
          now: 6,
        })),
      );
      expect(idOf(converted, 'c')).toBe(type === 'text' ? 'TASK-3' : 3);
      // undo puts the old definition back, then the old values
      const back = apply(converted, {
        type: 'database.set',
        id: 'db',
        database: tasks([before, notes]),
        now: 7,
      });
      expect([idOf(back, 'a'), idOf(back, 'c')]).toEqual([1, 3]);
      expect(prop(back).nextNumber).toBe(4);
    }
  });

  it('never lets the count go down, so undoing a change to the property gives no number out twice', () => {
    let state = apply(workspace(), row('a', 2), row('b', 3));
    state = apply(
      state,
      { type: 'page.trash', id: 'b', now: 4 },
      { type: 'page.deleteForever', id: 'b' },
      { type: 'database.set', id: 'db', database: tasks([{ ...idProp, nextNumber: 2 }, notes]), now: 5 },
    );
    expect(prop(state).nextNumber).toBe(3);
    state = apply(state, row('c', 6));
    expect(idOf(state, 'c')).toBe(3);
    // the count can be moved on, such as to start at 101
    state = apply(state, {
      type: 'database.set',
      id: 'db',
      database: tasks([{ ...idProp, nextNumber: 101 }, notes]),
      now: 7,
    });
    state = apply(state, row('d', 8));
    expect(formatValue(prop(state), idOf(state, 'd')!)).toBe('TASK-101');
  });

  it('keeps the numbers rows still hold when a deleted property is brought back', () => {
    let state = apply(workspace(), row('a', 2), row('b', 3), row('c', 4));
    state = apply(
      state,
      { type: 'page.trash', id: 'b', now: 5 },
      { type: 'page.deleteForever', id: 'b' },
      { type: 'database.set', id: 'db', database: tasks([notes]), now: 6 },
      { type: 'database.set', id: 'db', database: tasks([{ ...idProp, nextNumber: 4 }, notes]), now: 7 },
    );
    expect([idOf(state, 'a'), idOf(state, 'c')]).toEqual([1, 3]);
    expect(prop(state).nextNumber).toBe(4);
  });

  it('changes only how the numbers show when the prefix changes', () => {
    let state = apply(workspace(), row('a', 2));
    state = apply(state, {
      type: 'database.set',
      id: 'db',
      database: tasks([{ ...prop(state), prefix: 'BUG' }, notes]),
      now: 3,
    });
    expect(idOf(state, 'a')).toBe(1);
    expect(formatValue(prop(state), 1)).toBe('BUG-1');
    expect(prop(state).nextNumber).toBe(2);
  });
});

describe('unique id values', () => {
  it('show with their prefix, or as the number alone without one', () => {
    expect(formatUniqueId({ prefix: 'TASK' }, 101)).toBe('TASK-101');
    expect(formatUniqueId({}, 42)).toBe('42');
    expect(formatValue(idProp, 7)).toBe('TASK-7');
    expect(formatValue(idProp, null)).toBe('');
  });

  it('read the number from TASK-12, 12 or "12" whatever the prefix, and nothing else', () => {
    expect(parseUniqueId('TASK-12')).toBe(12);
    expect(parseUniqueId('BUG-42 ')).toBe(42);
    expect(parseUniqueId(12)).toBe(12);
    expect(parseUniqueId('12')).toBe(12);
    expect(parseUniqueId('TASK')).toBeNull();
    expect(parseUniqueId(0)).toBeNull();
    expect(parseUniqueId(1.5)).toBeNull();
    expect(parseUniqueId(-3)).toBeNull();
  });

  it('keeps a prefix to one short word without the dash before the number', () => {
    expect(cleanPrefix(' TASK- ')).toBe('TASK');
    expect(cleanPrefix('my bug')).toBe('mybug');
    expect(cleanPrefix('A'.repeat(30))).toHaveLength(20);
    expect(cleanPrefix(5)).toBe('');
  });

  it('are found by their number or by the text they show', () => {
    const rows = [1, 2, 12].map((code) =>
      newPageMeta({ id: `r${code}`, parentId: 'db', properties: { code } }),
    );
    const database = tasks();
    const found = (op: 'is' | 'gt' | 'lt' | 'contains', value: PropValue) =>
      rows
        .filter((page) => matchesFilter(page, { id: 'f', prop: 'code', op, value }, database))
        .map((page) => page.id);
    expect(filterOpsFor('uniqueId')).toEqual(expect.arrayContaining(['is', 'gt', 'lt', 'contains']));
    expect(found('is', 'TASK-12')).toEqual(['r12']);
    expect(found('is', '2')).toEqual(['r2']);
    expect(found('gt', 'TASK-1')).toEqual(['r2', 'r12']);
    expect(found('lt', '2')).toEqual(['r1']);
    expect(found('contains', 'task-1')).toEqual(['r1', 'r12']);
    expect(
      sortRows([...rows].reverse(), [{ prop: 'code', dir: 'asc' }], database).map((page) => page.id),
    ).toEqual(['r1', 'r2', 'r12']);
  });

  it('give a formula their text, or the number itself without a prefix', () => {
    const page = newPageMeta({ id: 'r', parentId: 'db', properties: { code: 12 } });
    const formula: PropDef = { id: 'f', name: 'F', type: 'formula', options: [], formula: 'prop("ID")' };
    expect(formulaResult(page, formula, tasks([idProp, formula])).value).toBe('TASK-12');
    const bare = { ...idProp, prefix: undefined };
    const plus: PropDef = { ...formula, formula: 'prop("ID") + 1' };
    expect(formulaResult(page, plus, tasks([bare, plus])).value).toBe(13);
  });

  it('keep their prefix when the property becomes text, and their number when it becomes a number', () => {
    const text: PropDef = { ...idProp, type: 'text' };
    const number: PropDef = { ...idProp, type: 'number' };
    expect(convertValue(idProp, text, 12)).toBe('TASK-12');
    expect(convertValue(idProp, number, 12)).toBe(12);
    expect(convertValue(text, idProp, 'TASK-12')).toBeNull();
    expect(parseCellValue(idProp, 'TASK-3')).toBe(3);
  });

  it('are left to the database when a csv is put into it', () => {
    const merged = tableIntoDatabase(tasks(), ['Name', 'ID', 'Notes'], [['One', 'TASK-9', 'hi']], () => 'x');
    expect(merged.rows[0]!.values).toEqual({ notes: 'hi' });
  });
});

describe('unique ids in files', () => {
  it('keep the prefix and the next number with the property in the database file', () => {
    const database = tasks([{ ...idProp, nextNumber: 13 }]);
    const page = newPageMeta({ id: 'db', parentId: null, kind: 'database', database });
    const yaml = managedFrontmatter(page, 'Tasks', null).get('database') as Record<string, unknown>;
    expect((yaml.properties as Array<Record<string, unknown>>)[0]).toMatchObject({
      type: 'uniqueId',
      prefix: 'TASK',
      nextNumber: 13,
    });
    expect(normalizeDatabase(yaml)?.properties[0]).toEqual({ ...idProp, nextNumber: 13 });
  });

  it('drop a wrong prefix or count from a file', () => {
    const read = normalizeDatabase({
      properties: [
        { id: 'a', name: 'A', type: 'uniqueId', prefix: ' -- ', nextNumber: 2.5 },
        { id: 'b', name: 'B', type: 'uniqueId', prefix: 42, nextNumber: -1 },
        { id: 'c', name: 'C', type: 'text', prefix: 'X', nextNumber: 5 },
      ],
      views: [],
    });
    expect(read?.properties.map(({ prefix, nextNumber }) => ({ prefix, nextNumber }))).toEqual([
      { prefix: undefined, nextNumber: undefined },
      { prefix: undefined, nextNumber: undefined },
      { prefix: undefined, nextNumber: undefined },
    ]);
  });

  it('write a row’s number as it shows, and read it back whatever its prefix', () => {
    expect(writeProperty(idProp, 12)).toBe('TASK-12');
    expect(writeProperty({ ...idProp, prefix: undefined }, 12)).toBe(12);
    expect(writeProperty(idProp, null)).toBeUndefined();
    expect(readProperty(idProp, 'TASK-12', () => 'x').value).toBe(12);
    expect(readProperty(idProp, 'BUG-3', () => 'x').value).toBe(3);
    expect(readProperty(idProp, 12, () => 'x').value).toBe(12);
    expect(readProperty(idProp, 'soon', () => 'x').value).toBeNull();
  });

  it('round trips a row through its frontmatter', () => {
    const database = tasks();
    const page = newPageMeta({
      id: 'r',
      parentId: 'db',
      title: 'Fix it',
      properties: { code: 7, notes: 'n' },
    });
    const frontmatter = Object.fromEntries(managedFrontmatter(page, 'Fix it', database));
    expect(frontmatter).toEqual({ ID: 'TASK-7', Notes: 'n' });
    const text = `---\nID: TASK-7\nNotes: n\nkeep: me\n---\n`;
    const read = readPageText(text);
    const properties: Record<string, PropValue> = {};
    const extra = { ...read.extra };
    takeProperties(database, extra, properties, () => 'x');
    expect(properties).toEqual({ code: 7, notes: 'n' });
    expect(extra).toEqual({ keep: 'me' });
  });
});
