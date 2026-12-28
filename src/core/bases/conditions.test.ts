import { describe, expect, it } from 'vitest';
import { emptyWorkspace, newPageMeta } from '../model';
import { propertyText, readCondition, readFilters, writeCondition, writtenFilters } from './conditions';
import type { Condition } from './conditions';
import { Base } from './run';
import { Vault } from './vault';

const condition = (
  property: string,
  operator: Condition['operator'],
  values: string[] = [],
  form: Condition['form'] = 'text',
): Condition => ({ property, operator, values, form });

describe('a statement of a filter as the parts to pick', () => {
  it.each<[string, Condition]>([
    ['author == "Frank Herbert"', condition('note.author', 'is', ['Frank Herbert'])],
    ['author != link("Jane Austen")', condition('note.author', 'isNot', ['[[Jane Austen]]'])],
    ['file.name.contains("notes")', condition('file.name', 'contains', ['notes'])],
    ['!file.name.contains("notes")', condition('file.name', 'notContains', ['notes'])],
    [
      'title.startsWith("The \\"old\\" \\\\ way")',
      condition('note.title', 'startsWith', ['The "old" \\ way']),
    ],
    ['rating >= 4', condition('note.rating', 'gte', ['4'], 'number')],
    ['rating < -1.5', condition('note.rating', 'lt', ['-1.5'], 'number')],
    ['due <= date("2026-12-28")', condition('note.due', 'lte', ['2026-12-28'], 'date')],
    ['due < today()', condition('note.due', 'lt', ['today()'], 'date')],
    ['file.mtime > now() - "1 week"', condition('file.mtime', 'gt', ['now() - "1 week"'], 'date')],
    ['file.mtime.date() >= today() - "7d"', condition('file.mtime', 'gte', ['today() - "7d"'], 'date')],
    ['read == true', condition('note.read', 'checked')],
    ['read != true', condition('note.read', 'unchecked')],
    ['rating.isEmpty()', condition('note.rating', 'empty')],
    ['!rating.isEmpty()', condition('note.rating', 'notEmpty')],
    ['genres.containsAny("a", "b")', condition('note.genres', 'containsAny', ['a', 'b'])],
    ['file.hasTag("book", "paper")', condition('file.file', 'hasTag', ['book', 'paper'])],
    ['!file.inFolder("Old stuff")', condition('file.file', 'notInFolder', ['Old stuff'])],
    ['file.hasLink("Dune")', condition('file.file', 'linksTo', ['Dune'])],
    ['file.hasProperty("due")', condition('file.file', 'hasProperty', ['due'])],
    ['note["due date"] == "soon"', condition('note.due date', 'is', ['soon'])],
    ['formula["price per page"] > 2', condition('formula.price per page', 'gt', ['2'], 'number')],
    ['formula.price > 2', condition('formula.price', 'gt', ['2'], 'number')],
  ])('%s', (source, parts) => {
    expect(readCondition(source)).toEqual(parts);
    expect(writeCondition(parts)).toBe(source);
  });

  it('reads other ways to say the same', () => {
    expect(readCondition('!(author == "x")')).toEqual(condition('note.author', 'isNot', ['x']));
    expect(readCondition('read')).toEqual(condition('note.read', 'checked'));
    expect(readCondition('!note.read')).toEqual(condition('note.read', 'unchecked'));
    expect(readCondition('read == false')).toEqual(condition('note.read', 'unchecked'));
    expect(readCondition('due != null')).toEqual(condition('note.due', 'notEmpty'));
    expect(readCondition('author == ""')).toEqual(condition('note.author', 'empty'));
  });

  it('leaves what says more than that alone', () => {
    for (const source of [
      'a == "x" && b == "y"',
      'pages / 2 > 100',
      'author == this',
      'file.hasLink(this.file)',
      'file.name.lower() == "x"',
      '!title.startsWith("x")',
      '!(rating > 3)',
      'tags.contains(file.name)',
      'if(read, 1, 0) == 1',
      'rating >',
      '5 < rating',
    ])
      expect(readCondition(source)).toBeNull();
  });

  it('says nothing until there is something to compare with', () => {
    expect(writeCondition(condition('note.author', 'is', ['']))).toBeNull();
    expect(writeCondition(condition('note.rating', 'gt', ['many'], 'number'))).toBeNull();
    expect(writeCondition(condition('note.due', 'lt', ['soon'], 'date'))).toBeNull();
    expect(writeCondition(condition('file.file', 'hasTag', []))).toBeNull();
  });

  it('writes names, tags and folders the way they are meant', () => {
    expect(propertyText('note.file')).toBe('note["file"]');
    expect(propertyText('note.due-date')).toBe('note["due-date"]');
    expect(propertyText('note.Größe')).toBe('Größe');
    expect(writeCondition(condition('file.file', 'hasTag', ['#book']))).toBe('file.hasTag("book")');
    expect(writeCondition(condition('file.file', 'inFolder', ['/Books/']))).toBe('file.inFolder("Books")');
    expect(writeCondition(condition('file.file', 'linksTo', ['[[Dune]]']))).toBe('file.hasLink("Dune")');
    expect(writeCondition(condition('file.ctime', 'is', ['2026-12-28'], 'date'))).toBe(
      'file.ctime.date() == date("2026-12-28")',
    );
  });
});

describe('the filters around the statements', () => {
  it('are read however they are written', () => {
    expect(readFilters(undefined)).toEqual({ join: 'and', items: [] });
    expect(readFilters('a == 1')).toEqual({ join: 'and', items: ['a == 1'] });
    expect(readFilters(['a', { or: ['b', 'c'] }])).toEqual({
      join: 'and',
      items: ['a', { join: 'or', items: ['b', 'c'] }],
    });
    expect(readFilters({ and: ['a'], not: ['b'] })).toEqual({
      join: 'and',
      items: [
        { join: 'and', items: ['a'] },
        { join: 'not', items: ['b'] },
      ],
    });
    expect(readFilters({ xor: ['a'] })).toBeNull();
    expect(readFilters({ and: [{ xor: ['a'] }] })).toBeNull();
  });

  it('are written without what is empty', () => {
    expect(writtenFilters({ join: 'and', items: [] })).toBeUndefined();
    expect(
      writtenFilters({
        join: 'or',
        items: ['a', ' ', { join: 'and', items: [] }, { join: 'not', items: ['b'] }],
      }),
    ).toEqual({
      or: ['a', { not: ['b'] }],
    });
  });
});

describe('what is written', () => {
  const page = (id: string, extra: Record<string, unknown>, tags: string[] = []) =>
    newPageMeta({
      id,
      parentId: null,
      title: id,
      extra,
      tags,
      updatedAt: new Date(2026, 11, 27, 15, 30).getTime(),
    });
  const state = {
    ...emptyWorkspace(),
    pages: {
      dune: page('dune', { rating: 5, author: '[[Frank Herbert]]', due: '2026-12-01', read: true }, ['book']),
      emma: page('emma', { rating: 4, author: '[[Jane Austen]]', due: '2027-02-01', 'two words': 'x' }, [
        'book/old',
      ]),
      plain: page('plain', {}),
    },
  };
  const vault = new Vault(state, { pathOf: (id) => (id === 'dune' ? 'Books/dune.md' : `${id}.md`) });
  const found = (parts: Condition) => {
    const base = new Base(`filters:\n  and:\n    - ${JSON.stringify(writeCondition(parts))}`, vault, {
      now: new Date(2026, 11, 28, 1).getTime(),
    });
    const view = base.view(0);
    if (view.error) throw view.error;
    return view.rows.map((row) => row.pageId).join(' ');
  };

  it.each<[string, Condition]>([
    ['dune', condition('note.rating', 'gt', ['4'], 'number')],
    ['emma', condition('note.author', 'is', ['[[Jane Austen]]'])],
    ['dune plain', condition('note.author', 'isNot', ['[[Jane Austen]]'])],
    ['dune', condition('note.due', 'lt', ['today()'], 'date')],
    ['emma', condition('note.due', 'is', ['2027-02-01'], 'date')],
    ['dune', condition('note.read', 'checked')],
    ['emma plain', condition('note.read', 'unchecked')],
    ['plain', condition('note.rating', 'empty')],
    ['dune emma', condition('note.rating', 'notEmpty')],
    ['dune emma', condition('file.file', 'hasTag', ['book'])],
    ['dune', condition('file.file', 'inFolder', ['Books'])],
    ['emma plain', condition('file.file', 'notInFolder', ['Books'])],
    ['emma', condition('note.two words', 'contains', ['X'])],
    ['emma', condition('file.file', 'hasProperty', ['two words'])],
    ['dune emma plain', condition('file.mtime', 'is', ['2026-12-27'], 'date')],
    ['', condition('file.mtime', 'gt', ['2026-12-27'], 'date')],
    ['dune emma plain', condition('file.mtime', 'gte', ['today() - "1d"'], 'date')],
  ])('finds %s', (pages, parts) => {
    expect(found(parts)).toBe(pages);
  });
});
