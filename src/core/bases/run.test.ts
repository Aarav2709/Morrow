import { describe, expect, it } from 'vitest';
import { newPageMeta } from '../model';
import type { DocNode, PageMeta, WorkspaceState } from '../model';
import { parseExpression } from './expression';
import { Base } from './run';
import { display } from './values';
import { Vault } from './vault';

const NOW = Date.parse('2026-11-10T12:00:00');

function vault(): { state: WorkspaceState; paths: Record<string, string> } {
  const pages: Record<string, PageMeta> = {};
  const docs: Record<string, DocNode> = {};
  const paths: Record<string, string> = {};
  const add = (
    id: string,
    title: string,
    path: string,
    extra: Record<string, unknown>,
    tags: string[] = [],
  ) => {
    pages[id] = newPageMeta({
      id,
      parentId: null,
      title,
      extra,
      tags,
      updatedAt: NOW - 86_400_000,
      createdAt: NOW,
    });
    docs[id] = { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
    paths[id] = path;
  };
  add('dune', 'Dune', 'Reading/Dune.md', { author: 'Herbert', rating: 5, status: 'done', pages: 412 }, [
    'book',
  ]);
  add('emma', 'Emma', 'Reading/Emma.md', { author: 'Austen', rating: 4, status: 'reading', pages: 474 }, [
    'book',
  ]);
  add('ulysses', 'Ulysses', 'Reading/Later/Ulysses.md', { author: 'Joyce', rating: 3, status: 'later' }, [
    'book',
  ]);
  add('groceries', 'Groceries', 'Lists/Groceries.md', {});
  return { state: { pages, docs }, paths };
}

const run = (source: string) => {
  const { state, paths } = vault();
  const base = new Base(source, new Vault(state, { pathOf: (id) => paths[id] ?? null }), { now: NOW });
  return base.definition.views.map((_, index) => base.view(index));
};

describe('bases', () => {
  it('filters by tag and folder, with columns, sorting and a limit', () => {
    const [view] = run(`
filters:
  and:
    - file.hasTag("book")
    - file.inFolder("Reading")
views:
  - type: table
    name: Books
    order: [file.name, author, rating]
    sort:
      - property: rating
        direction: DESC
    limit: 2
`);
    expect(view!.error).toBeNull();
    expect(view!.definition.name).toBe('Books');
    expect(view!.columns.map((column) => column.label)).toEqual(['Name', 'Author', 'Rating']);
    expect(view!.rows.map((row) => row.value('file.name'))).toEqual(['Dune', 'Emma']);
  });

  it('works out formulas and compares values', () => {
    const [view] = run(`
formulas:
  long: 'if(pages > 450, "long", "short")'
  stars: 'rating * 2'
views:
  - type: table
    filters: 'status != "later" && !file.inFolder("Lists")'
    order: [file.name, formula.long, formula.stars]
    sort:
      - property: file.name
`);
    expect(
      view!.rows.map((row) => [
        row.value('file.name'),
        row.value('formula.long'),
        row.value('formula.stars'),
      ]),
    ).toEqual([
      ['Dune', 'short', 10],
      ['Emma', 'long', 8],
    ]);
  });

  it('reads or and not groups, methods and dates', () => {
    const [view] = run(`
filters:
  or:
    - author.startsWith("aus")
    - file.name.contains("uly")
views:
  - type: cards
    filters:
      not:
        - file.mtime < now() - "2 days"
`);
    expect(view!.definition.type).toBe('cards');
    expect(view!.rows.map((row) => row.pageId).sort()).toEqual(['emma', 'ulysses']);
  });

  it('shows a mistake instead of failing the page', () => {
    const [view] = run(`views:\n  - type: table\n    filters: 'rating >'`);
    expect(view!.error?.message).toMatch(/ends too soon/);
    expect(() => run('views: [')).toThrow(/YAML/);
  });

  it('puts rows without a value last, whichever way they are sorted', () => {
    const names = (direction: string) =>
      run(
        `views:\n  - type: list\n    sort:\n      - property: note.pages\n        direction: ${direction}\n`,
      )[0]!.rows.map((row) => row.path);
    expect(names('ASC')).toEqual([
      'Reading/Dune.md',
      'Reading/Emma.md',
      'Lists/Groceries.md',
      'Reading/Later/Ulysses.md',
    ]);
    expect(names('DESC')).toEqual([
      'Reading/Emma.md',
      'Reading/Dune.md',
      'Lists/Groceries.md',
      'Reading/Later/Ulysses.md',
    ]);
  });

  it('groups by a property, and only into the groups a view names when it does', () => {
    const [all, some, none] = run(`
views:
  - type: table
    groupBy: { property: status, direction: DESC }
  - type: kanban
    groupBy: { property: note.status, direction: ASC }
    groupOrder: [reading, planned, null]
  - type: kanban
    groupBy: { property: status }
    groupOrder: []
`);
    const groups = (view: typeof all) =>
      view!.groups!.map(({ value, rows }) => [value, rows.map((row) => row.pageId)]);
    expect(groups(all)).toEqual([
      ['reading', ['emma']],
      ['later', ['ulysses']],
      ['done', ['dune']],
      [null, ['groceries']],
    ]);
    expect(groups(some)).toEqual([
      ['reading', ['emma']],
      ['planned', []],
      [null, ['groceries']],
    ]);
    expect(groups(none)).toEqual([]);
  });

  it('counts the rows a limit leaves out', () => {
    const [view] = run('views:\n  - type: table\n    limit: 1\n');
    expect([view!.rows.length, view!.found]).toEqual([1, 4]);
  });

  it('takes a filter with nothing in it as none', () => {
    const [view] = run('filters: { and: [] }\nviews:\n  - type: table\n    filters: { or: [], not: [""] }\n');
    expect(view!.found).toBe(4);
    expect(run('filters: { nor: [] }')[0]!.error?.problem).toBe('filter');
  });

  it('shows the files of the vault that are not pages too', () => {
    const { state, paths } = vault();
    const files = [
      { path: 'Pictures/dune.png', size: 2048, mtime: 5, birthtime: 4 },
      { path: '.trash/old.png', size: 1, mtime: 1 },
    ];
    const base = new Base(
      `filters: 'file.ext == "png"'\nviews:\n  - type: cards\n    order: [file.name, file.size, file.ctime]\n`,
      new Vault(state, { pathOf: (id) => paths[id] ?? null, files }),
    );
    const { rows, columns } = base.view(0);
    expect(rows.map((row) => [row.pageId, row.path])).toEqual([[null, 'Pictures/dune.png']]);
    expect(columns.map(({ id }) => rows[0]!.value(id))).toEqual(['dune.png', 2048, { date: 4 }]);
  });

  it('leaves out folders, databases, locked pages and those in the trash', () => {
    const { state, paths } = vault();
    state.pages.dune!.trashedAt = 1;
    state.pages.emma!.encrypted = true;
    state.pages.ulysses!.kind = 'folder';
    const base = new Base('', new Vault(state, { pathOf: (id) => paths[id] ?? null }));
    expect(base.view(0).rows.map((row) => row.pageId)).toEqual(['groceries']);
  });

  it('works out what stands under a column', () => {
    const base = new Base(
      'summaries:\n  rounded: values.mean().round()\n  Sum: "0"\n  odd: values.dance()\n',
      new Vault(vault().state, { pathOf: () => null }),
    );
    const date = (text: string) => ({ date: Date.parse(`${text}T00:00:00`) });
    const total = (name: string, values: Parameters<Base['total']>[1]) => base.total(name, values);
    expect(total('Average', [1, 2, null, 6])).toBe(3);
    expect(total('Median', [5, 1, 3, 10])).toBe(4);
    expect(total('Stddev', [2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
    expect(total('Range', [3, 10])).toBe(7);
    expect(display(total('Range', [date('2026-01-01'), date('2026-01-05')]))).toBe('4 days');
    expect(total('Latest', [date('2026-01-01'), date('2026-01-05'), null])).toEqual(date('2026-01-05'));
    expect(
      ['Checked', 'Unchecked', 'Empty', 'Filled', 'Unique'].map((name) =>
        total(name, [true, true, false, null]),
      ),
    ).toEqual([2, 1, 1, 3, 2]);
    expect(total('Average', [null])).toBeNull();
    // the base's own ones, which come before those of the same name everyone has
    expect(total('rounded', [1, 2, 2])).toBe(2);
    expect(total('Sum', [1, 2])).toBe(0);
    expect(total('odd', [1])).toMatchObject({ problem: { problem: 'method' } });
    expect(total('Gone', [1])).toBeNull();
  });

  it('parses operator precedence the usual way', () => {
    const tree = parseExpression('1 + 2 * 3 == 7 && true');
    expect(tree.type).toBe('binary');
    expect(display({ date: Date.parse('2026-01-05T00:00:00') })).toBe('2026-01-05');
  });
});
