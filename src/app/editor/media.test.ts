// @vitest-environment happy-dom
import { Editor, generateJSON } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { docToMarkdown } from '../../core/markdown/serialize';
import type { DocNode } from '../../core/model';
import { vaultFilesIn } from '../fileDrag';
import { vaultFileAt } from '../platform/desktop';
import { setPreferences } from '../platform/preferences';
import { createExtensions } from './extensions';

vi.mock('./bases', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  onPagesChange: () => () => {},
}));

let editor: Editor | null = null;
// nothing here is loaded from the web, a post shows as the card that waits to be asked
beforeEach(() => setPreferences({ webContent: false }));
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function show(
  src: string,
  attrs: Record<string, unknown> = {},
): { block: () => HTMLElement; editor: Editor } {
  const element = document.createElement('div');
  document.body.append(element);
  const made = new Editor({
    element,
    extensions: createExtensions({
      onBlockMenu: () => {},
      resolvePage: () => null,
      openTag: () => {},
      createChild: () => null,
      openDate: () => {},
      pages: () => [],
      findPages: () => [],
      createPage: () => null,
      renderEmbed: () => {},
    } as never),
    content: { type: 'doc', content: [{ type: 'image', attrs: { src, ...attrs } }] },
  });
  editor = made;
  return { editor: made, block: () => element.querySelector<HTMLElement>('.image-block')! };
}

describe('a picture of the vault copied by the web view', () => {
  const address = 'http://morrow-file.localhost/vault/Trips/attachments/A%20tree%20%231.png';
  const file = 'Trips/attachments/A tree #1.png';
  const clip = (types: Record<string, string>) => ({ getData: (type: string) => types[type] ?? '' });

  it('is known by the address it is shown from', () => {
    expect(vaultFileAt(address)).toBe(file);
    expect(vaultFileAt(`${address}?2`)).toBe(file);
    expect(vaultFileAt('morrow-file://localhost/vault/attachments/a.png')).toBe('attachments/a.png');
    for (const other of [
      'http://morrow-file.localhost/local/C%3A/Users/me/a.png',
      'http://morrow-file.localhost/vault/../a.png',
      'http://morrow-file.localhost/vault/.morrow/crops.json',
      'http://morrow-file.localhost/vault/a%2F..%2Fb.png',
      'http://morrow-file.localhost/vault/%E0%A4%A.png',
      'https://example.org/vault/a.png',
      'see http://morrow-file.localhost/vault/a.png',
    ])
      expect(vaultFileAt(other)).toBeNull();
  });

  it('is found in what was copied, whether as html or as an address', () => {
    const [found] = vaultFilesIn(clip({ 'text/html': `<img src="${address}">` }));
    expect(found).toMatchObject({ id: file, name: 'A tree #1.png', type: 'image/png' });
    expect(vaultFilesIn(clip({ 'text/plain': address })).map(({ id }) => id)).toEqual([file]);
    expect(vaultFilesIn(clip({ 'text/html': `<p>Words <img src="${address}"></p>` }))).toEqual([]);
    expect(vaultFilesIn(clip({ 'text/html': '<img src="https://example.org/a.png">' }))).toEqual([]);
    expect(vaultFilesIn(clip({ 'text/plain': 'words' }))).toEqual([]);
    expect(vaultFilesIn(clip({}))).toEqual([]);
  });

  it('shows from the vault among the words it is pasted with, rather than as an address', () => {
    const { extensions } = show('https://example.org/a.png').editor.options;
    const pasted = generateJSON(`<p>Before</p><img src="${address}" alt="A tree"><p>After</p>`, extensions);
    expect(pasted.content).toMatchObject([
      { type: 'paragraph' },
      { type: 'image', attrs: { fileId: file, src: null, alt: 'A tree' } },
      { type: 'paragraph' },
    ]);
  });
});

const set = (on: Editor, attrs: Record<string, unknown>) =>
  on.view.dispatch(on.state.tr.setNodeMarkup(0, undefined, { ...on.state.doc.firstChild!.attrs, ...attrs }));
const written = (on: Editor) => docToMarkdown(on.getJSON() as DocNode).trim();

describe('a post on x and a video in a page', () => {
  it.each([
    ['https://x.com/someone/status/1234567890', 'media-post'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'media-youtube'],
  ])('sit where they are put and have a width, without being loaded again: %s', (src, name) => {
    const { block, editor: on } = show(src);
    const first = block();
    expect(first.classList.contains(name)).toBe(true);
    expect(first.querySelectorAll('.image-resize')).toHaveLength(2);
    set(on, { align: 'right', width: 320 });
    expect(block()).toBe(first);
    expect(first.classList.contains('is-align-right')).toBe(true);
    expect(first.querySelector<HTMLElement>('.media-frame')!.style.width).toBe('320px');
    expect(written(on)).toBe(`<!-- align: right -->\n![|320](${src})`);
    set(on, { align: null, width: null, caption: 'Seen on Monday' });
    expect(block()).toBe(first);
    expect(first.classList.contains('is-align-right')).toBe(false);
    expect(first.querySelector<HTMLElement>('.media-frame')!.style.width).toBe('');
    expect(first.querySelector('figcaption')?.textContent).toBe('Seen on Monday');
    expect(written(on)).toBe(`![](${src} "Seen on Monday")`);
  });

  it('is drawn anew when it becomes another post', () => {
    const { block, editor: on } = show('https://x.com/someone/status/1234567890');
    const first = block();
    set(on, { src: 'https://x.com/someone/status/99' });
    expect(block()).not.toBe(first);
    expect(block().querySelector('.post-card-link')?.textContent).toBe('x.com/someone/status/99');
  });
});
