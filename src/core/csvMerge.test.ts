import { describe, expect, it } from 'vitest';
import {
  applyCsvMapping,
  csvFillable,
  databaseFromCsv,
  matchRows,
  pickTarget,
  splitCsv,
  suggestMapping,
  unreadableCells,
} from './csvMerge';
import type { CsvTarget } from './csvMerge';
import { parseCellValue } from './database';
import { newPageMeta } from './model';
import type { DatabaseDef, PropDef } from './model';

let counter = 0;
const id = () => `id${++counter}`;

const database: DatabaseDef = {
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [{ id: 'read', name: 'Read', color: 'green' }],
    },
    { id: 'pages', name: 'Pages', type: 'number', options: [] },
    { id: 'score', name: 'Score', type: 'formula', options: [], formula: 'prop("Pages") * 2' },
  ],
  views: [],
};

const header = ['Book', 'State', 'Length', 'Notes', 'Score', 'Empty'];
const rows = [
  ['Dune', 'Read', '412', 'about sand and spice', '9', ''],
  ['Emma', 'Someday', 'very long indeed really', '', '7', ''],
];

describe('the lines of a csv', () => {
  it('are its columns and rows, or all rows when nothing names the columns', () => {
    const lines = [
      ['Name', 'Age'],
      ['Ada', '36', 'London'],
    ];
    expect(splitCsv(lines, true)).toEqual({ header: ['Name', 'Age'], rows: [['Ada', '36', 'London']] });
    expect(splitCsv(lines, false)).toEqual({ header: ['', '', ''], rows: lines });
    expect(splitCsv([], true)).toEqual({ header: [], rows: [] });
  });
});

describe('a csv mapped onto a database', () => {
  it('suggests the first column for the names, matching names for properties and nothing for formulas', () => {
    expect(suggestMapping(database, header, rows)).toEqual([
      { kind: 'title' },
      { kind: 'new', name: 'State', type: 'select' },
      { kind: 'new', name: 'Length', type: 'text' },
      { kind: 'new', name: 'Notes', type: 'text' },
      { kind: 'skip' },
      { kind: 'skip' },
    ]);
    // a column called Name names the rows wherever it is, and a property is matched in any case
    expect(suggestMapping(database, ['pages', 'name'], [['3', 'Dune']])).toEqual([
      { kind: 'prop', id: 'pages' },
      { kind: 'title' },
    ]);
  });

  it('puts each column where it was mapped, under any name and as any type', () => {
    const mapping: CsvTarget[] = [
      { kind: 'title' },
      { kind: 'prop', id: 'status' },
      { kind: 'prop', id: 'pages' },
      { kind: 'new', name: 'Thoughts', type: 'multiSelect' },
      { kind: 'skip' },
      { kind: 'skip' },
    ];
    const merged = applyCsvMapping(database, header, rows, mapping, id);
    const status = merged.database.properties.find((prop) => prop.id === 'status')!;
    const someday = status.options.find((option) => option.name === 'Someday')!;
    const thoughts = merged.database.properties.find((prop) => prop.name === 'Thoughts')!;
    expect(thoughts.type).toBe('multiSelect');
    expect(thoughts.options.map((option) => option.name)).toEqual(['about sand and spice']);
    expect(merged.database.properties.map((prop) => prop.name)).toEqual([
      'Status',
      'Pages',
      'Score',
      'Thoughts',
    ]);
    expect(merged.rows).toEqual([
      { title: 'Dune', values: { status: 'read', pages: 412, [thoughts.id]: [thoughts.options[0]!.id] } },
      // a word in a number column is left out rather than kept as something else
      { title: 'Emma', values: { status: someday.id } },
    ]);
    expect(merged.updates).toEqual([]);
    // the database itself is untouched
    expect(database.properties[0]!.options).toHaveLength(1);
  });

  it('names the rows from any column, or leaves them untitled when none is picked', () => {
    const byNotes = applyCsvMapping(
      database,
      header,
      rows,
      [
        { kind: 'skip' },
        { kind: 'skip' },
        { kind: 'skip' },
        { kind: 'title' },
        { kind: 'skip' },
        { kind: 'skip' },
      ],
      id,
    );
    expect(byNotes.rows.map((row) => row.title)).toEqual(['about sand and spice', '']);
    const untitled = applyCsvMapping(
      database,
      header,
      rows,
      header.map((): CsvTarget => ({ kind: 'skip' })),
      id,
    );
    expect(untitled.rows.map((row) => row.title)).toEqual(['', '']);
    expect(untitled.database.properties).toHaveLength(3);
  });

  it('never fills a formula, even when mapped onto one', () => {
    const merged = applyCsvMapping(
      database,
      ['Name', 'Score'],
      [['Dune', '9']],
      [{ kind: 'title' }, { kind: 'prop', id: 'score' }],
      id,
    );
    expect(merged.rows[0]!.values).toEqual({});
  });

  it('gives a new property a name no other property and no key morrow keeps has', () => {
    const merged = applyCsvMapping(
      database,
      ['Name', 'a', 'b', 'c'],
      [['x', '1', '2', '3']],
      [
        { kind: 'title' },
        { kind: 'new', name: 'pages', type: 'text' },
        { kind: 'new', name: 'tags', type: 'text' },
        { kind: 'new', name: '  ', type: 'text' },
      ],
      id,
    );
    expect(merged.database.properties.slice(3).map((prop) => prop.name)).toEqual(['pages 2', 'tags 2', 'c']);
  });

  it('fills the rows a line names instead of adding them when asked', () => {
    const dune = newPageMeta({ id: 'dune', parentId: 'db', title: 'Dune', properties: { pages: 100 } });
    const emmas = [
      newPageMeta({ id: 'emma1', parentId: 'db', title: 'emma' }),
      newPageMeta({ id: 'emma2', parentId: 'db', title: 'Emma ' }),
    ];
    const lines = [
      ['Dune', '', 'Read'],
      ['Emma', '300', ''],
      ['EMMA', '301', ''],
      ['Emma', '302', ''],
      ['', '5', ''],
    ];
    const mapping: CsvTarget[] = [
      { kind: 'title' },
      { kind: 'prop', id: 'pages' },
      { kind: 'prop', id: 'status' },
    ];
    const merged = applyCsvMapping(database, ['Name', 'Pages', 'Status'], lines, mapping, id, [
      dune,
      ...emmas,
    ]);
    // an empty cell leaves what the row had, so Dune keeps its pages
    expect(merged.updates).toEqual([
      { id: 'dune', values: { status: 'read' } },
      { id: 'emma1', values: { pages: 300 } },
      { id: 'emma2', values: { pages: 301 } },
    ]);
    expect(merged.rows).toEqual([
      { title: 'Emma', values: { pages: 302 } },
      { title: '', values: { pages: 5 } },
    ]);
    expect(matchRows([dune], ['', 'dune', 'Dune'])).toEqual([null, 'dune', null]);
  });

  it('gives a row it names only the values that differ from what the row has', () => {
    const dune = newPageMeta({ id: 'dune', parentId: 'db', title: 'Dune', properties: { pages: 100 } });
    const box: DatabaseDef = {
      ...database,
      properties: [...database.properties, { id: 'done', name: 'Done', type: 'checkbox', options: [] }],
    };
    const mapping: CsvTarget[] = [
      { kind: 'title' },
      { kind: 'prop', id: 'pages' },
      { kind: 'prop', id: 'done' },
    ];
    const same = applyCsvMapping(box, ['Name', 'Pages', 'Done'], [['dune', '100', 'no']], mapping, id, [
      dune,
    ]);
    // an unchecked box is the same as one the row never had checked
    expect(same.updates).toEqual([{ id: 'dune', values: {} }]);
    const changed = applyCsvMapping(box, ['Name', 'Pages', 'Done'], [['Dune', '101', 'x']], mapping, id, [
      dune,
    ]);
    expect(changed.updates).toEqual([{ id: 'dune', values: { pages: 101, done: true } }]);
  });

  it('fills only properties whose value a cell can say', () => {
    for (const type of [
      'text',
      'number',
      'select',
      'status',
      'date',
      'checkbox',
      'url',
      'place',
      'relation',
    ] as const)
      expect(csvFillable({ id: 'p', name: 'p', type, options: [] })).toBe(true);
    for (const type of ['formula', 'files', 'uniqueId', 'rollup', 'createdTime'] as const)
      expect(csvFillable({ id: 'p', name: 'p', type, options: [] })).toBe(false);
  });

  it('keeps one column naming the rows and one filling each property', () => {
    const start = suggestMapping(database, header, rows);
    // the column naming the rows before goes where it would otherwise have been suggested
    const renamed = pickTarget(start, 3, { kind: 'title' }, database, header, rows);
    expect(renamed[0]).toEqual({ kind: 'new', name: 'Book', type: 'select' });
    expect(renamed[3]).toEqual({ kind: 'title' });
    const once = pickTarget(renamed, 1, { kind: 'prop', id: 'pages' }, database, header, rows);
    const twice = pickTarget(once, 2, { kind: 'prop', id: 'pages' }, database, header, rows);
    expect(twice[1]).toEqual({ kind: 'skip' });
    expect(twice[2]).toEqual({ kind: 'prop', id: 'pages' });
    expect(start[0]).toEqual({ kind: 'title' });
  });

  it("counts the cells a column's type can't read", () => {
    const mapping: CsvTarget[] = [
      { kind: 'title' },
      { kind: 'new', name: 'State', type: 'checkbox' },
      { kind: 'prop', id: 'pages' },
      { kind: 'new', name: 'Notes', type: 'date' },
      { kind: 'skip' },
      { kind: 'new', name: 'Empty', type: 'number' },
    ];
    expect(unreadableCells(database, rows, mapping)).toEqual([0, 2, 1, 1, 0, 0]);
  });

  it('makes a csv a database of its own with the columns as mapped', () => {
    const made = databaseFromCsv(
      ['Name', 'Due', 'Kind', 'Blank'],
      [
        ['a', '2024-03-05', 'Book', ''],
        ['b', '2024-04-01', 'Film', ''],
      ],
      [
        { kind: 'title' },
        { kind: 'new', name: 'Due', type: 'date' },
        { kind: 'new', name: 'Kind', type: 'select' },
        { kind: 'new', name: 'Blank', type: 'text' },
      ],
      id,
    );
    expect(made.database.properties.map((prop) => [prop.name, prop.type])).toEqual([
      ['Due', 'date'],
      ['Kind', 'select'],
      ['Blank', 'text'],
    ]);
    expect(made.database.views.map((view) => view.type)).toEqual(['table', 'board', 'calendar']);
    expect(made.rows.map((row) => Object.values(row.values)[0])).toEqual(['2024-03-05', '2024-04-01']);
    // a new database keeps an empty column, a database that is already there gains nothing from one
    expect(suggestMapping(null, ['Name', 'Blank'], [['a', '']])[1]).toEqual({
      kind: 'new',
      name: 'Blank',
      type: 'text',
    });
  });
});

describe('a cell of a csv', () => {
  const prop = (type: PropDef['type']): PropDef => ({ id: 'p', name: 'p', type, options: [] });

  it('keeps a written date on its day wherever the computer is', () => {
    const zone = process.env.TZ;
    // west of greenwich, where reading 2024-03-05 as utc midnight used to make it the 4th
    process.env.TZ = 'America/Sao_Paulo';
    try {
      expect(parseCellValue(prop('date'), '2024-03-05')).toBe('2024-03-05');
      expect(parseCellValue(prop('date'), '2024-03-05T23:30:00Z')).toBe('2024-03-05');
      expect(parseCellValue(prop('date'), 'March 3, 2025')).toBe('2025-03-03');
      expect(parseCellValue(prop('date'), 'soon')).toBeNull();
      // a day the calendar doesn't have is no date
      expect(parseCellValue(prop('date'), '2024-02-30')).toBeNull();
      expect(parseCellValue(prop('date'), '2024-13-01')).toBeNull();
      expect(parseCellValue(prop('date'), '2024-02-29')).toBe('2024-02-29');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('reads 1, x and a tick as a checked box, the way changing a type does', () => {
    for (const yes of ['1', 'x', 'X', 'yes', 'TRUE', '✓'])
      expect(parseCellValue(prop('checkbox'), yes)).toBe(true);
    for (const no of ['0', 'no', 'false']) expect(parseCellValue(prop('checkbox'), no)).toBe(false);
  });

  it('splits a relation into the titles it names', () => {
    expect(parseCellValue(prop('relation'), 'Dune, Emma,')).toEqual(['Dune', 'Emma']);
    expect(parseCellValue(prop('relation'), ' , ')).toBeNull();
  });
});
