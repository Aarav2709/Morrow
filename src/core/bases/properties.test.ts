import { describe, expect, it } from 'vitest';
import { emptyWorkspace, newPageMeta } from '../model';
import type { PropDef } from '../model';
import { boardProperty, knownValues, noteProperties, propertyKind } from './properties';
import { Base } from './run';
import { tableToCsv, tableToHtml, tableToMarkdown, viewTable } from './table';
import { Vault } from './vault';

const note = (id: string, extra: Record<string, unknown>, tags: string[] = []) =>
  newPageMeta({ id, parentId: null, title: id, extra, tags });
const status: PropDef = { id: 'p', name: 'Status', type: 'select', options: [] };
const state = {
  ...emptyWorkspace(),
  pages: {
    a: note(
      'a',
      { Rating: 4, author: '[[Jane Austen]]', due: '2026-12-01', genres: ['novel', 'old'], odd: 1 },
      ['x'],
    ),
    b: note('b', { rating: 3, author: 'Nobody', due: null, genres: ['novel'], read: true, odd: 'word' }),
    c: note('c', { rating: 5, odd: 'other', 'a | b': 'one\\ntwo, "three"' }),
    d: newPageMeta({
      id: 'd',
      parentId: null,
      title: 'Work',
      kind: 'database',
      database: { properties: [status], views: [] },
    }),
  },
};
const vault = new Vault(state, { pathOf: (id) => `${id}.md` });
const base = new Base('formulas:\n  double: rating * 2\n  wrong: rating.nothing()\n', vault);

describe('what the menus of a base offer', () => {
  it('has every property of the vault once, by its most common name', () => {
    expect(noteProperties(vault)).toEqual([
      'note.a | b',
      'note.author',
      'note.due',
      'note.genres',
      'note.odd',
      'note.rating',
      'note.read',
      'note.Status',
    ]);
  });

  it('knows what each mostly holds', () => {
    const kinds = [
      'note.rating',
      'note.due',
      'note.read',
      'note.genres',
      'note.odd',
      'note.none',
      'note.tags',
    ];
    expect(kinds.map((id) => propertyKind(base, id))).toEqual([
      'number',
      'date',
      'checkbox',
      'list',
      'text',
      'text',
      'list',
    ]);
    expect(['file.file', 'file.mtime', 'file.size'].map((id) => propertyKind(base, id))).toEqual([
      'file',
      'date',
      'number',
    ]);
    expect(propertyKind(base, 'formula.double')).toBe('number');
    expect(propertyKind(base, 'formula.wrong')).toBe('text');
  });

  it('knows the values there are, one of a list by itself', () => {
    expect(knownValues(base, 'note.genres')).toEqual(['novel', 'old']);
    expect(knownValues(base, 'note.author')).toEqual(['[[Jane Austen]]', 'Nobody']);
  });

  it('finds what a board could have a column for each value of', () => {
    expect(boardProperty(base, vault, ['file.name', 'note.rating', 'note.author'])).toBe('note.author');
    expect(boardProperty(base, vault, ['file.name', 'note.none'])).toBe('note.author');
    const empty = new Vault(emptyWorkspace(), { pathOf: () => null });
    expect(boardProperty(new Base('', empty), empty, [])).toBeNull();
  });
});

describe('a view for another app', () => {
  it('is a table of words', () => {
    const { rows } = base.view(0);
    const columns = [
      { id: 'file.name', label: 'Name' },
      { id: 'note.a | b', label: 'a | b' },
      { id: 'formula.wrong', label: 'Wrong' },
      { id: 'note.genres', label: 'Genres' },
    ];
    const table = viewTable(columns, rows);
    expect(table.slice(0, 2)).toEqual([
      ['Name', 'a | b', 'Wrong', 'Genres'],
      ['a', '', '', 'novel, old'],
    ]);
    expect(
      tableToCsv([
        ['a', 'b, "c"'],
        ['1\n2', ''],
      ]),
    ).toBe('a,"b, ""c"""\r\n"1\n2",\r\n');
    expect(tableToHtml([['a'], ['<b> & "c"']])).toBe(
      '<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>&lt;b&gt; &amp; "c"</td></tr></tbody></table>',
    );
    expect(
      tableToMarkdown([
        ['a | b', 'c'],
        ['1\n2', ''],
      ]),
    ).toBe('| a \\| b | c |\n| --- | --- |\n| 1 2 |  |\n');
  });

  it('tries a formula that is still being written', () => {
    const [row] = base.view(0).rows;
    expect(base.tryFormula('rating + 1', row)).toBe(5);
    expect(() => base.tryFormula('rating +', row)).toThrow('ends too soon');
    expect(() => base.tryFormula('nope(1)', row)).toThrow('nope');
    expect(base.tryFormula('rating + 1')).toBe(5);
  });
});
