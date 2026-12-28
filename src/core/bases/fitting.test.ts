import { describe, expect, it } from 'vitest';
import { fitting } from './fitting';

const about = {
  self: 'Projects/House',
  isList: (property: string) => property === 'note.genres' || property === 'file.tags',
  now: new Date(2026, 11, 28, 9, 5).getTime(),
};
const fit = (filter: unknown) => fitting(filter, about);

describe('what a new page needs to be in a view', () => {
  it('takes on the folder, tags and values that are asked for', () => {
    expect(
      fit({
        and: [
          'file.inFolder("Books")',
          'file.hasTag("book", "paper")',
          'status == "to read"',
          'rating == 3',
          'owned == true',
          'genres.contains("scifi")',
          'genres.contains("classic")',
          'author == link("Frank Herbert")',
          'file.hasProperty("shelf")',
          'started == today()',
        ],
      }),
    ).toEqual({
      folder: 'Books',
      files: false,
      tags: ['book'],
      values: {
        status: 'to read',
        rating: 3,
        owned: true,
        genres: ['scifi', 'classic'],
        author: '[[Frank Herbert]]',
        shelf: '',
        started: '2026-12-28',
      },
    });
  });

  it('asks for nothing where pages are only left out, or for more than can be known', () => {
    for (const filter of [
      null,
      '',
      { not: ['file.hasTag("book")'] },
      '!file.inFolder("Old")',
      '!read',
      'rating > 3',
      'due < now() - "1 week"',
      'file.name.contains("x")',
      'rating >',
    ])
      expect(fit(filter)).toEqual({ folder: null, files: false, tags: [], values: {} });
  });

  it('knows when no page can be there', () => {
    expect(fit({ and: ['file.ext == "png"', 'file.inFolder("Shots")'] })).toMatchObject({ files: true });
    expect(fit({ or: ['file.ext == "jpg"', 'file.ext == "png"'] }).files).toBe(true);
    expect(fit('file.ext == "md"').files).toBe(false);
  });

  it('is happy with the first of what will do', () => {
    expect(fit({ or: ['rating > 3', 'file.hasTag("a")', 'file.hasTag("b")'] }).tags).toEqual(['a']);
    expect(fit('rating > 3 || (file.hasTag("a") && done)')).toMatchObject({
      tags: ['a'],
      values: { done: true },
    });
    expect(fit('tags.containsAny("a", "b")').tags).toEqual(['a']);
    expect(fit('file.tags.containsAll("a", "b")').tags).toEqual(['a', 'b']);
  });

  it('links to the page the base is on', () => {
    for (const self of ['this', 'this.file', 'this.file.asLink()'])
      expect(fit(`project == ${self}`).values).toEqual({ project: '[[Projects/House]]' });
    expect(fit('genres.contains(this)').values).toEqual({ genres: ['[[Projects/House]]'] });
    expect(fitting('project == this', { ...about, self: null }).values).toEqual({});
  });
});
