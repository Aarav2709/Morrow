// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '../../core/model';
import { setEditable } from './editable';
import { createExtensions } from './extensions';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function page(content: DocNode[], options: Record<string, unknown> = {}) {
  const element = document.createElement('div');
  editor = new Editor({
    element,
    editable: false,
    extensions: createExtensions({
      onBlockMenu: () => {},
      resolvePage: () => null,
      openTag: () => {},
      createChild: () => null,
      openDate: () => {},
      findPages: () => [],
      createPage: () => null,
      getTitle: () => 'Page',
      subscribe: () => () => {},
      renderEmbed: () => '<p>Only read</p>',
      ...options,
    } as never),
    content: { type: 'doc', content },
  });
  return { editor, find: <T extends HTMLElement>(what: string) => element.querySelector<T>(what)! };
}
const words = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

describe('a page that starts being written in while it shows', () => {
  it('has its captions, tabs, code and callouts changed from then on, and not once it is only read again', () => {
    const { editor: made, find } = page([
      { type: 'image', attrs: { src: 'https://example.org/a.png', caption: 'A lake' } },
      { type: 'tabs', content: [{ type: 'tab', attrs: { title: 'One' }, content: [words('a')] }] },
      { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'let a' }] },
      { type: 'callout', attrs: { tone: 'note', title: 'Hint' }, content: [words('b')] },
    ]);
    const open = () => ({
      caption: find('.image-caption').contentEditable === 'plaintext-only',
      tabs: !!find('.tabs-add'),
      code: !find<HTMLButtonElement>('.code-language').disabled,
      callout: !find<HTMLInputElement>('.callout-title').readOnly,
    });
    const all = (can: boolean) => ({ caption: can, tabs: can, code: can, callout: can });
    expect(open()).toEqual(all(false));
    setEditable(made, true);
    expect(open()).toEqual(all(true));
    setEditable(made, false);
    expect(open()).toEqual(all(false));
  });

  it('keeps a database shown on it and draws a part of another page the way it is written in', () => {
    const database = { unmount: vi.fn(), setEditable: vi.fn() };
    const part = { unmount: vi.fn() };
    const mountEmbed = vi.fn((id: string, element: HTMLElement, editable: boolean) => {
      if (id === 'database') return database;
      if (!editable) return null;
      element.append(Object.assign(document.createElement('b'), { textContent: 'Written in' }));
      return part;
    });
    const embed = (id: string, anchor: string | null) => ({
      type: 'paragraph',
      content: [{ type: 'pageLink', attrs: { id, label: 'Page', embed: true, anchor } }],
    });
    const { editor: made, find } = page([embed('database', null), embed('note', '^part')], { mountEmbed });
    const shown = () => find('p:nth-of-type(2) .page-embed-body').textContent;
    expect(shown()).toBe('Only read');

    setEditable(made, true);
    expect(database.setEditable).toHaveBeenLastCalledWith(true);
    expect(shown()).toBe('Written in');

    setEditable(made, false);
    expect(database.setEditable).toHaveBeenLastCalledWith(false);
    expect(database.unmount).not.toHaveBeenCalled();
    expect(part.unmount).toHaveBeenCalledOnce();
    expect(shown()).toBe('Only read');
  });
});
