import { describe, expect, it } from 'vitest';
import { cardPicture } from './cards';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { CardsDef, DatabaseDef, DocNode, ViewDef } from './model';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const view = (cards?: CardsDef): ViewDef => ({
  id: 'v1',
  name: 'Gallery',
  type: 'gallery',
  filters: [],
  sorts: [],
  groupBy: null,
  dateProp: null,
  hidden: [],
  ...(cards ? { cards } : {}),
});
const database: DatabaseDef = {
  properties: [
    { id: 'papers', name: 'Papers', type: 'files', options: [] },
    { id: 'shots', name: 'Shots', type: 'files', options: [] },
  ],
  views: [view()],
};
const picture = (fileId: string): DocNode => ({ type: 'image', attrs: { fileId } });
const words = (...content: DocNode[]): DocNode => ({ type: 'doc', content });
const page = newPageMeta({
  id: 'p1',
  parentId: 'db',
  title: 'Garden',
  createdAt: 1,
  properties: { papers: ['attachments/plan.pdf', 'attachments/plan.png'], shots: ['attachments/shot.jpg'] },
});
const covered = { ...page, cover: 'gradient-3' };

describe('the picture on a card', () => {
  it('is the first there is, in the words, the files and then the cover', () => {
    const doc = words(
      { type: 'paragraph' },
      { type: 'columnList', content: [picture('attachments/in.png')] },
    );
    expect(cardPicture(undefined, covered, doc, database)).toBe('attachments/in.png');
    expect(cardPicture(undefined, covered, words(), database)).toBe('attachments/plan.png');
    expect(cardPicture({}, { ...covered, properties: {} }, undefined, database)).toBe('gradient-3');
    expect(cardPicture({}, { ...page, properties: {} }, undefined, database)).toBeNull();
  });

  it('comes from where it was picked, and is missing when that has none', () => {
    const doc = words(picture('attachments/in.png'));
    expect(cardPicture({ image: 'cover' }, covered, doc, database)).toBe('gradient-3');
    expect(cardPicture({ image: 'cover' }, page, doc, database)).toBeNull();
    expect(cardPicture({ image: 'content' }, covered, words(), database)).toBeNull();
    expect(cardPicture({ image: 'property', imageProp: 'shots' }, covered, doc, database)).toBe(
      'attachments/shot.jpg',
    );
    expect(cardPicture({ image: 'none' }, covered, doc, database)).toBeNull();
    // the property was deleted since
    expect(cardPicture({ image: 'property', imageProp: 'gone' }, covered, doc, database)).toBe(
      'attachments/in.png',
    );
  });
});

describe('how the cards of a gallery look', () => {
  it('is kept in the file of the database, and left out while nothing was changed', () => {
    const cards: CardsDef = {
      size: 300,
      image: 'property',
      imageProp: 'shots',
      fit: 'contain',
      ratio: 1.25,
      beside: true,
    };
    const saved: DatabaseDef = { ...database, views: [view(cards), { ...view(), id: 'v2' }] };
    const shelf = newPageMeta({
      id: 'db',
      parentId: null,
      title: 'Shelf',
      kind: 'database',
      database: saved,
    });
    const frontmatter = Object.fromEntries(managedFrontmatter(shelf, 'Shelf', null));
    const written = frontmatter.database as { views: object[] };
    expect('cards' in written.views[1]!).toBe(false);
    const read = readPageText(renderPageText(frontmatter, null, 'Body\n'));
    expect(read.database?.views).toEqual(saved.views);
  });

  it('leaves out what makes no sense and keeps sizes within reach', () => {
    const read = (cards: unknown) =>
      normalizeDatabase({ properties: [], views: [{ ...view(), cards }] })?.views[0]?.cards;
    expect(read({ size: 9000, ratio: 0, fit: 'stretch', image: 'property' })).toEqual({
      size: 480,
      ratio: 0.25,
    });
    expect(read({ size: 'big', image: 'sky' })).toBeUndefined();
    expect(read('wide')).toBeUndefined();
  });
});
