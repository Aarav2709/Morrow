import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatValue,
  formulaResult,
  matchesFilter,
  numericProp,
  propType,
  relatedPages,
  rollupCalc,
  rollupCalcsFor,
  rollupOf,
  rollupResult,
  setRelatedLookup,
  sortRows,
  valueOf,
} from './database';
import { newPageMeta, ROLLUP_CALCS } from './model';
import type { DatabaseDef, PageMeta, PropDef, PropValue, RollupCalc, WorkspaceState } from './model';
import { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const tasks: DatabaseDef = {
  properties: [
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'done', name: 'Done', type: 'checkbox', options: [] },
    { id: 'due', name: 'Due', type: 'date', options: [] },
    {
      id: 'tags',
      name: 'Tags',
      type: 'multiSelect',
      options: [
        { id: 'o1', name: 'Home', color: 'gray' },
        { id: 'o2', name: 'Work', color: 'blue' },
      ],
    },
    { id: 'double', name: 'Double', type: 'formula', options: [], formula: 'prop("Hours") * 2' },
  ],
  views: [],
};

const rollup = (property: string, calc: RollupCalc, id = 'r'): PropDef => ({
  id,
  name: `Rolled ${id}`,
  type: 'rollup',
  options: [],
  rollup: { relation: 'rel', property, calc },
});

const projects: DatabaseDef = {
  properties: [{ id: 'rel', name: 'Tasks', type: 'relation', options: [], relation: 'tasks' }],
  views: [],
};

const page = (
  id: string,
  parentId: string | null,
  title: string,
  properties: Record<string, PropValue> = {},
) => newPageMeta({ id, parentId, title, properties });

const taskRows = [
  page('t1', 'tasks', 'Write', { hours: 3, done: true, due: '2024-03-10', tags: ['o1', 'o2'] }),
  page('t2', 'tasks', 'Edit', { hours: 2, done: false, due: '2024-03-01', tags: ['o2'] }),
  page('t3', 'tasks', 'Print', { hours: 7 }),
  page('t4', 'tasks', 'Ship'),
];

function workspace(database: DatabaseDef, rows: PageMeta[]): WorkspaceState {
  const pages = [
    newPageMeta({ id: 'tasks', parentId: null, title: 'Tasks', kind: 'database', database: tasks }),
    newPageMeta({ id: 'projects', parentId: null, title: 'Projects', kind: 'database', database }),
    ...taskRows,
    ...rows,
  ];
  return { pages: Object.fromEntries(pages.map((item) => [item.id, item])), docs: {} };
}

let state: WorkspaceState;
const use = (next: WorkspaceState) => {
  state = next;
};
beforeEach(() => setRelatedLookup((titles, databaseId) => relatedPages(state, titles, databaseId)));
afterEach(() => setRelatedLookup(null));

describe('rollup calculations', () => {
  it('counts pages, values and unique values, and the share of them that is empty', () => {
    const items: PropValue[] = [['Home', 'Work'], ['Work'], null, []];
    expect(rollupCalc(items, 'showOriginal')).toEqual(['Home', 'Work', 'Work']);
    expect(rollupCalc(items, 'showUnique')).toEqual(['Home', 'Work']);
    expect(rollupCalc(items, 'countAll')).toBe(4);
    expect(rollupCalc(items, 'countValues')).toBe(3);
    expect(rollupCalc(items, 'countUnique')).toBe(2);
    expect(rollupCalc(items, 'countEmpty')).toBe(2);
    expect(rollupCalc(items, 'countNotEmpty')).toBe(2);
    expect(rollupCalc(items, 'percentEmpty')).toBe(50);
    expect(rollupCalc(items, 'percentNotEmpty')).toBe(50);
    expect(rollupCalc([1, null, null], 'percentNotEmpty')).toBe(33.33);
    expect(rollupCalc([], 'percentEmpty')).toBe(0);
    expect(rollupCalc([], 'showOriginal')).toBeNull();
  });

  it('works out sums, middles and spans of numbers, leaving out what is not one', () => {
    const items: PropValue[] = [4, 1, null, 'x', 10];
    expect(rollupCalc(items, 'sum')).toBe(15);
    expect(rollupCalc(items, 'average')).toBe(5);
    expect(rollupCalc(items, 'median')).toBe(4);
    expect(rollupCalc([4, 1, 3, 10], 'median')).toBe(3.5);
    expect(rollupCalc(items, 'min')).toBe(1);
    expect(rollupCalc(items, 'max')).toBe(10);
    expect(rollupCalc(items, 'range')).toBe(9);
    expect(rollupCalc([], 'sum')).toBe(0);
    for (const calc of ['average', 'median', 'min', 'max', 'range'] as const)
      expect(rollupCalc([null, 'x'], calc)).toBeNull();
  });

  it('finds the earliest and latest day and the days between them', () => {
    const items: PropValue[] = ['2024-03-10', null, '2024-02-28', '2024-03-01T09:30'];
    expect(rollupCalc(items, 'earliest')).toBe('2024-02-28');
    expect(rollupCalc(items, 'latest')).toBe('2024-03-10');
    // 2024 is a leap year, and a time of day does not move the count
    expect(rollupCalc(items, 'dateRange')).toBe(11);
    expect(rollupCalc(['2024-10-20', '2024-10-30'], 'dateRange')).toBe(10);
    expect(rollupCalc([null], 'earliest')).toBeNull();
    expect(rollupCalc([], 'dateRange')).toBeNull();
  });

  it('counts ticked and unticked boxes and shows each one', () => {
    const items: PropValue[] = [true, false, true, true];
    expect(rollupCalc(items, 'checked')).toBe(3);
    expect(rollupCalc(items, 'unchecked')).toBe(1);
    expect(rollupCalc(items, 'percentChecked')).toBe(75);
    expect(rollupCalc(items, 'percentUnchecked')).toBe(25);
    expect(rollupCalc(items, 'showOriginal')).toEqual(['Yes', 'No', 'Yes', 'Yes']);
  });

  it('offers the calculations that fit the property rolled up', () => {
    expect(rollupCalcsFor('checkbox')).toContain('percentChecked');
    expect(rollupCalcsFor('checkbox')).not.toContain('sum');
    expect(rollupCalcsFor('number')).toEqual(expect.arrayContaining(['sum', 'median', 'range']));
    expect(rollupCalcsFor('number')).not.toContain('earliest');
    expect(rollupCalcsFor('date')).toEqual(expect.arrayContaining(['earliest', 'latest', 'dateRange']));
    expect(rollupCalcsFor('title')).not.toContain('sum');
    expect(rollupCalcsFor('formula')).toEqual(expect.arrayContaining(['sum', 'dateRange']));
    // every calculation is offered for some property
    const offered = new Set(
      (['title', 'number', 'date', 'checkbox'] as const).flatMap((type) => rollupCalcsFor(type)),
    );
    expect(ROLLUP_CALCS.filter((calc) => !offered.has(calc))).toEqual([]);
  });
});

describe('rollup properties', () => {
  const row = page('p', 'projects', 'Book', { rel: ['Write', 'Edit', 'print', 'Write', 'Missing'] });

  it('rolls up a property of the rows a relation links to, each linked row once', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [
        ...projects.properties,
        rollup('hours', 'sum', 'sum'),
        rollup('hours', 'median', 'median'),
        rollup('title', 'showOriginal', 'names'),
        rollup('tags', 'showUnique', 'tags'),
        rollup('tags', 'countValues', 'values'),
        rollup('due', 'earliest', 'first'),
        rollup('due', 'dateRange', 'span'),
        rollup('done', 'percentChecked', 'share'),
        rollup('double', 'max', 'formula'),
      ],
    };
    use(workspace(database, [row]));
    const value = (id: string) => valueOf(row, id, database);
    expect(value('sum')).toBe(12);
    expect(value('median')).toBe(3);
    expect(value('names')).toEqual(['Write', 'Edit', 'Print']);
    expect(value('tags')).toEqual(['Home', 'Work']);
    expect(value('values')).toBe(3);
    expect(value('first')).toBe('2024-03-01');
    expect(value('span')).toBe(9);
    expect(value('share')).toBe(33.33);
    expect(value('formula')).toBe(14);
  });

  it('rolls up the day each linked row was made, on the calendar of this computer', () => {
    const madeAt = (day: number) => new Date(2024, 2, day, 23, 30).getTime();
    const timedTasks: DatabaseDef = {
      ...tasks,
      properties: [...tasks.properties, { id: 'made', name: 'Created', type: 'createdTime', options: [] }],
    };
    const database: DatabaseDef = {
      ...projects,
      properties: [
        ...projects.properties,
        rollup('made', 'earliest', 'first'),
        rollup('made', 'dateRange', 'span'),
      ],
    };
    const base = workspace(database, [row]);
    const made: Record<string, number> = { t1: madeAt(9), t2: madeAt(2), t3: madeAt(5) };
    use({
      ...base,
      pages: Object.fromEntries(
        Object.values(base.pages).map((item) => [
          item.id,
          item.id === 'tasks'
            ? { ...item, database: timedTasks }
            : { ...item, createdAt: made[item.id] ?? item.createdAt },
        ]),
      ),
    });
    expect(valueOf(row, 'first', database)).toBe('2024-03-02');
    expect(valueOf(row, 'span', database)).toBe(7);
    expect(rollupCalcsFor('createdTime')).toEqual(rollupCalcsFor('date'));
  });

  it('is empty until it has a relation, and when the relation is gone', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [
        ...projects.properties,
        { id: 'bare', name: 'Bare', type: 'rollup', options: [] },
        {
          ...rollup('hours', 'sum', 'gone'),
          rollup: { relation: 'nothing', property: 'hours', calc: 'sum' },
        },
      ],
    };
    use(workspace(database, [row]));
    expect(rollupResult(row, database.properties[1]!, database)).toEqual({ value: null, error: null });
    expect(rollupResult(row, database.properties[2]!, database)).toEqual({ value: null, error: null });
  });

  it('can be sorted, filtered and totalled as what it works out', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [...projects.properties, rollup('hours', 'sum', 'sum'), rollup('due', 'latest', 'last')],
    };
    const small = page('q', 'projects', 'Leaflet', { rel: ['Edit'] });
    use(workspace(database, [row, small]));
    expect(propType(database, 'sum')).toBe('number');
    expect(propType(database, 'last')).toBe('date');
    expect(numericProp(database.properties[1]!)).toBe(true);
    expect(numericProp(database.properties[2]!)).toBe(false);
    expect(sortRows([row, small], [{ prop: 'sum', dir: 'asc' }], database).map((item) => item.id)).toEqual([
      'q',
      'p',
    ]);
    expect(matchesFilter(row, { id: 'f', prop: 'sum', op: 'gt', value: 5 }, database)).toBe(true);
    expect(matchesFilter(small, { id: 'f', prop: 'sum', op: 'gt', value: 5 }, database)).toBe(false);
    expect(matchesFilter(row, { id: 'f', prop: 'last', op: 'is', value: '2024-03-10' }, database)).toBe(true);
  });

  it('writes what it works out as plain text', () => {
    expect(formatValue(rollup('hours', 'percentEmpty'), 12.5)).toBe('12.5%');
    expect(formatValue(rollup('due', 'dateRange'), 1)).toBe('1 day');
    expect(formatValue(rollup('due', 'dateRange'), 9)).toBe('9 days');
    expect(formatValue(rollup('title', 'showOriginal'), ['A', 'B'])).toBe('A, B');
    expect(formatValue(rollup('hours', 'average'), 10 / 3)).toBe('3.333333');
  });

  it('stops with a message when rollups roll each other up in a loop', () => {
    const loop: DatabaseDef = {
      properties: [
        { id: 'rel', name: 'Next', type: 'relation', options: [], relation: 'projects' },
        rollup('r', 'sum'),
      ],
      views: [],
    };
    const a = page('a', 'projects', 'A', { rel: ['B'] });
    const b = page('b', 'projects', 'B', { rel: ['A'] });
    use(workspace(loop, [a, b]));
    expect(rollupResult(a, loop.properties[1]!, loop).error).toMatch(/loop/);
  });

  it('stops at once when a formula and a rollup go round in a loop over many linked rows', () => {
    const loop: DatabaseDef = {
      properties: [
        { id: 'rel', name: 'Links', type: 'relation', options: [], relation: 'projects' },
        rollup('f', 'sum'),
        { id: 'f', name: 'Plus one', type: 'formula', options: [], formula: 'prop("Rolled r") + 1' },
      ],
      views: [],
    };
    // every row links to every row, so working each step out again would take millions of steps
    const names = Array.from({ length: 30 }, (_, index) => `Row ${index}`);
    const rows = names.map((name, index) => page(`row${index}`, 'projects', name, { rel: names }));
    use(workspace(loop, rows));
    const started = Date.now();
    expect(rollupResult(rows[0]!, loop.properties[1]!, loop).error).toMatch(/loop/);
    expect(formulaResult(rows[0]!, loop.properties[2]!, loop).error).toMatch(/loop/);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('keeps a formula working that uses another formula with no loop', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [
        ...projects.properties,
        { id: 'broken', name: 'Broken', type: 'formula', options: [], formula: 'prop("Nothing") +' },
        {
          id: 'uses',
          name: 'Uses',
          type: 'formula',
          options: [],
          formula: 'if(empty(prop("Broken")), 1, 2)',
        },
      ],
    };
    const row = page('p', 'projects', 'Book');
    use(workspace(database, [row]));
    expect(formulaResult(row, database.properties[2]!, database)).toEqual({ value: 1, error: null });
  });

  it('is found by a formula, and rollup() in a formula takes every calculation', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [
        ...projects.properties,
        rollup('hours', 'sum', 'sum'),
        { id: 'f', name: 'Days', type: 'formula', options: [], formula: 'prop("Rolled sum") / 8' },
      ],
    };
    use(workspace(database, [row]));
    expect(formulaResult(row, database.properties[2]!, database).value).toBe(1.5);
    const formula = (source: string) =>
      formulaResult(row, { id: 'x', name: 'X', type: 'formula', options: [], formula: source }, database);
    expect(formula('rollup("Tasks", "Hours", "median")').value).toBe(3);
    expect(formula('rollup("Tasks", "Due", "dateRange")').value).toBe(9);
    expect(formula('rollup("Tasks", "Tags", "countUnique")').value).toBe(2);
    expect(formula('rollup("Tasks", "Name", "count")').value).toBe(3);
    expect(formula('rollup("Tasks", "Tags", "list")').value).toBe('Home, Work, Work');
    expect(formula('rollup("Tasks", "Hours", "nonsense")').error).toMatch(/not nonsense/);
    expect(rollupOf(['a', null, 'b'], 'filled')).toBe(2);
  });
});

describe('rollups in files', () => {
  it('keep their relation, property and calculation through a save and a load', () => {
    const database: DatabaseDef = {
      properties: [
        { id: 'rel', name: 'Tasks', type: 'relation', options: [], relation: 'tasks' },
        rollup('hours', 'median'),
        { id: 'bare', name: 'Bare', type: 'rollup', options: [] },
      ],
      views: [],
    };
    const meta = newPageMeta({ id: 'db', parentId: null, title: 'Projects', kind: 'database', database });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(meta, 'Projects', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('calc: median');
    expect(readPageText(text).database).toEqual(database);
    // a calculation morrow does not know shows the values, a property that is no id rolls up the names
    const odd = text.replace('calc: median', 'calc: wobble').replace('property: hours', 'property: "no id!"');
    expect(readPageText(odd).database!.properties[1]!.rollup).toEqual({
      relation: 'rel',
      property: 'title',
      calc: 'showOriginal',
    });
  });

  it('are never written to or read from a row', () => {
    const database: DatabaseDef = {
      ...projects,
      properties: [...projects.properties, rollup('hours', 'sum')],
    };
    const row = page('p', 'db', 'Book', { rel: ['Write'], r: 12 });
    const frontmatter = managedFrontmatter(row, 'Book', database);
    expect([...frontmatter.keys()]).toContain('Tasks');
    expect([...frontmatter.keys()]).not.toContain('Rolled r');
  });
});
