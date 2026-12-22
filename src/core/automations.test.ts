import { describe, expect, it } from 'vitest';
import {
  automationEffects,
  automationToYaml,
  formulaAs,
  normalizeAutomations,
  THIS_PAGE,
  TODAY,
} from './automations';
import type { Automation, AutomationRun } from './automations';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { TITLE_PROP } from './database';
import { newPageMeta } from './model';
import type { DatabaseDef, PageMeta, PropValue, WorkspaceState } from './model';

const tasks = (automations: Automation[]): DatabaseDef => ({
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'todo', name: 'To do', color: 'gray' },
        { id: 'done', name: 'Done', color: 'green' },
      ],
    },
    { id: 'finished', name: 'Finished on', type: 'date', options: [] },
    { id: 'tick', name: 'Archived', type: 'checkbox', options: [] },
    { id: 'note', name: 'Note', type: 'text', options: [] },
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'pay', name: 'Pay', type: 'number', options: [] },
    { id: 'project', name: 'Project', type: 'relation', options: [], relation: 'projects' },
  ],
  views: [],
  automations,
});

const projects: DatabaseDef = {
  properties: [
    {
      id: 'stage',
      name: 'Stage',
      type: 'select',
      options: [
        { id: 'open', name: 'Open', color: 'blue' },
        { id: 'shipped', name: 'Shipped', color: 'green' },
      ],
    },
    { id: 'last', name: 'Last task', type: 'text', options: [] },
  ],
  views: [],
};

const invoices: DatabaseDef = {
  properties: [
    { id: 'amount', name: 'Amount', type: 'number', options: [] },
    { id: 'for', name: 'For', type: 'relation', options: [], relation: 'tasks' },
    { id: 'sent', name: 'Sent on', type: 'date', options: [] },
  ],
  views: [],
};

function workspace(automations: Automation[], ...rows: PageMeta[]): WorkspaceState {
  const pages = [
    newPageMeta({
      id: 'tasks',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      database: tasks(automations),
    }),
    newPageMeta({ id: 'projects', parentId: null, title: 'Projects', kind: 'database', database: projects }),
    newPageMeta({ id: 'invoices', parentId: null, title: 'Invoices', kind: 'database', database: invoices }),
    ...rows,
  ];
  return { pages: Object.fromEntries(pages.map((page) => [page.id, page])), docs: {} };
}

const row = (id: string, parentId: string, title: string, properties: Record<string, PropValue> = {}) =>
  newPageMeta({ id, parentId, title, properties });

function runner(compute?: AutomationRun['compute']): AutomationRun {
  let next = 0;
  return {
    today: '2026-11-20',
    now: 1,
    newId: () => `new${++next}`,
    fired: new Set(),
    made: new Map(),
    compute,
  };
}

function apply(state: WorkspaceState, commands: Command[]): WorkspaceState {
  return commands.reduce((current, command) => {
    const result = applyCommand(current, command);
    if (!result.ok) throw new Error(result.error);
    return result.value.state;
  }, state);
}

const whenDone = (id: string, ...actions: Automation['actions']): Automation => ({
  id,
  trigger: { kind: 'value', prop: 'status', value: 'done' },
  actions,
});

describe('database automations', () => {
  it('set a property when another comes to have the value watched for', () => {
    const automations: Automation[] = [
      whenDone('a', { kind: 'set', values: { finished: { value: TODAY } } }),
      {
        id: 'b',
        trigger: { kind: 'value', prop: 'tick', value: true },
        actions: [{ kind: 'set', values: { note: { value: 'Put away' } } }],
      },
    ];
    const state = workspace(automations, row('r', 'tasks', 'Write', { status: 'done' }));
    expect(automationEffects(state, 'r', {}, runner())).toEqual([
      { type: 'page.setProperties', id: 'r', values: { finished: '2026-11-20' }, now: 1 },
    ]);
    const ticked = workspace(automations, row('r', 'tasks', 'Write', { tick: true }));
    expect(automationEffects(ticked, 'r', { tick: false }, runner())).toEqual([
      { type: 'page.setProperties', id: 'r', values: { note: 'Put away' }, now: 1 },
    ]);
  });

  it('stay quiet when the value was already there, so later edits keep what was set', () => {
    const state = workspace(
      [whenDone('a', { kind: 'set', values: { finished: { value: TODAY } } })],
      row('r', 'tasks', 'Write', { status: 'done', note: 'x' }),
    );
    expect(automationEffects(state, 'r', { status: 'done' }, runner())).toEqual([]);
  });

  it('run when a page is added, and not when one already there is edited', () => {
    const automations: Automation[] = [
      {
        id: 'a',
        trigger: { kind: 'added' },
        actions: [{ kind: 'set', values: { status: { value: 'todo' } } }],
      },
    ];
    const state = workspace(automations, row('r', 'tasks', 'Write'));
    expect(automationEffects(state, 'r', null, runner())).toEqual([
      { type: 'page.setProperties', id: 'r', values: { status: 'todo' }, now: 1 },
    ]);
    expect(automationEffects(state, 'r', {}, runner())).toEqual([]);
  });

  it('run when a property is edited in any way', () => {
    const automations: Automation[] = [
      {
        id: 'a',
        trigger: { kind: 'edited', prop: 'hours' },
        actions: [{ kind: 'set', values: { note: { value: 'Changed' } } }],
      },
    ];
    const state = workspace(automations, row('r', 'tasks', 'Write', { hours: 3 }));
    expect(automationEffects(state, 'r', { hours: 2 }, runner())).toHaveLength(1);
    expect(automationEffects(state, 'r', { hours: 3 }, runner())).toEqual([]);
    expect(automationEffects(state, 'r', null, runner())).toEqual([]);
  });

  it('run their actions one after another, a formula reading what an earlier one set', () => {
    const state = workspace(
      [
        whenDone(
          'a',
          { kind: 'set', values: { hours: { value: 4 } } },
          { kind: 'set', values: { pay: { value: null, formula: 'prop("Hours") * 10' } } },
        ),
      ],
      row('r', 'tasks', 'Write', { status: 'done' }),
    );
    expect(automationEffects(state, 'r', {}, runner())).toEqual([
      { type: 'page.setProperties', id: 'r', values: { hours: 4, pay: 40 }, now: 1 },
    ]);
  });

  it('add a page to another database, with values and a title worked out from the row', () => {
    const state = workspace(
      [
        whenDone('a', {
          kind: 'add',
          database: 'invoices',
          values: {
            [TITLE_PROP]: { value: null, formula: '"Invoice for " + prop("Name")' },
            amount: { value: null, formula: 'prop("Hours") * 50' },
            for: { value: THIS_PAGE },
            sent: { value: TODAY },
          },
        }),
      ],
      row('r', 'tasks', 'Write', { status: 'done', hours: 2 }),
    );
    const commands = automationEffects(state, 'r', {}, runner());
    expect(commands).toEqual([
      {
        type: 'page.create',
        id: 'new1',
        parentId: 'invoices',
        now: 1,
        title: 'Invoice for Write',
        properties: { amount: 100, for: ['Write'], sent: '2026-11-20' },
      },
    ]);
    expect(apply(state, commands).pages.new1!.parentId).toBe('invoices');
  });

  it('link the page that set it off only through a relation that can hold it', () => {
    const state = workspace(
      [
        whenDone('a', {
          kind: 'add',
          database: 'invoices',
          values: { [TITLE_PROP]: { value: 'Bill' }, for: { value: THIS_PAGE } },
        }),
        whenDone('b', { kind: 'set', values: { project: { value: THIS_PAGE } } }),
      ],
      row('r', 'tasks', 'Write', { status: 'done' }),
    );
    // for links to tasks, so it takes the row. project links to projects, where the row is not a page
    expect(automationEffects(state, 'r', {}, runner())).toEqual([
      {
        type: 'page.create',
        id: 'new1',
        parentId: 'invoices',
        now: 1,
        title: 'Bill',
        properties: { for: ['Write'] },
      },
    ]);
  });

  it('edit the pages the row links to, or the pages a filter lets through', () => {
    const rows = [
      row('r', 'tasks', 'Write', { status: 'done', project: ['Book'] }),
      row('p1', 'projects', 'Book', { stage: 'open' }),
      row('p2', 'projects', 'Film', { stage: 'open' }),
      row('p3', 'projects', 'Play', { stage: 'shipped' }),
    ];
    const linked = workspace(
      [
        whenDone('a', {
          kind: 'edit',
          database: 'projects',
          via: 'project',
          values: {
            stage: { value: null, formula: '"Shipped"' },
            last: { value: null, formula: 'prop("Name")' },
          },
        }),
      ],
      ...rows,
    );
    expect(automationEffects(linked, 'r', {}, runner())).toEqual([
      { type: 'page.setProperties', id: 'p1', values: { stage: 'shipped', last: 'Write' }, now: 1 },
    ]);
    const filtered = workspace(
      [
        whenDone('a', {
          kind: 'edit',
          database: 'projects',
          filters: [{ id: 'f', prop: 'stage', op: 'is', value: 'open' }],
          values: { last: { value: 'Busy' } },
        }),
      ],
      ...rows,
    );
    expect(
      automationEffects(filtered, 'r', {}, runner()).map((command) => 'id' in command && command.id),
    ).toEqual(['p1', 'p2']);
  });

  it('edit a page an earlier action added', () => {
    const state = workspace(
      [
        whenDone(
          'a',
          { kind: 'add', database: 'projects', values: { [TITLE_PROP]: { value: 'New' } } },
          { kind: 'edit', database: 'projects', values: { last: { value: 'Seen' } } },
        ),
      ],
      row('r', 'tasks', 'Write', { status: 'done' }),
    );
    expect(automationEffects(state, 'r', {}, runner())).toEqual([
      {
        type: 'page.create',
        id: 'new1',
        parentId: 'projects',
        now: 1,
        title: 'New',
        properties: { last: 'Seen' },
      },
    ]);
  });

  it('run once a row in a chain of changes, so automations that set each other off stop', () => {
    const state = workspace(
      [
        {
          id: 'a',
          trigger: { kind: 'edited', prop: 'note' },
          actions: [{ kind: 'set', values: { note: { value: null, formula: 'prop("Note") + "!"' } } }],
        },
      ],
      row('r', 'tasks', 'Write', { note: 'Hi' }),
    );
    const run = runner();
    const first = automationEffects(state, 'r', { note: 'Hello' }, run);
    expect(first).toEqual([{ type: 'page.setProperties', id: 'r', values: { note: 'Hi!' }, now: 1 }]);
    expect(automationEffects(apply(state, first), 'r', { note: 'Hi' }, run)).toEqual([]);
  });

  it('are not set off by what they did themselves, or by what came of it', () => {
    const state = workspace(
      [
        {
          id: 'a',
          trigger: { kind: 'added' },
          actions: [{ kind: 'add', database: 'tasks', values: { [TITLE_PROP]: { value: 'Follow up' } } }],
        },
        {
          id: 'b',
          trigger: { kind: 'added' },
          actions: [{ kind: 'set', values: { note: { value: 'New' } } }],
        },
      ],
      row('r', 'tasks', 'Write'),
    );
    const run = runner();
    const first = automationEffects(state, 'r', null, run);
    expect(first.map((command) => command.type)).toEqual(['page.create', 'page.setProperties']);
    // the page a added sets off b, but not a again, so it doesn't go on adding pages
    expect(automationEffects(apply(state, first), 'new1', null, run)).toEqual([
      { type: 'page.setProperties', id: 'new1', values: { note: 'New' }, now: 1 },
    ]);
  });

  it('leave a property alone when the formula gives something it cannot hold', () => {
    const state = workspace(
      [whenDone('a', { kind: 'set', values: { finished: { value: null, formula: 'x' } } })],
      row('r', 'tasks', 'Write', { status: 'done' }),
    );
    expect(
      automationEffects(
        state,
        'r',
        {},
        runner(() => 'soon'),
      ),
    ).toEqual([]);
  });
});

describe('formula values of automations', () => {
  const select = tasks([]).properties[0]!;
  it('turn into the kind of value the property holds', () => {
    expect(formulaAs({ id: 'n', name: 'N', type: 'number', options: [] }, '30')).toBe(30);
    expect(formulaAs({ id: 'd', name: 'D', type: 'date', options: [] }, '2026-12-20T00:00')).toBe(
      '2026-12-20',
    );
    expect(formulaAs(select, 'done')).toBe('done');
    expect(formulaAs(select, 'Nope')).toBeUndefined();
    expect(
      formulaAs({ id: 'm', name: 'M', type: 'multiSelect', options: select.options }, 'To do, Done'),
    ).toEqual(['todo', 'done']);
    expect(formulaAs({ id: 'r', name: 'R', type: 'relation', options: [], limit: 1 }, 'Book, Film')).toEqual([
      'Film',
    ]);
  });
});

describe('automations in a file', () => {
  it('are read back, broken ones left out, and the first kind read as a trigger and an action', () => {
    const read = normalizeAutomations([
      {
        id: 'a',
        when: { prop: 'status', value: 'done' },
        then: { prop: 'pay', value: 5, formula: 'prop("Hours") * 10' },
      },
      { id: 'b', when: { prop: 'status' } },
      { id: 'c', trigger: { kind: 'added' }, actions: [] },
      { id: 'd', trigger: { kind: 'value', prop: 'hours', value: Number.NaN }, actions: [] },
      'nonsense',
    ]);
    expect(read).toEqual([
      whenDone('a', { kind: 'set', values: { pay: { value: null, formula: 'prop("Hours") * 10' } } }),
    ]);
  });

  it('keep the first kind of automation in its shape, and write the others in full', () => {
    const simple = whenDone('a', { kind: 'set', values: { finished: { value: TODAY } } });
    expect(automationToYaml(simple)).toEqual({
      id: 'a',
      when: { prop: 'status', value: 'done' },
      then: { prop: 'finished', value: 'today' },
    });
    expect(normalizeAutomations([automationToYaml(simple)])).toEqual([simple]);
  });

  it('keep every trigger and action through a save and a load', async () => {
    const { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } =
      await import('./vault/pageFile');
    const automations: Automation[] = [
      {
        id: 'a',
        trigger: { kind: 'added' },
        actions: [
          { kind: 'set', values: { status: { value: 'todo' }, hours: { value: null, formula: '1 + 1' } } },
          {
            kind: 'add',
            database: 'invoices',
            values: { [TITLE_PROP]: { value: 'Bill' }, for: { value: THIS_PAGE } },
          },
        ],
      },
      {
        id: 'b',
        trigger: { kind: 'edited', prop: 'hours' },
        actions: [
          { kind: 'edit', database: 'projects', via: 'project', values: { last: { value: 'x' } } },
          {
            kind: 'edit',
            database: 'projects',
            filters: [{ id: 'f', prop: 'stage', op: 'is', value: 'open' }],
            values: { stage: { value: 'shipped' } },
          },
        ],
      },
      whenDone('c', { kind: 'set', values: { pay: { value: null, formula: 'prop("Hours") * 10' } } }),
    ];
    const database = tasks(automations);
    const page = newPageMeta({ id: 'tasks', parentId: null, title: 'Tasks', kind: 'database', database });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(page, 'Tasks', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('when:');
    expect(text).toContain('kind: added');
    expect(readPageText(text).database!.automations).toEqual(automations);
  });
});
