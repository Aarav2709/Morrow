import { conflictOriginal } from './vault/paths';
import { describe, expect, it } from 'vitest';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { fileIdsInDoc } from './doc';
import { MAX_SNAPSHOTS_PER_PAGE, snapshotDue, snapshotsToPrune, SNAPSHOT_INTERVAL_MS } from './history';
import { inlineText } from './doc';
import { archiveImportSteps, pageLinks, parseCsv, planArchiveImport, readImportedFile } from './importer';
import { markdownToDoc } from './markdown/parse';
import { docToMarkdown } from './markdown/serialize';
import { emptyWorkspace, newPageMeta, SCHEMA_VERSION } from './model';
import type { DocNode, PageMeta, WorkspaceState } from './model';
import {
  base64ToBytes,
  bytesToBase64,
  createBackup,
  parseBackup,
  planRestore,
  referencedFileIds,
  withRestoredFiles,
  workspaceMarkdownFiles,
} from './portability';
import { searchWorkspace } from './search';
import { collectTasks } from './tasks';
import { activePages, childrenOf, flattenTree, livePages } from './tree';

const encode = (text: string) => new TextEncoder().encode(text);

function run(state: WorkspaceState, ...commands: Command[]): WorkspaceState {
  return commands.reduce((current, command) => {
    const result = applyCommand(current, command);
    if (!result.ok) throw new Error(result.error);
    return result.value.state;
  }, state);
}

describe('callouts and toggles in markdown', () => {
  it('reads github alerts as callouts and writes them back', () => {
    const doc = markdownToDoc('> [!WARNING]\n> Turn the water off first.\n\n> [!TIP] Keep spares.');
    expect(doc.content!.map((node) => node.attrs?.tone)).toEqual(['warning', 'tip']);
    expect(doc.content![0]!.content![0]!.content![0]!.text).toBe('Turn the water off first.');
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });

  it('keeps ordinary quotes as quotes', () => {
    expect(markdownToDoc('> Just a quote').content![0]!.type).toBe('blockquote');
  });

  it('round trips toggles through html details', () => {
    const doc = markdownToDoc(
      '<details>\n<summary>Packing &amp; tickets</summary>\n\n- passport\n- charger\n\n</details>',
    );
    const toggle = doc.content![0]!;
    expect(toggle.type).toBe('details');
    expect(toggle.content![0]!.content![0]!.text).toBe('Packing & tickets');
    expect(toggle.content![1]!.content![0]!.type).toBe('bulletList');
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });

  it('reads notion asides as callouts', () => {
    const doc = markdownToDoc('<aside>\n💡 Water early in the morning.\n\n</aside>\n\nAfter');
    expect(doc.content!.map((node) => node.type)).toEqual(['callout', 'paragraph']);
    // the emoji notion starts it with becomes the callout's icon
    expect(doc.content![0]!.attrs?.icon).toBe('💡');
    expect(doc.content![0]!.content![0]!.content![0]!.text).toBe('Water early in the morning.');
  });
});

describe('images and attachments in markdown', () => {
  const resolveFile = (href: string) =>
    href === 'photo.png'
      ? { fileId: 'img1', name: 'photo.png', image: true }
      : href === 'plan.pdf'
        ? { fileId: 'pdf1', name: 'plan.pdf', image: false }
        : null;

  it('turns known files into blocks and leaves unknown ones as links', () => {
    const doc = markdownToDoc('![Front garden](photo.png)\n\n[plan.pdf](plan.pdf)\n\n![](elsewhere.png)', {
      resolveFile,
    });
    // an image whose file is unknown stays an image of its path, so saving never drops it
    expect(doc.content!.map((node) => node.type)).toEqual(['image', 'fileAttachment', 'image']);
    expect(doc.content![2]!.attrs).toEqual({ fileId: null, src: 'elsewhere.png', alt: '' });
    expect(doc.content![0]!.attrs).toEqual({ fileId: 'img1', alt: 'Front garden' });
    expect(fileIdsInDoc(doc)).toEqual(['img1', 'pdf1']);
  });

  it('keeps a file link inside a sentence as an ordinary link', () => {
    const doc = markdownToDoc('Read [the plan](plan.pdf) first.', { resolveFile });
    expect(doc.content![0]!.type).toBe('paragraph');
    expect(doc.content![0]!.content!.map((node) => node.text).join('')).toBe('Read the plan first.');
    expect(doc.content![0]!.content![1]!.marks).toEqual([{ type: 'link', attrs: { href: 'plan.pdf' } }]);
  });

  it('writes images and files with relative paths', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { type: 'image', attrs: { fileId: 'a', alt: 'Roses' } },
        { type: 'fileAttachment', attrs: { fileId: 'b', name: 'plan.pdf' } },
      ],
    };
    const paths: Record<string, string> = { a: 'attachments/roses.png', b: 'attachments/plan.pdf' };
    expect(docToMarkdown(doc, { filePath: (id) => paths[id] ?? null })).toBe(
      '![Roses](attachments/roses.png)\n\n[plan.pdf](attachments/plan.pdf)\n',
    );
  });
});

describe('notion and folder imports', () => {
  it('leaves out the custom emoji notion puts in a callout', () => {
    for (const source of [
      '<aside>\n<img src="notion://custom_emoji/abc/def" alt="x" width="40px" /> Read this\n</aside>\n',
      '<aside>\n\n<img src="/icons/light-bulb_yellow.svg" alt="/icons/light-bulb_yellow.svg" width="40px" />\n\nRead this\n\n</aside>\n',
    ]) {
      const callout = markdownToDoc(source).content![0]!;
      expect(callout.type).toBe('callout');
      expect(JSON.stringify(callout)).not.toContain('img');
      expect(JSON.stringify(callout)).toContain('Read this');
    }
  });

  it('reads notion’s own blocks: toggles, toggle headings, callouts, to-dos and its table of contents', () => {
    const notion = [
      '<table_of_contents color="gray"/>',
      '- [ ] Buy milk {color="red"}',
      '- [x] Call mum',
      '<details color="blue">',
      '<summary>Packing list</summary>',
      '\t- [ ] Socks',
      '\t- Passport',
      '</details>',
      '## Week one {toggle="true" color="gray"}',
      '\tMonday plans',
      '\t',
      '\t- [ ] Train',
      'After the toggle',
      '<callout icon="💡" color="yellow_bg">',
      '\tWater early',
      '</callout>',
      '<empty-block/>',
      'End',
    ].join('\n');
    const { doc } = readImportedFile(notion, 'Trip', {});
    const types = doc.content!.map((node) => node.type);
    expect(types).toEqual([
      'tableOfContents',
      'taskList',
      'details',
      'details',
      'paragraph',
      'callout',
      'paragraph',
      'paragraph',
    ]);
    expect(doc.content![1]!.content!.map((item) => item.attrs?.checked)).toEqual([false, true]);
    expect(inlineText(doc.content![1]!.content![0]!.content![0]!)).toBe('Buy milk');
    const toggle = doc.content![2]!;
    expect(inlineText(toggle.content![0]!)).toBe('Packing list');
    expect(toggle.content![1]!.content!.map((node) => node.type)).toEqual(['taskList', 'bulletList']);
    const week = doc.content![3]!;
    expect(week.content![0]!.attrs).toEqual({ level: 2 });
    expect(week.content![1]!.content!.map((node) => node.type)).toEqual(['paragraph', 'taskList']);
    expect(doc.content![5]!.attrs?.icon).toBe('💡');
    expect(inlineText(doc.content![5]!)).toBe('Water early');
  });

  it('turns notion’s table of contents back into one', () => {
    const imported = readImportedFile(
      '- [Intro](#intro)\n    - [Detail](#detail)\n- [End](about:blank#end)\n\n# Intro\n\n- [a normal link](https://example.com)\n',
      'Page',
      {},
    );
    expect(imported.doc.content!.map((node) => node.type)).toEqual([
      'tableOfContents',
      'heading',
      'bulletList',
    ]);
  });

  const id = (n: string) => n.repeat(32).slice(0, 32);
  const entries = [
    {
      path: `Export-x/Projects ${id('a')}.md`,
      data: encode(
        `# Projects\n\nSee [Garden](Projects%20${id('a')}/Garden%20${id('b')}.md) and the [[Reading]] list.\n\n![](Projects%20${id('a')}/photo.png)`,
      ),
    },
    {
      path: `Export-x/Projects ${id('a')}/Garden ${id('b')}.md`,
      data: encode('# Garden\n\n- [ ] Order boards'),
    },
    { path: `Export-x/Projects ${id('a')}/photo.png`, data: new Uint8Array([137, 80, 78, 71]) },
    { path: `Export-x/Projects ${id('a')}/unused.png`, data: new Uint8Array([1]) },
    { path: `Export-x/Reading ${id('c')}.csv`, data: encode('Name,Status\nMiddlemarch,Reading\n') },
    {
      path: `Export-x/Reading ${id('c')}_all.csv`,
      data: encode('Name,Status\nMiddlemarch,Reading\n"Piranesi, a novel",Next\n'),
    },
    {
      path: `Export-x/Reading ${id('c')}/Middlemarch ${id('d')}.md`,
      data: encode('# Middlemarch\n\nStatus: Reading'),
    },
    { path: 'Export-x/Notes/Ideas.md', data: encode('Loose idea') },
    { path: 'Export-x/.obsidian/config.json', data: encode('{}') },
  ];

  let n = 0;
  const plan = planArchiveImport(emptyWorkspace(), entries, null, () => `p${n++}`, 5);
  const byTitle = (title: string) => plan.pages.find((page) => page.title === title)!;

  it('builds the page tree from files and folders without notion ids', () => {
    expect(plan.pages.map((page) => page.title).sort()).toEqual(
      ['Garden', 'Ideas', 'Middlemarch', 'Notes', 'Piranesi, a novel', 'Projects', 'Reading'].sort(),
    );
    expect(byTitle('Garden').parentId).toBe(byTitle('Projects').id);
    expect(byTitle('Middlemarch').parentId).toBe(byTitle('Reading').id);
    expect(byTitle('Ideas').parentId).toBe(byTitle('Notes').id);
    expect(byTitle('Projects').parentId).toBeNull();
  });

  it('links pages, imports only referenced files and reads every database row', () => {
    const projects = plan.docs[byTitle('Projects').id]!;
    const links = projects.content![0]!.content!.filter((node) => node.type === 'pageLink');
    expect(links.map((link) => link.attrs?.id)).toEqual([byTitle('Garden').id, byTitle('Reading').id]);
    expect(plan.files.map((file) => file.meta.name)).toEqual(['photo.png']);
    expect(plan.files[0]!.meta.type).toBe('image/png');
    expect(projects.content![1]).toEqual({
      type: 'image',
      attrs: { fileId: plan.files[0]!.meta.id, alt: '' },
    });
    // the csv becomes a database, rows with a page keep it and the rest get new pages
    const reading = byTitle('Reading');
    expect(reading.kind).toBe('database');
    const status = reading.database!.properties[0]!;
    expect(status).toMatchObject({ name: 'Status', type: 'select' });
    const optionId = (name: string) => status.options.find((option) => option.name === name)!.id;
    expect(byTitle('Middlemarch').properties).toEqual({ [status.id]: optionId('Reading') });
    expect(byTitle('Piranesi, a novel')).toMatchObject({
      parentId: reading.id,
      properties: { [status.id]: optionId('Next') },
    });
    // the property lines notion writes into each row page are dropped, the values live in the database
    expect(plan.docs[byTitle('Middlemarch').id]).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });

  it('needs only the size of a file that is not a page, and gives back where it is', () => {
    const archive = [
      { path: 'Trip/Plan.md', data: encode('![Map](map.png)\n\n[Ticket](ticket.pdf)') },
      { path: 'Trip/map.png', size: 5_000_000_000, index: 1 },
      { path: 'Trip/ticket.pdf', size: 12, index: 2 },
      { path: 'Trip/unused.mov', size: 900, index: 3 },
    ];
    let m = 0;
    const steps = archiveImportSteps(emptyWorkspace(), archive, null, () => `p${m++}`, 5);
    // a step for each page, with how much text has been read
    expect(steps.next()).toEqual({ done: false, value: archive[0]!.data!.length });
    const end = steps.next();
    expect(end.done).toBe(true);
    const files = (end.value as ReturnType<typeof planArchiveImport<(typeof archive)[number]>>).files;
    expect(files.map(({ meta, entry }) => [meta.name, meta.size, entry.index])).toEqual([
      ['map.png', 5_000_000_000, 1],
      ['ticket.pdf', 12, 2],
    ]);
  });

  it('gives rows of the same name their own pages in turn', () => {
    const table = [
      { path: `List ${id('a')}.csv`, data: encode('Name,Count\nSame,1\nSame,2\nSame,3\n') },
      { path: `List/Same ${id('b')}.md`, data: encode('# Same\n\nCount: 1\n\nfirst') },
      { path: `List/Same ${id('c')}.md`, data: encode('# Same\n\nCount: 2\n\nsecond') },
    ];
    let m = 0;
    const made = planArchiveImport(emptyWorkspace(), table, null, () => `p${m++}`, 5);
    const list = made.pages.find((page) => page.kind === 'database')!;
    const rows = made.pages.filter((page) => page.parentId === list.id);
    const count = list.database!.properties[0]!.id;
    expect(rows.map((row) => [row.properties[count], inlineText(made.docs[row.id]!.content![0]!)])).toEqual([
      [1, 'first'],
      [2, 'second'],
      [3, ''],
    ]);
  });

  it('produces pages the insert command accepts', () => {
    const state = run(emptyWorkspace(), { type: 'pages.insert', pages: plan.pages, docs: plan.docs });
    expect(livePages(state.pages)).toHaveLength(7);
  });

  it('parses quoted csv fields', () => {
    expect(parseCsv('a,"b ""c""",d\r\n1,2,3')).toEqual([
      ['a', 'b "c"', 'd'],
      ['1', '2', '3'],
    ]);
  });
});

describe("notion exports that leave the id off a page's folder", () => {
  const id = (n: number) => String(n).repeat(32).slice(0, 32);
  const importing = (files: Record<string, string>) => {
    let n = 0;
    const entries = Object.entries(files).map(([path, text]) => ({ path, data: encode(text) }));
    const plan = planArchiveImport(emptyWorkspace(), entries, null, () => `p${n++}`, 5);
    const titleOf = (pageId: string | null) => plan.pages.find((page) => page.id === pageId)?.title ?? null;
    return { plan, tree: plan.pages.map((page) => [page.title, titleOf(page.parentId)]).sort() };
  };

  it('puts the pages in a folder under the page of its name, however deep they go', () => {
    const { plan, tree } = importing({
      [`Trip ${id(1)}.md`]: `# Trip\n\n[Packing](Trip/Packing%20${id(2)}.md)`,
      [`Trip/Packing ${id(2)}.md`]: '# Packing\n\nSocks',
      [`Trip/Packing/Shoes ${id(3)}.md`]: '# Shoes',
      [`Trip/Packing/Shoes/Boots ${id(4)}.md`]: '# Boots',
      'Plain.md': '# Plain',
      'Plain/Inside.md': '# Inside',
      'Loose/Note.md': '# Note',
    });
    expect(tree).toEqual([
      ['Boots', 'Shoes'],
      ['Inside', 'Plain'],
      ['Loose', null],
      ['Note', 'Loose'],
      ['Packing', 'Trip'],
      ['Plain', null],
      ['Shoes', 'Packing'],
      ['Trip', null],
    ]);
    // the text of the page is still there, no empty page stands in for its folder
    const packing = plan.pages.find((page) => page.title === 'Packing')!;
    expect(plan.docs[packing.id]!.content![0]!.content![0]!.text).toBe('Socks');
  });

  it('gives a database in a page its own rows', () => {
    const { plan, tree } = importing({
      [`Work ${id(1)}.md`]: '# Work',
      [`Work/Tasks ${id(2)}.csv`]: 'Name,Hours\nPaint,3\nSand,2',
      [`Work/Tasks/Paint ${id(3)}.md`]: '# Paint\n\nHours: 3\n\nTwo coats',
      [`Work/Tasks/Paint/Colours ${id(4)}.md`]: '# Colours',
    });
    expect(tree).toEqual([
      ['Colours', 'Paint'],
      ['Paint', 'Tasks'],
      ['Sand', 'Tasks'],
      ['Tasks', 'Work'],
      ['Work', null],
    ]);
    const hours = plan.pages.find((page) => page.title === 'Tasks')!.database!.properties[0]!;
    expect(plan.pages.find((page) => page.title === 'Paint')!.properties).toEqual({ [hours.id]: 3 });
  });

  it('keeps relations between databases, by the names of the pages they link to', () => {
    const { plan } = importing({
      [`CRM ${id(1)}.md`]: '# CRM',
      [`CRM/People ${id(2)}_all.csv`]:
        'Name,Company,Notes\n' +
        `Ana,"Acme, Inc. (CRM/Companies/Acme,%20Inc%20${id(4)}.md)",Met (twice)\n` +
        `Bo,"Acme, Inc. (CRM/Companies/Acme,%20Inc%20${id(4)}.md), Beta (labs) (../Companies/Beta%20(labs)%20${id(5)}.md)",\n` +
        'Cy,,',
      [`CRM/People/Ana ${id(3)}.md`]: `# Ana\n\nCompany: Acme, Inc. (../Companies/Acme,%20Inc%20${id(4)}.md)\n\nHi`,
      [`CRM/Companies ${id(6)}.csv`]: 'Name,Size\n"Acme, Inc.",10\nBeta (labs),20',
      [`CRM/Companies/Acme, Inc ${id(4)}.md`]: '# Acme, Inc.',
      [`CRM/Companies/Beta (labs) ${id(5)}.md`]: '# Beta (labs)',
    });
    const page = (title: string) => plan.pages.find((item) => item.title === title)!;
    const [company, notes] = page('People').database!.properties;
    expect(company).toMatchObject({ name: 'Company', type: 'relation', relation: page('Companies').id });
    expect(company!.options).toEqual([]);
    expect(notes!.type).not.toBe('relation');
    expect(page('Ana').properties[company!.id]).toEqual(['Acme, Inc.']);
    expect(page('Bo').properties[company!.id]).toEqual(['Acme, Inc.', 'Beta (labs)']);
    expect(page('Cy').properties[company!.id]).toBeUndefined();
    expect(plan.docs[page('Ana').id]!.content!.map((node) => node.content?.[0]?.text)).toEqual(['Hi']);
  });

  it('joins relations that link the same pages both ways into a two-way one', () => {
    const link = (title: string, n: number) => `${title} (${title}%20${id(n)}.md)`;
    const { plan } = importing({
      [`Books ${id(1)}.csv`]: `Name,Author,Next\nEmma,${link('Jane', 4)},${link('Persuasion', 3)}\nPersuasion,${link('Jane', 4)},`,
      [`Books/Emma ${id(2)}.md`]: '# Emma',
      [`Books/Persuasion ${id(3)}.md`]: '# Persuasion',
      [`Authors ${id(5)}.csv`]: `Name,Wrote,Favourite\nJane,"${link('Emma', 2)}, ${link('Persuasion', 3)}",${link('Emma', 2)}`,
      [`Authors/Jane ${id(4)}.md`]: '# Jane',
    });
    const props = (title: string) => plan.pages.find((page) => page.title === title)!.database!.properties;
    const [author, next] = props('Books');
    const [wrote, favourite] = props('Authors');
    expect(author!.backProp).toBe(wrote!.id);
    expect(wrote!.backProp).toBe(author!.id);
    expect([next!.backProp, favourite!.backProp]).toEqual([undefined, undefined]);
    expect(next!.relation).toBe(plan.pages.find((page) => page.title === 'Books')!.id);
  });

  it('reads a relation to pages outside the export by their names', () => {
    const path = `Networking%20Tracker/Networking%20Tracker/Name%20Name%2035f5a672d5be809aa891dc9bb5660b66.csv`;
    expect(pageLinks(`Name Name (${path})`)).toEqual([{ title: 'Name Name', path }]);
    expect(
      pageLinks(`One (https://www.notion.so/One-0123?pvs=21), Two (Two%20${id(2)}.md)`)?.map(
        ({ title }) => title,
      ),
    ).toEqual(['One', 'Two']);
    // words that only look a little like one stay words
    expect(pageLinks('Bread (rye), milk')).toBeNull();
    expect(pageLinks('See (readme.md)')).toBeNull();
    const { plan } = importing({ 'Log.csv': `Name,Who\nCall,Name Name (${path})` });
    const who = plan.pages.find((page) => page.title === 'Log')!.database!.properties[0]!;
    expect(who.type).toBe('relation');
    expect(who.relation).toBeUndefined();
    expect(plan.pages.find((page) => page.title === 'Call')!.properties[who.id]).toEqual(['Name Name']);
    // a csv merged into a database already there matches the pages by name too
    expect(parseCsv(`Name,Who\nCall,Name Name (${path})`)[1]).toEqual(['Call', 'Name Name']);
  });

  it('tells two pages of one name apart by which links to the subpage', () => {
    const { plan } = importing({
      [`Notes ${id(1)}.md`]: `# Notes\n\n[One](Notes/One%20${id(3)}.md)`,
      [`Notes ${id(2)}.md`]: `# Notes\n\n[Two](Notes/Two%20${id(4)}.md)`,
      [`Notes/One ${id(3)}.md`]: '# One',
      [`Notes/Two ${id(4)}.md`]: '# Two',
    });
    const parent = (title: string) => plan.pages.find((page) => page.title === title)!.parentId;
    const links = (pageId: string | null) => plan.docs[pageId!]!.content![0]!.content![0]!.attrs!.label;
    expect(parent('One')).not.toBe(parent('Two'));
    expect(links(parent('One'))).toBe('One');
    expect(links(parent('Two'))).toBe('Two');
  });
});

describe('archived pages', () => {
  it('leaves archived pages and what is inside them out of the pages in use', () => {
    let state = emptyWorkspace();
    for (const [id, parentId] of [
      ['a', null],
      ['b', 'a'],
      ['c', null],
    ] as const)
      state = run(state, { type: 'page.create', id, parentId, now: 1 });
    state = run(state, { type: 'page.setArchived', id: 'a', now: 2 });
    expect(activePages(state.pages).map((page) => page.id)).toEqual(['c']);
  });
});

describe('checklists left out of Tasks', () => {
  it('leaves out a page and the pages inside it', () => {
    const list = (text: string): DocNode => ({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
            },
          ],
        },
      ],
    });
    let state = emptyWorkspace();
    state = run(state, { type: 'page.create', id: 'recipes', parentId: null, now: 1, doc: list('salt') });
    state = run(state, { type: 'page.create', id: 'cake', parentId: 'recipes', now: 1, doc: list('flour') });
    state = run(state, { type: 'page.create', id: 'work', parentId: null, now: 1, doc: list('ship it') });
    state = run(state, { type: 'page.setHideTasks', id: 'recipes', hide: true });
    expect(collectTasks(state).map((task) => task.text)).toEqual(['ship it']);
  });
});

describe('backups with files', () => {
  it('counts covers and pictures on a canvas as used files', () => {
    let state = run(emptyWorkspace(), {
      type: 'page.create',
      id: 'c',
      parentId: null,
      now: 1,
      doc: {
        type: 'doc',
        content: [
          {
            type: 'canvas',
            attrs: {
              nodes: [
                { id: 'n', type: 'file', file: 'attachments/b.png', x: 0, y: 0, width: 10, height: 10 },
              ],
              edges: [],
            },
          },
        ],
      },
    });
    state = { ...state, pages: { ...state.pages, c: { ...state.pages.c!, cover: 'attachments/a.png' } } };
    expect([...referencedFileIds(state)].sort()).toEqual(['attachments/a.png', 'attachments/b.png']);
  });

  it('counts the files a database row holds in a files property as used', async () => {
    const { defaultDatabase } = await import('./database');
    const database = defaultDatabase(() => 'x');
    database.properties = [{ id: 'f', name: 'Files', type: 'files', options: [] }];
    let state = run(
      emptyWorkspace(),
      { type: 'page.create', id: 'db', parentId: null, now: 1, kind: 'database' },
      { type: 'database.set', id: 'db', database, now: 2 },
      { type: 'page.create', id: 'row', parentId: 'db', now: 3 },
      {
        type: 'page.setProperties',
        id: 'row',
        values: { f: ['attachments/a.pdf', 'attachments/b.png'] },
        now: 4,
      },
    );
    expect([...referencedFileIds(state)].sort()).toEqual(['attachments/a.pdf', 'attachments/b.png']);
    // the same values on a page that is no row of a database are no files of a files property
    state = run(state, { type: 'page.create', id: 'loose', parentId: null, now: 5 });
    state = {
      ...state,
      pages: { ...state.pages, loose: { ...state.pages.loose!, properties: { f: ['c.png'] } } },
    };
    expect(referencedFileIds(state).has('c.png')).toBe(false);
  });

  it('points restored rows and covers at the names their files were saved under', async () => {
    const { defaultDatabase } = await import('./database');
    const database = defaultDatabase(() => 'x');
    database.properties = [
      { id: 'f', name: 'Files', type: 'files', options: [] },
      { id: 't', name: 'Note', type: 'text', options: [] },
    ];
    let state = run(
      emptyWorkspace(),
      { type: 'page.create', id: 'db', parentId: null, now: 1, kind: 'database' },
      { type: 'database.set', id: 'db', database, now: 2 },
      { type: 'page.create', id: 'row', parentId: 'db', now: 3 },
      {
        type: 'page.setProperties',
        id: 'row',
        values: { f: ['Dishes/attachments/a.pdf', 'attachments/b.png'], t: 'Dishes/attachments/a.pdf' },
        now: 4,
      },
    );
    state = {
      ...state,
      pages: { ...state.pages, row: { ...state.pages.row!, cover: 'Dishes/attachments/c.png' } },
    };
    const parsed = parseBackup(JSON.stringify(createBackup(state, new Date(0))));
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = planRestore(emptyWorkspace(), parsed.value, () => 'new');
    // a vault without these files saved two of them in its own attachments folder
    const ids = new Map([
      ['Dishes/attachments/a.pdf', 'attachments/a.pdf'],
      ['Dishes/attachments/c.png', 'attachments/c.png'],
    ]);
    const pages = withRestoredFiles(plan.pages, emptyWorkspace(), ids);
    const row = pages.find((page) => page.id === 'row')!;
    // the order stays, a file already where it was is left, and text that looks like a path is no file
    expect(row.properties).toEqual({
      f: ['attachments/a.pdf', 'attachments/b.png'],
      t: 'Dishes/attachments/a.pdf',
    });
    expect(row.cover).toBe('attachments/c.png');
    expect(withRestoredFiles(plan.pages, emptyWorkspace(), new Map())).toBe(plan.pages);
    // a row restored into a database already in the vault is read by that database's properties
    const lone = withRestoredFiles([state.pages.row!], state, ids);
    expect(lone[0]!.properties.f).toEqual(['attachments/a.pdf', 'attachments/b.png']);
  });

  it('round trips attachments and still reads version 1 backups', () => {
    const state = run(emptyWorkspace(), {
      type: 'page.create',
      id: 'p',
      parentId: null,
      now: 1,
      doc: { type: 'doc', content: [{ type: 'image', attrs: { fileId: 'f1', alt: '' } }] },
    });
    expect([...referencedFileIds(state)]).toEqual(['f1']);
    const bytes = new Uint8Array([0, 255, 128, 7]);
    const backup = createBackup(state, new Date(0), [
      { id: 'f1', name: 'a.png', type: 'image/png', size: 4, createdAt: 1, data: bytesToBase64(bytes) },
    ]);
    const parsed = parseBackup(JSON.stringify(backup));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(base64ToBytes(parsed.value.files[0]!.data)).toEqual(bytes);
    expect(backup.schemaVersion).toBe(SCHEMA_VERSION);

    const v1 = parseBackup(
      JSON.stringify({ format: 'morrow-backup', schemaVersion: 1, pages: backup.pages, docs: backup.docs }),
    );
    expect(v1.ok && v1.value.pages).toHaveLength(1);
    expect(v1.ok && v1.value.files).toEqual([]);
  });

  it('rejects malformed attachments without losing pages', () => {
    const parsed = parseBackup(
      JSON.stringify({
        format: 'morrow-backup',
        schemaVersion: 2,
        pages: [{ id: 'p' }],
        docs: {},
        files: [{ id: 'x', data: '***' }],
      }),
    );
    expect(parsed.ok && parsed.value.files).toEqual([]);
    expect(parsed.ok && parsed.value.problems).toHaveLength(1);
  });

  it('exports attachments into a shared folder with paths relative to each page', () => {
    const state = run(
      emptyWorkspace(),
      {
        type: 'page.create',
        id: 'a',
        parentId: null,
        now: 1,
        title: 'Top',
        doc: { type: 'doc', content: [{ type: 'image', attrs: { fileId: 'f', alt: 'x' } }] },
      },
      {
        type: 'page.create',
        id: 'b',
        parentId: 'a',
        now: 2,
        title: 'Child',
        doc: { type: 'doc', content: [{ type: 'image', attrs: { fileId: 'f', alt: 'x' } }] },
      },
    );
    const { files, attachments } = workspaceMarkdownFiles(state, {
      f: { id: 'f', name: 'photo.png', type: 'image/png', size: 1, createdAt: 0 },
    });
    expect([...attachments.values()]).toEqual(['attachments/photo.png']);
    expect(files.find((file) => file.path === 'Top.md')!.content).toContain('![x](attachments/photo.png)');
    expect(files.find((file) => file.path === 'Top/Child.md')!.content).toContain(
      '![x](../attachments/photo.png)',
    );
  });
});

describe('page history policy', () => {
  it('spaces versions out and keeps the newest ones', () => {
    expect(snapshotDue(undefined, 0)).toBe(true);
    expect(snapshotDue(1000, 1000 + SNAPSHOT_INTERVAL_MS - 1)).toBe(false);
    expect(snapshotDue(1000, 1000 + SNAPSHOT_INTERVAL_MS)).toBe(true);
    const many = Array.from({ length: MAX_SNAPSHOTS_PER_PAGE + 3 }, (_, i) => ({
      id: `s${i}`,
      createdAt: i,
    }));
    expect(snapshotsToPrune(many)).toEqual(['s2', 's1', 's0']);
  });
});

describe('large workspaces', () => {
  it('handles ten thousand pages quickly', () => {
    const pages: PageMeta[] = [];
    const docs: Record<string, DocNode> = {};
    for (let i = 0; i < 10_000; i++) {
      const id = `p${i}`;
      pages.push(
        newPageMeta({
          id,
          parentId: i < 100 ? null : `p${i % 100}`,
          title: `Page number ${i}`,
          order: i,
          createdAt: i,
        }),
      );
      docs[id] = {
        type: 'doc',
        content: Array.from({ length: 8 }, (_, j) => ({
          type: 'paragraph',
          content: [
            { type: 'text', text: `Paragraph ${j} of page ${i} about gardens, books and plans ${i * 7}` },
          ],
        })),
      };
    }
    let state = run(emptyWorkspace(), { type: 'pages.insert', pages, docs });

    const started = performance.now();
    for (let i = 0; i < 100; i++) childrenOf(state.pages, `p${i}`);
    flattenTree(state.pages);
    const treeMs = performance.now() - started;

    searchWorkspace(state, 'warm cache');
    const searchStart = performance.now();
    const results = searchWorkspace(state, 'gardens 69993');
    const searchMs = performance.now() - searchStart;

    const renameStart = performance.now();
    for (let i = 0; i < 20; i++)
      state = run(state, { type: 'page.rename', id: 'p5', title: `Renamed ${i}`, now: i });
    const renameMs = (performance.now() - renameStart) / 20;

    console.info(
      `10k pages: tree ${treeMs.toFixed(1)} ms, search ${searchMs.toFixed(1)} ms, rename ${renameMs.toFixed(2)} ms`,
    );
    expect(results[0]!.page.id).toBe('p9999');
    // generous limits that only catch accidental quadratic work
    expect(treeMs).toBeLessThan(500);
    expect(searchMs).toBeLessThan(500);
    expect(renameMs).toBeLessThan(50);
  });

  it('protects cached lists from accidental mutation', () => {
    const state = run(emptyWorkspace(), { type: 'page.create', id: 'a', parentId: null, now: 1 });
    expect(() => (childrenOf(state.pages, null) as PageMeta[]).push(state.pages.a!)).toThrow();
  });
});

describe('relation and formula properties', () => {
  it('writes relations as wiki links and reads them back', async () => {
    const { readProperty, writeProperty } = await import('./vault/pageFile');
    const prop = { id: 'rel', name: 'Projects', type: 'relation' as const, options: [] };
    const written = writeProperty(prop, ['Garden', 'House']);
    expect(written).toEqual(['[[Garden]]', '[[House]]']);
    expect(readProperty(prop, written, () => 'x').value).toEqual(['Garden', 'House']);
    expect(readProperty(prop, '[[A|alias]], [[B]]', () => 'x').value).toEqual(['A', 'B']);
  });

  it('keeps the page limit of a relation and the properties it shows through a save and a load', async () => {
    const { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } =
      await import('./vault/pageFile');
    const database = {
      properties: [
        {
          id: 'rel',
          name: 'Owner',
          type: 'relation' as const,
          options: [],
          relation: 'people',
          backProp: 'owns',
          limit: 1 as const,
          showProps: ['role', 'team'],
        },
        { id: 'free', name: 'Links', type: 'relation' as const, options: [] },
      ],
      views: [],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(page, 'Tasks', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('limit: 1');
    expect(readPageText(text).database).toEqual(database);
    const odd = text.replace('limit: 1', 'limit: 3').replace('- role', '- "bad id!"');
    expect(readPageText(odd).database!.properties[0]).toEqual({
      ...database.properties[0],
      limit: undefined,
      showProps: ['team'],
    });
  });

  it('writes a files property as links to the files and shows their names', async () => {
    const { readProperty, writeProperty } = await import('./vault/pageFile');
    const { formatValue } = await import('./database');
    const prop = { id: 'f', name: 'Docs', type: 'files' as const, options: [] };
    const written = writeProperty(prop, ['Clients/attachments/brief.pdf', 'logo.png']);
    expect(written).toEqual(['[[Clients/attachments/brief.pdf]]', '[[logo.png]]']);
    expect(readProperty(prop, written, () => 'x').value).toEqual([
      'Clients/attachments/brief.pdf',
      'logo.png',
    ]);
    expect(formatValue(prop, ['Clients/attachments/brief.pdf', 'logo.png'])).toBe('brief.pdf, logo.png');
  });

  it('keeps the files of a files property in the order they were put in', async () => {
    const { readProperty, writeProperty } = await import('./vault/pageFile');
    const { fileIdsInProperties, fileList, stepKey, withFilesAt } = await import('./database');
    const prop = { id: 'f', name: 'Docs', type: 'files' as const, options: [] };
    const files = ['b.png', 'attachments/a.pdf', 'c.mp4'];
    // moved one place earlier, then written and read back in that order
    const moved = stepKey(files, 'attachments/a.pdf', -1);
    expect(moved).toEqual(['attachments/a.pdf', 'b.png', 'c.mp4']);
    expect(readProperty(prop, writeProperty(prop, moved), () => 'x').value).toEqual(moved);
    // at either end a file stays where it is
    expect(stepKey(moved, 'attachments/a.pdf', -1)).toBe(moved);
    expect(stepKey(moved, 'c.mp4', 1)).toBe(moved);
    // a single path written by hand counts as a list of one
    expect(fileList('logo.png')).toEqual(['logo.png']);
    expect(fileList(null)).toEqual([]);
    const database = {
      properties: [prop, { id: 't', name: 'Note', type: 'text' as const, options: [] }],
      views: [],
    };
    const row = newPageMeta({ id: 'row', parentId: null, properties: { f: files, t: 'b.png' } });
    expect(fileIdsInProperties(row.properties, database)).toEqual(files);
    // only files are moved to where they are now, other values stay as they were
    const at = withFilesAt(row, database, (path) => (path === 'b.png' ? 'pics/b.png' : path));
    expect(at.properties).toEqual({ f: ['pics/b.png', 'attachments/a.pdf', 'c.mp4'], t: 'b.png' });
    expect(withFilesAt(row, database, (path) => path)).toBe(row);
  });

  it('computes formulas from other properties and never stores them', async () => {
    const { valueOf } = await import('./database');
    const { writeProperty } = await import('./vault/pageFile');
    const database = {
      properties: [
        { id: 'p', name: 'Price', type: 'number' as const, options: [] },
        { id: 'q', name: 'Count', type: 'number' as const, options: [] },
        {
          id: 'f',
          name: 'Total',
          type: 'formula' as const,
          options: [],
          formula: 'prop("Price") * prop("Count")',
        },
        {
          id: 'g',
          name: 'Label',
          type: 'formula' as const,
          options: [],
          formula: 'concat(prop("Name"), ": ", prop("Total"))',
        },
      ],
      views: [],
    };
    const row = { ...newPageMeta({ id: 'r', parentId: null }), title: 'Tea', properties: { p: 2.5, q: 4 } };
    expect(valueOf(row, 'f', database)).toBe(10);
    expect(valueOf(row, 'g', database)).toBe('Tea: 10');
    expect(writeProperty(database.properties[2]!, 10)).toBeUndefined();
  });

  it('gives a formula that compares true or false, and filters it as ticked or not', async () => {
    const { filterOpsFor, matchesFilter, valueOf } = await import('./database');
    const database = {
      properties: [
        { id: 'q', name: 'Count', type: 'number' as const, options: [] },
        { id: 'f', name: 'Big', type: 'formula' as const, options: [], formula: 'prop("Count") > 2' },
      ],
      views: [],
    };
    const big = { ...newPageMeta({ id: 'a', parentId: null }), title: 'A', properties: { q: 5 } };
    const small = { ...newPageMeta({ id: 'b', parentId: null }), title: 'B', properties: { q: 1 } };
    expect(valueOf(big, 'f', database)).toBe(true);
    expect(valueOf(small, 'f', database)).toBe(false);
    expect(filterOpsFor('formula')).toEqual(expect.arrayContaining(['checked', 'unchecked', 'contains']));
    const ticked = { id: 'x', prop: 'f', op: 'checked' as const, value: null };
    const unticked = { ...ticked, op: 'unchecked' as const };
    expect([matchesFilter(big, ticked, database), matchesFilter(small, ticked, database)]).toEqual([
      true,
      false,
    ]);
    expect([matchesFilter(big, unticked, database), matchesFilter(small, unticked, database)]).toEqual([
      false,
      true,
    ]);
  });
});

describe('conflict copies made by sync apps', () => {
  it('finds the page each copy was made from', () => {
    expect(conflictOriginal("Notes/Plan (Aarav's conflicted copy 2026-10-19).md")).toEqual({
      original: 'Notes/Plan.md',
      app: 'your sync app',
    });
    expect(conflictOriginal('Plan.sync-conflict-20261019-101500-ABCDEFG.md')?.original).toBe('Plan.md');
    expect(conflictOriginal('Plan (conflict from Laptop 2026-10-19).md')?.app).toBe('Morrow sync');
    expect(conflictOriginal('Plan (draft).md')).toBeNull();
    expect(conflictOriginal('Plan.md')).toBeNull();
  });
});

describe('search with match case', () => {
  it('only finds the words as they were typed', () => {
    const doc = (text: string): DocNode => ({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    const pages = [
      newPageMeta({ id: 'a', parentId: null, title: 'Notes', order: 0, createdAt: 0 }),
      newPageMeta({ id: 'b', parentId: null, title: 'Other', order: 1, createdAt: 0 }),
    ];
    const state = run(emptyWorkspace(), {
      type: 'pages.insert',
      pages,
      docs: { a: doc('Apple pie'), b: doc('apple juice') },
    });
    expect(searchWorkspace(state, 'apple')).toHaveLength(2);
    expect(searchWorkspace(state, 'Apple', 50, 1, { matchCase: true }).map((r) => r.page.id)).toEqual(['a']);
  });
});

describe('block ids', () => {
  it('knows which of a page’s blocks other pages link to', async () => {
    const { linkedBlockIds } = await import('./links');
    const pages = [
      newPageMeta({ id: 'a', parentId: null, title: 'A', order: 0, createdAt: 0 }),
      newPageMeta({ id: 'b', parentId: null, title: 'B', order: 1, createdAt: 0 }),
    ];
    const link: DocNode = { type: 'pageLink', attrs: { id: 'a', label: 'A', anchor: '^kept' } };
    const state = run(emptyWorkspace(), {
      type: 'pages.insert',
      pages,
      docs: { b: { type: 'doc', content: [{ type: 'paragraph', content: [link] }] } },
    });
    expect([...linkedBlockIds(state, 'a')]).toEqual(['kept']);
    expect(linkedBlockIds(state, 'b').size).toBe(0);
  });
});
