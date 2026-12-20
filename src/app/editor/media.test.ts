// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { docToMarkdown } from '../../core/markdown/serialize';
import type { DocNode } from '../../core/model';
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
