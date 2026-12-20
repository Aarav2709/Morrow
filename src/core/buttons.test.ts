import { describe, expect, it } from 'vitest';
import {
  ADDED_PAGE,
  BUTTON_PAGE,
  buttonBlockSource,
  buttonHosts,
  buttonToYaml,
  fillButtonText,
  normalizeButton,
  parseButtonBlock,
  runButton,
} from './buttons';
import type { ButtonDef, ButtonHost } from './buttons';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { TITLE_PROP } from './database';
import { docToMarkdown } from './markdown/serialize';
import { markdownToDoc } from './markdown/parse';
import { newPageMeta } from './model';
import type { DatabaseDef, PageMeta, PropValue, WorkspaceState } from './model';

const tasks: DatabaseDef = {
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
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'note', name: 'Note', type: 'text', options: [] },
    { id: 'due', name: 'Due', type: 'date', options: [] },
    {
      id: 'go',
      name: 'Finish',
      type: 'button',
      options: [],
      button: { label: '', steps: [{ kind: 'set', values: { status: { value: 'done' } } }] },
    },
  ],
  views: [],
};

const log: DatabaseDef = {
  properties: [{ id: 'what', name: 'What', type: 'text', options: [] }],
  views: [],
};

const row = (id: string, title: string, properties: Record<string, PropValue> = {}) =>
  newPageMeta({ id, parentId: 'tasks', title, properties });

function workspace(...pages: PageMeta[]): WorkspaceState {
  const all = [
    newPageMeta({ id: 'tasks', parentId: null, title: 'Tasks', kind: 'database', database: tasks }),
    newPageMeta({ id: 'log', parentId: null, title: 'Log', kind: 'database', database: log }),
    newPageMeta({ id: 'notes', parentId: null, title: 'Notes' }),
    ...pages,
  ];
  return { pages: Object.fromEntries(all.map((page) => [page.id, page])), docs: {} };
}

// a host that runs commands on a workspace of its own and writes down everything else a button asks for
function host(
  start: WorkspaceState,
  answers: { confirm?: boolean; maySend?: boolean; webhook?: Error } = {},
) {
  let state = start;
  let next = 0;
  const seen: string[] = [];
  const api: ButtonHost = {
    state: () => state,
    run: (commands: Command[]) => {
      for (const command of commands) {
        const result = applyCommand(state, command);
        if (!result.ok) return false;
        state = result.value.state;
      }
      seen.push(`run ${commands.length}`);
      return true;
    },
    newId: () => `new${++next}`,
    now: () => new Date(2026, 11, 19, 9, 30),
    confirm: async (message) => {
      seen.push(`confirm ${message}`);
      return answers.confirm ?? true;
    },
    notify: (message, pageId) => seen.push(`notify ${pageId} ${message}`),
    openPage: (id) => seen.push(`open ${id}`),
    openUrl: (url) => seen.push(`url ${url}`),
    maySend: async (site) => {
      if (answers.maySend === undefined) return true;
      seen.push(`may send ${site}`);
      return answers.maySend;
    },
    webhook: async (url, body) => {
      seen.push(`webhook ${url} ${body}`);
      if (answers.webhook) throw answers.webhook;
    },
    insert: (markdown, above) => seen.push(`insert ${above ? 'above' : 'below'} ${markdown}`),
  };
  return { api, seen, state: () => state };
}

describe('buttons', () => {
  it('read back from a file as they were written, every kind of step', () => {
    const button: ButtonDef = {
      label: 'Start the day',
      icon: '☀️',
      color: 'blue',
      steps: [
        { kind: 'variable', name: 'Total', formula: 'prop("Hours") * 2' },
        { kind: 'confirm', message: 'Sure?' },
        { kind: 'set', values: { status: { value: 'done' }, due: { value: 'today' } } },
        { kind: 'add', database: 'log', values: { [TITLE_PROP]: { value: '{{title}} done' } } },
        {
          kind: 'edit',
          database: 'tasks',
          filters: [{ id: 'f', prop: 'status', op: 'is', value: 'todo' }],
          values: { hours: { value: null, formula: '1 + 1' } },
        },
        { kind: 'insert', markdown: '- [ ] {{today}}', above: true },
        { kind: 'open', page: ADDED_PAGE },
        { kind: 'url', url: 'https://example.com/{{title}}' },
        { kind: 'notify', message: 'Done {{Total}}' },
        { kind: 'webhook', url: 'https://hooks.example.com/x', body: '{"a":1}' },
      ],
    };
    expect(normalizeButton(buttonToYaml(button))).toEqual(button);
    expect(parseButtonBlock(buttonBlockSource(button))).toEqual(button);
  });

  it('leave out steps that make no sense, and never send or open anything but the web', () => {
    const button = normalizeButton({
      label: 7,
      color: 'tartan',
      steps: [
        { kind: 'webhook', url: 'file:///etc/passwd' },
        { kind: 'url', url: 'javascript:alert(1)' },
        { kind: 'url', url: 'mailto:me@example.com' },
        { kind: 'open', page: '../x' },
        { kind: 'variable', name: 'no{good}', formula: '1' },
        { kind: 'insert', markdown: '   ' },
        { kind: 'set', values: {} },
        { kind: 'launch', what: 'rockets' },
        'nonsense',
      ],
    });
    expect(button).toEqual({ label: '', steps: [{ kind: 'url', url: 'mailto:me@example.com' }] });
    expect(parseButtonBlock('label: [oops')).toBeNull();
    expect(parseButtonBlock('just words')).toBeNull();
    expect(
      normalizeButton({ steps: Array.from({ length: 40 }, () => ({ kind: 'confirm' })) })!.steps,
    ).toHaveLength(20);
  });

  it('name the websites they send to or open', () => {
    expect(
      buttonHosts({
        label: '',
        steps: [
          { kind: 'webhook', url: 'https://Hooks.Example.com/a?b' },
          { kind: 'url', url: 'https://example.org' },
          { kind: 'url', url: 'mailto:me@example.com' },
        ],
      }),
    ).toEqual(['hooks.example.com', 'example.org']);
  });

  it('fill placeholders in with the page, today, properties, variables and formulas', () => {
    const page = row('a', 'Write report', { status: 'todo', hours: 3 });
    const text = fillButtonText(
      '{{title}} {{date}} {{time}} {{page}} {{today}} {{Status}} {{hours}} {{Total}} {{= prop("Hours") + 1}} {{nothing}}',
      { page, database: tasks, variables: { Total: 6 }, now: new Date(2026, 11, 19, 9, 30) },
    );
    expect(text).toBe(
      'Write report 2026-12-19 09:30 [[Write report]] [[2026-12-19]] To do 3 6 4 {{nothing}}',
    );
  });

  it('run their steps in order: a variable read by a formula, then pages set, added and opened', async () => {
    const { api, seen, state } = host(workspace(row('a', 'Write report', { hours: 3 })));
    const outcome = await runButton(
      {
        label: 'Finish',
        steps: [
          { kind: 'variable', name: 'Double', formula: 'prop("Hours") * 2' },
          {
            kind: 'set',
            values: { status: { value: 'done' }, hours: { value: null, formula: 'prop("Double") + 1' } },
          },
          {
            kind: 'add',
            database: 'log',
            values: { [TITLE_PROP]: { value: '{{title}} took {{Double}}' }, what: { value: '{{Status}}' } },
          },
          { kind: 'open', page: ADDED_PAGE },
          { kind: 'notify', message: '{{title}} is {{Status}}' },
        ],
      },
      'a',
      api,
    );
    expect(outcome).toEqual({ done: true });
    expect(state().pages.a!.properties).toEqual({ status: 'done', hours: 7 });
    // the set and the add run together, as one change
    expect(seen).toEqual(['run 2', 'open new1', 'notify a Write report is Done']);
    expect(state().pages.new1).toMatchObject({ parentId: 'log', title: 'Write report took 6' });
    // a placeholder reads the page as the steps before it left it, like a formula does
    expect(state().pages.new1!.properties).toEqual({ what: 'Done' });
  });

  it('stop at a confirm step turned down, having run the steps before it', async () => {
    const { api, seen, state } = host(workspace(row('a', 'Report')), { confirm: false });
    const outcome = await runButton(
      {
        label: 'Close',
        steps: [
          { kind: 'set', values: { note: { value: 'asked' } } },
          { kind: 'confirm', message: 'Close {{title}}?' },
          { kind: 'set', values: { status: { value: 'done' } } },
        ],
      },
      'a',
      api,
    );
    expect(outcome).toEqual({ done: false, why: 'cancelled' });
    expect(seen).toEqual(['run 1', 'confirm Close Report?']);
    expect(state().pages.a!.properties).toEqual({ note: 'asked' });
  });

  it('put blocks next to the button on a page and open this page', async () => {
    const { api, seen } = host(workspace());
    await runButton(
      {
        label: 'Log',
        steps: [
          { kind: 'insert', markdown: '- [ ] Call {{title}} on {{today}}' },
          { kind: 'insert', markdown: '## Above', above: true },
          { kind: 'open', page: BUTTON_PAGE },
          { kind: 'url', url: 'https://example.com/?q={{title}}' },
        ],
      },
      'notes',
      api,
    );
    expect(seen).toEqual([
      'insert below - [ ] Call Notes on [[2026-12-19]]',
      'insert above ## Above',
      'open notes',
      'url https://example.com/?q=Notes',
    ]);
  });

  it('send a webhook with the page and its properties, and stop when it was not sent', async () => {
    const { api, seen } = host(workspace(row('a', 'Report', { status: 'todo', hours: 2 })), {
      webhook: new Error('The server answered 500.'),
    });
    const outcome = await runButton(
      {
        label: 'Send',
        steps: [
          { kind: 'webhook', url: 'https://hooks.example.com/x' },
          { kind: 'notify', message: 'sent' },
        ],
      },
      'a',
      api,
    );
    expect(outcome).toEqual({
      done: false,
      why: 'failed',
      step: 'webhook',
      error: 'The server answered 500.',
    });
    expect(seen).toHaveLength(1);
    const body = JSON.parse(seen[0]!.replace('webhook https://hooks.example.com/x ', '')) as Record<
      string,
      unknown
    >;
    expect(body.page).toEqual({ id: 'a', title: 'Report' });
    expect(body.properties).toEqual({ Status: 'To do', Hours: '2', Note: '', Due: '' });
  });

  it('send nothing to a website that was turned down, and stop there', async () => {
    const { api, seen } = host(workspace(row('a', 'Report', {})), { maySend: false });
    const outcome = await runButton(
      {
        label: 'Send',
        steps: [
          { kind: 'webhook', url: 'https://Hooks.example.com/x' },
          { kind: 'notify', message: 'sent' },
        ],
      },
      'a',
      api,
    );
    expect(outcome).toEqual({ done: false, why: 'cancelled' });
    expect(seen).toEqual(['may send hooks.example.com']);
  });

  it('send a webhook only to the website written in the step, placeholders filling in its path', async () => {
    expect(
      normalizeButton({
        steps: [
          { kind: 'webhook', url: 'https://{{Note}}/x' },
          { kind: 'webhook', url: 'https://hooks.example.com{{Note}}' },
          { kind: 'webhook', url: 'https://hooks.example.com/{{title}}' },
        ],
      })!.steps,
    ).toEqual([{ kind: 'webhook', url: 'https://hooks.example.com/{{title}}' }]);
    const { api, seen } = host(workspace(row('a', 'Report', { note: '/../x' })));
    const outcome = await runButton(
      { label: '', steps: [{ kind: 'webhook', url: 'https://hooks.example.com/{{Note}}', body: 'hi' }] },
      'a',
      api,
    );
    expect(outcome).toEqual({ done: true });
    expect(seen).toEqual(['webhook https://hooks.example.com//../x hi']);
    // a step that got past being read, such as one made in code, is still refused when it is filled in
    const sneaky = host(workspace(row('b', 'evil.example', {})));
    expect(
      await runButton(
        { label: '', steps: [{ kind: 'webhook', url: 'https://{{title}}/x' }] },
        'b',
        sneaky.api,
      ),
    ).toEqual({ done: false, why: 'failed', step: 'webhook' });
    expect(sneaky.seen).toEqual([]);
  });

  it('refuse an address a placeholder turned into something that is not the web', async () => {
    const { api, seen } = host(workspace(row('a', 'javascript:alert(1)')));
    const outcome = await runButton({ label: '', steps: [{ kind: 'url', url: '{{title}}' }] }, 'a', api);
    expect(outcome).toEqual({ done: false, why: 'failed', step: 'url' });
    expect(seen).toEqual([]);
  });

  it('set nothing on a page that is no row, and say when the page is gone', async () => {
    const { api, seen } = host(workspace());
    expect(
      await runButton(
        { label: '', steps: [{ kind: 'set', values: { status: { value: 'done' } } }] },
        'notes',
        api,
      ),
    ).toEqual({ done: true });
    expect(seen).toEqual([]);
    expect(
      await runButton(
        { label: '', steps: [{ kind: 'set', values: { status: { value: 'done' } } }] },
        'gone',
        api,
      ),
    ).toEqual({ done: false, why: 'gone' });
  });

  it('stay a plain ```button block in the page file', () => {
    const source = buttonBlockSource({ label: 'Go', steps: [{ kind: 'notify', message: 'Hi' }] });
    const markdown = `Before\n\n\`\`\`button\n${source}\n\`\`\`\n`;
    const doc = markdownToDoc(markdown);
    const block = doc.content!.find((node) => node.type === 'codeBlock')!;
    expect(block.attrs?.language).toBe('button');
    expect(docToMarkdown(doc)).toBe(markdown);
  });

  it('keep a button property in the database file, and never write it into a row', async () => {
    const { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } =
      await import('./vault/pageFile');
    const page = newPageMeta({
      id: 'tasks',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      database: tasks,
    });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(page, 'Tasks', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('type: button');
    expect(readPageText(text).database!.properties.find((prop) => prop.id === 'go')).toEqual(
      tasks.properties[4],
    );
    const written = managedFrontmatter(row('a', 'Report', { go: 'x' }), 'Report', tasks);
    expect(written.has('Finish')).toBe(false);
  });
});
