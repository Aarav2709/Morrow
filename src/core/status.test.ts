import { describe, expect, it } from 'vitest';
import { automationEffects, formulaAs, TODAY } from './automations';
import {
  columnTotal,
  convertValue,
  defaultDatabase,
  filterOpsFor,
  formatValue,
  formulaResult,
  groupRows,
  matchesFilter,
  newView,
  parseCellValue,
  rollupOf,
  setRelatedLookup,
  sortRows,
} from './database';
import { tableIntoDatabase } from './csvMerge';
import { normalizeDatabase } from './migrations';
import { hasOptions, newPageMeta, PROP_TYPES } from './model';
import type { DatabaseDef, PageMeta, PropDef, PropValue } from './model';
import {
  dropStatusOption,
  groupValueOf,
  guessStatusGroup,
  optionsForType,
  orderedOptions,
  placeStatusOption,
  statusGroupFromValue,
  statusGroupOf,
  stepStatusOption,
  withoutStages,
} from './status';
import {
  composeFrontmatter,
  managedFrontmatter,
  readPageText,
  readProperty,
  renderPageText,
  takeProperties,
  writeProperty,
} from './vault/pageFile';

// the options are kept out of stage order on purpose, a status shows them stage by stage whatever their order
const status: PropDef = {
  id: 'status',
  name: 'Status',
  type: 'status',
  options: [
    { id: 'shipped', name: 'Shipped', color: 'green', group: 'done' },
    { id: 'todo', name: 'Not started', color: 'gray', group: 'todo' },
    { id: 'doing', name: 'In progress', color: 'blue', group: 'doing' },
    { id: 'done', name: 'Done', color: 'green', group: 'done' },
  ],
};
const database: DatabaseDef = {
  properties: [status, { id: 'finished', name: 'Finished on', type: 'date', options: [] }],
  views: [],
};
const row = (id: string, value: PropValue): PageMeta =>
  newPageMeta({ id, parentId: 'db', title: id, properties: value === null ? {} : { status: value } });

describe('status property', () => {
  it('is a type of its own with options, offered in the type menu after the selects', () => {
    expect(PROP_TYPES.indexOf('status')).toBe(PROP_TYPES.indexOf('multiSelect') + 1);
    expect(hasOptions('status')).toBe(true);
    expect(filterOpsFor('status')).toEqual(['is', 'isNot', 'empty', 'notEmpty']);
  });

  it('guesses the stage an option is in from its name, in each language', () => {
    expect(guessStatusGroup('Done')).toBe('done');
    expect(guessStatusGroup('Completed')).toBe('done');
    expect(guessStatusGroup('Cancelled')).toBe('done');
    expect(guessStatusGroup('In progress')).toBe('doing');
    expect(guessStatusGroup('Under review')).toBe('doing');
    expect(guessStatusGroup('Not started')).toBe('todo');
    expect(guessStatusGroup('Incomplete')).toBe('todo');
    expect(guessStatusGroup('Backlog')).toBe('todo');
    expect(guessStatusGroup('Hecho')).toBe('done');
    expect(guessStatusGroup('Em andamento')).toBe('doing');
    expect(guessStatusGroup('Не начато')).toBe('todo');
    expect(guessStatusGroup('Готово')).toBe('done');
  });

  it('shows, sorts and groups its options stage by stage', () => {
    expect(orderedOptions(status).map((option) => option.id)).toEqual(['todo', 'doing', 'shipped', 'done']);
    const rows = [row('a', 'done'), row('b', 'todo'), row('c', 'shipped'), row('d', null), row('e', 'doing')];
    expect(sortRows(rows, [{ prop: 'status', dir: 'asc' }], database).map((page) => page.id)).toEqual([
      'b',
      'e',
      'c',
      'a',
      'd',
    ]);
    const groups = groupRows(rows, 'status', database);
    expect(groups.map((group) => group.key)).toEqual([null, 'todo', 'doing', 'shipped', 'done']);
    expect(groups.map((group) => group.rows.map((page) => page.id))).toEqual([
      ['d'],
      ['b'],
      ['e'],
      ['c'],
      ['a'],
    ]);
    expect(formatValue(status, 'shipped')).toBe('Shipped');
  });

  it('can be filtered by a whole stage as well as by one option', () => {
    const rows = [row('a', 'done'), row('b', 'todo'), row('c', 'shipped'), row('d', null)];
    const filter = (op: 'is' | 'isNot', value: PropValue) =>
      rows
        .filter((page) => matchesFilter(page, { id: 'f', prop: 'status', op, value }, database))
        .map((page) => page.id);
    expect(filter('is', groupValueOf('done'))).toEqual(['a', 'c']);
    expect(filter('isNot', groupValueOf('done'))).toEqual(['b', 'd']);
    expect(filter('is', 'shipped')).toEqual(['c']);
    expect(statusGroupFromValue('group:nonsense')).toBeNull();
  });

  it('works out how many rows are complete, and what share of them, at the foot of a column', () => {
    const rows = [row('a', 'done'), row('b', 'todo'), row('c', 'shipped'), row('d', null)];
    expect(columnTotal('complete', rows, 'status', database)).toBe(2);
    expect(columnTotal('percentComplete', rows, 'status', database)).toBe(0.5);
    expect(columnTotal('percentComplete', [], 'status', database)).toBeNull();
  });

  it('keeps its options with their stages in the database file, and a select keeps none', () => {
    const select: PropDef = {
      id: 'kind',
      name: 'Kind',
      type: 'select',
      options: [{ id: 'bug', name: 'Bug', color: 'red', group: 'done' }],
    };
    const page = newPageMeta({
      id: 'db',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      database: { properties: [status, select], views: [] },
    });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(page, 'Tasks', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('type: status');
    expect(text).toContain('group: doing');
    expect(text.match(/group:/g)).toHaveLength(4);
    const read = readPageText(text).database!;
    expect(read.properties[0]).toEqual(status);
    expect(read.properties[1]!.options).toEqual([{ id: 'bug', name: 'Bug', color: 'red' }]);
  });

  it('puts an option a file gives without a stage, or with a wrong one, where its name says', () => {
    const read = normalizeDatabase({
      properties: [
        {
          id: 'status',
          name: 'Status',
          type: 'status',
          options: [
            { id: 'a', name: 'Finished', color: 'green' },
            { id: 'b', name: 'Doing', color: 'blue', group: 'later' },
            { id: 'c', name: 'Someday', color: 'gray' },
          ],
        },
      ],
      views: [{ id: 'v', name: 'Table', type: 'table', totals: { status: 'percentComplete' } }],
    })!;
    expect(read.properties[0]!.options.map((option) => option.group)).toEqual(['done', 'doing', 'todo']);
    expect(read.views[0]!.totals).toEqual({ status: 'percentComplete' });
  });

  it('writes a row’s status by name and reads it back, a new name joining the stage it sounds like', () => {
    expect(writeProperty(status, 'doing')).toBe('In progress');
    expect(readProperty(status, 'in progress', () => 'x')).toEqual({ value: 'doing', added: [] });
    const read = readProperty(status, 'Blocked', () => 'blocked');
    expect(read.value).toBe('blocked');
    expect(read.added).toEqual([{ id: 'blocked', name: 'Blocked', color: 'green', group: 'todo' }]);
    const copy = structuredClone(database);
    const properties: Record<string, PropValue> = {};
    const extra: Record<string, unknown> = { Status: 'Closed' };
    takeProperties(copy, extra, properties, () => 'closed');
    expect(properties).toEqual({ status: 'closed' });
    expect(copy.properties[0]!.options.at(-1)).toMatchObject({ name: 'Closed', group: 'done' });
    expect(extra).toEqual({});
  });

  it('keeps its options and values when turned into a select and back', () => {
    const select = {
      ...status,
      type: 'select' as const,
      options: optionsForType(status, 'select', () => []),
    };
    expect(select.options.every((option) => option.group === undefined)).toBe(true);
    expect(convertValue(status, select, 'doing')).toBe('doing');
    const back = { ...select, type: 'status' as const, options: optionsForType(select, 'status', () => []) };
    expect(back.options.map((option) => option.group)).toEqual(['done', 'todo', 'doing', 'done']);
    expect(convertValue(select, back, 'shipped')).toBe('shipped');
    const text: PropDef = { id: 't', name: 'T', type: 'text', options: [] };
    const made = optionsForType(text, 'status', () => [{ id: 'n', name: 'Finished', color: 'gray' }]);
    expect(made).toEqual([{ id: 'n', name: 'Finished', color: 'gray', group: 'done' }]);
    expect(convertValue(text, back, 'in progress')).toBe('doing');
  });

  it('takes the options of a csv column and adds the ones it lacks in the stage they sound like', () => {
    expect(parseCellValue(status, 'DONE')).toBe('done');
    let id = 0;
    const { database: grown, rows } = tableIntoDatabase(
      database,
      ['Name', 'Status'],
      [
        ['A', 'Done'],
        ['B', 'Waiting'],
        ['C', 'Resolved'],
      ],
      () => `new${++id}`,
    );
    expect(grown.properties[0]!.options.slice(4)).toMatchObject([
      { name: 'Waiting', group: 'todo' },
      { name: 'Resolved', group: 'done' },
    ]);
    expect(rows.map((item) => item.values.status)).toEqual(['done', 'new1', 'new2']);
  });

  it('is what a new database tracks, and what its boards and charts go by', () => {
    let id = 0;
    const made = defaultDatabase(() => `id${++id}`);
    const prop = made.properties[0]!;
    expect(prop.type).toBe('status');
    expect(prop.options.map((option) => [option.name, option.group])).toEqual([
      ['To do', 'todo'],
      ['Doing', 'doing'],
      ['Done', 'done'],
    ]);
    expect(made.views.find((view) => view.type === 'board')?.groupBy).toBe(prop.id);
    const withSelect: DatabaseDef = {
      properties: [{ id: 'kind', name: 'Kind', type: 'select', options: [] }, status],
      views: [],
    };
    expect(newView('board', withSelect, () => 'v').groupBy).toBe('status');
    expect(newView('dashboard', withSelect, () => 'w').widgets?.find((w) => w.kind === 'donut')?.prop).toBe(
      'status',
    );
  });
});

describe('status in rollups', () => {
  it('counts the related rows that are complete, whatever their options are called', () => {
    expect(rollupOf([true, false, true, false], 'percentComplete')).toBe(50);
    expect(rollupOf([true, false, true], 'complete')).toBe(2);
    const tasks: DatabaseDef = { properties: [status], views: [] };
    const task = (title: string, value: string) =>
      newPageMeta({ id: title, parentId: 'tasks', title, properties: { status: value } });
    setRelatedLookup((titles) =>
      [task('Write', 'done'), task('Edit', 'shipped'), task('Print', 'doing'), task('Post', 'todo')]
        .filter((page) => titles.includes(page.title))
        .map((page) => ({ page, database: tasks })),
    );
    try {
      const project: DatabaseDef = {
        properties: [{ id: 'rel', name: 'Tasks', type: 'relation', options: [] }],
        views: [],
      };
      const page = newPageMeta({
        id: 'p',
        parentId: 'projects',
        title: 'Book',
        properties: { rel: ['Write', 'Edit', 'Print', 'Post'] },
      });
      const formula = (text: string): PropDef => ({
        id: 'f',
        name: 'Progress',
        type: 'formula',
        options: [],
        formula: text,
        display: 'bar',
      });
      const result = (text: string) => formulaResult(page, formula(text), project).value;
      expect(result('rollup("Tasks", "Status", "percentComplete")')).toBe(50);
      expect(result('rollup("Tasks", "Status", "complete")')).toBe(2);
      expect(result('rollup("Tasks", "Status", "percentChecked")')).toBe(50);
      expect(result('rollup("Tasks", "Status", "list")')).toBe('Done, Shipped, In progress, Not started');
    } finally {
      setRelatedLookup(null);
    }
  });

  it('gives the option’s name to a formula', () => {
    const page = row('a', 'shipped');
    const prop: PropDef = {
      id: 'f',
      name: 'F',
      type: 'formula',
      options: [],
      formula: 'prop("Status") == "Shipped"',
    };
    expect(formulaResult(page, prop, database).value).toBe(true);
  });
});

// the values a row's automations set when its properties go from before to after
function automationValues(
  db: DatabaseDef,
  before: Record<string, PropValue>,
  after: Record<string, PropValue>,
  today: string,
): Record<string, PropValue> {
  const pages = [
    newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database: db }),
    newPageMeta({ id: 'r', parentId: 'db', title: 'Row', properties: after }),
  ];
  const state = { pages: Object.fromEntries(pages.map((page) => [page.id, page])), docs: {} };
  const commands = automationEffects(state, 'r', before, { today, now: 1, newId: () => 'new' });
  return Object.assign(
    {},
    ...commands.map((command) => (command.type === 'page.setProperties' ? command.values : {})),
  ) as Record<string, PropValue>;
}

describe('status in automations', () => {
  const automated: DatabaseDef = {
    ...database,
    properties: [
      ...database.properties,
      { id: 'review', name: 'Review', type: 'status', options: status.options },
    ],
    automations: [
      {
        id: 'a',
        trigger: { kind: 'value', prop: 'status', value: groupValueOf('done') },
        actions: [{ kind: 'set', values: { finished: { value: TODAY } } }],
      },
      {
        id: 'b',
        trigger: { kind: 'value', prop: 'status', value: groupValueOf('doing') },
        actions: [{ kind: 'set', values: { review: { value: groupValueOf('done') } } }],
      },
    ],
  };

  it('go off when a status comes into a stage, through any of its options', () => {
    expect(automationValues(automated, { status: 'doing' }, { status: 'shipped' }, '2026-12-19')).toEqual({
      finished: '2026-12-19',
    });
    expect(automationValues(automated, { status: 'todo' }, { status: 'done' }, '2026-12-19')).toEqual({
      finished: '2026-12-19',
    });
  });

  it('stay quiet when a status moves between two options of the same stage', () => {
    expect(
      automationValues(
        automated,
        { status: 'shipped' },
        { status: 'done', finished: '2026-01-01' },
        '2026-12-19',
      ),
    ).toEqual({});
  });

  it('set a status to the first option of a stage, unless it is in that stage already', () => {
    expect(automationValues(automated, { status: 'todo' }, { status: 'doing' }, '2026-12-19')).toEqual({
      review: 'shipped',
    });
    expect(
      automationValues(automated, { status: 'todo' }, { status: 'doing', review: 'done' }, '2026-12-19'),
    ).toEqual({});
    expect(statusGroupOf(status, 'shipped')).toBe('done');
  });

  it('turn what a formula gives into the option of that name', () => {
    expect(formulaAs(status, 'in progress')).toBe('doing');
    expect(formulaAs(status, 'nothing like it')).toBeUndefined();
  });
});

describe('moving a status option in its settings', () => {
  const shown = (options: PropDef['options']) =>
    orderedOptions({ type: 'status', options }).map((option) => `${option.id}:${option.group}`);
  const options: PropDef['options'] = [
    { id: 'a', name: 'A', color: 'gray', group: 'todo' },
    { id: 'b', name: 'B', color: 'gray', group: 'todo' },
    { id: 'c', name: 'C', color: 'gray', group: 'todo' },
    { id: 'd', name: 'D', color: 'blue', group: 'doing' },
    { id: 'e', name: 'E', color: 'green', group: 'done' },
  ];

  it('drops an option dragged down after the one it lands on, and one dragged up before it', () => {
    expect(shown(dropStatusOption(options, 'a', 'b', 'todo'))).toEqual([
      'b:todo',
      'a:todo',
      'c:todo',
      'd:doing',
      'e:done',
    ]);
    expect(shown(dropStatusOption(options, 'a', 'c', 'todo'))).toEqual([
      'b:todo',
      'c:todo',
      'a:todo',
      'd:doing',
      'e:done',
    ]);
    expect(shown(dropStatusOption(options, 'c', 'a', 'todo'))).toEqual([
      'c:todo',
      'a:todo',
      'b:todo',
      'd:doing',
      'e:done',
    ]);
    expect(shown(dropStatusOption(options, 'b', 'd', 'doing'))).toEqual([
      'a:todo',
      'c:todo',
      'd:doing',
      'b:doing',
      'e:done',
    ]);
    expect(shown(dropStatusOption(options, 'e', 'd', 'doing'))).toEqual([
      'a:todo',
      'b:todo',
      'c:todo',
      'e:doing',
      'd:doing',
    ]);
  });

  it('puts an option dropped on a stage first in it, or at its end when there is none to go before', () => {
    expect(shown(placeStatusOption(options, 'e', 'a', 'todo'))[0]).toBe('e:todo');
    expect(shown(placeStatusOption(options, 'a', null, 'done')).at(-1)).toBe('a:done');
    expect(placeStatusOption(options, 'a', 'a', 'todo')).toBe(options);
  });

  it('steps an option with the arrow keys within its stage and over into the next one', () => {
    expect(shown(stepStatusOption(options, 'a', 1)).slice(0, 2)).toEqual(['b:todo', 'a:todo']);
    expect(shown(stepStatusOption(options, 'c', 1))).toEqual([
      'a:todo',
      'b:todo',
      'c:doing',
      'd:doing',
      'e:done',
    ]);
    expect(shown(stepStatusOption(options, 'd', -1))).toEqual([
      'a:todo',
      'b:todo',
      'c:todo',
      'd:todo',
      'e:done',
    ]);
    expect(stepStatusOption(options, 'a', -1)).toBe(options);
    expect(stepStatusOption(options, 'e', 1)).toBe(options);
  });
});

describe('a status that changes type', () => {
  it('lets go of the filters, automations and totals that go by a stage', () => {
    const db: DatabaseDef = {
      properties: [status, { id: 'finished', name: 'Finished on', type: 'date', options: [] }],
      views: [
        {
          id: 'v',
          name: 'Table',
          type: 'table',
          filters: [
            { id: 'f1', prop: 'status', op: 'is', value: groupValueOf('done') },
            { id: 'f2', prop: 'status', op: 'is', value: 'doing' },
          ],
          sorts: [],
          hidden: [],
          groupBy: null,
          dateProp: null,
          totals: { status: 'percentComplete', finished: 'filled' },
        },
      ],
      automations: [
        {
          id: 'a',
          trigger: { kind: 'value', prop: 'status', value: groupValueOf('done') },
          actions: [{ kind: 'set', values: { finished: { value: TODAY } } }],
        },
        {
          id: 'b',
          trigger: { kind: 'value', prop: 'status', value: 'done' },
          actions: [{ kind: 'set', values: { finished: { value: TODAY } } }],
        },
      ],
    };
    const left = withoutStages(db, 'status');
    expect(left.views[0]!.filters.map((rule) => rule.id)).toEqual(['f2']);
    expect(left.views[0]!.totals).toEqual({ finished: 'filled' });
    expect(left.automations!.map((automation) => automation.id)).toEqual(['b']);
  });

  it('sets nothing on a select from an automation left setting it to a stage', () => {
    const select: PropDef = { ...status, id: 'kind', name: 'Kind', type: 'select' };
    const db: DatabaseDef = {
      properties: [status, select],
      views: [],
      automations: [
        {
          id: 'a',
          trigger: { kind: 'value', prop: 'status', value: 'done' },
          actions: [{ kind: 'set', values: { kind: { value: groupValueOf('done') } } }],
        },
      ],
    };
    expect(automationValues(db, { status: 'todo' }, { status: 'done' }, '2026-12-19')).toEqual({});
  });
});
