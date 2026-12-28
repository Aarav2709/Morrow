import { describe, expect, it } from 'vitest';
import { emptyWorkspace, newPageMeta } from '../model';
import { pictureOf } from './pictures';
import { Vault } from './vault';

const state = {
  ...emptyWorkspace(),
  pages: { note: newPageMeta({ id: 'note', parentId: null, title: 'Dune' }) },
};
const vault = new Vault(state, {
  pathOf: () => 'Dune.md',
  files: [
    { path: 'covers/dune.jpg', size: 1, mtime: 1 },
    { path: 'notes.pdf', size: 1, mtime: 1 },
  ],
});

describe('the picture a value stands for', () => {
  it('is a file of the vault, however it is written', () => {
    const file = { path: 'covers/dune.jpg' };
    expect(pictureOf('covers/dune.jpg', vault)).toEqual(file);
    expect(pictureOf('dune.jpg', vault)).toEqual(file);
    expect(pictureOf(vault.read('[[dune.jpg]]'), vault)).toEqual(file);
    expect(pictureOf(vault.read('![[covers/dune.jpg|300]]'), vault)).toEqual(file);
    expect(pictureOf({ image: 'dune.jpg' }, vault)).toEqual(file);
    expect(pictureOf({ file: 'covers/dune.jpg', path: 'covers/dune.jpg' }, vault)).toEqual(file);
    expect(pictureOf(['', null, 'dune.jpg'], vault)).toEqual(file);
  });

  it('is an address or a colour', () => {
    expect(pictureOf(vault.read('https://example.com/a.png'), vault)).toEqual({
      url: 'https://example.com/a.png',
    });
    expect(pictureOf('![Poster](https://example.com/a.png)', vault)).toEqual({
      url: 'https://example.com/a.png',
    });
    expect(pictureOf('#ff8800', vault)).toEqual({ colour: '#ff8800' });
    expect(pictureOf('rgb(10, 20, 30)', vault)).toEqual({ colour: 'rgb(10, 20, 30)' });
  });

  it('is nothing for anything else', () => {
    // plain http, a note, a document, words, and css that would fetch something
    for (const value of [
      'http://example.com/a.png',
      '[[Dune]]',
      'notes.pdf',
      'words',
      'url(https://x.y/z.png)',
    ])
      expect(pictureOf(vault.read(value), vault)).toBe(null);
    expect(pictureOf(null, vault)).toBe(null);
    expect(pictureOf(5, vault)).toBe(null);
  });
});
