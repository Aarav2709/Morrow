// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { docToMarkdown } from '../../core/markdown/serialize';
import type { DocNode } from '../../core/model';
import { moveBlock } from './BlockHandle';
import { createExtensions } from './extensions';
import { mediaInList } from './listMedia';

vi.mock('./bases', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  onPagesChange: () => () => {},
}));

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

const p = (text = '') => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });
const li = (...content: unknown[]) => ({ type: 'listItem', content });
const ul = (...content: unknown[]) => ({ type: 'bulletList', content });
const picture = (name: string) => ({ type: 'image', attrs: { src: `https://example.com/${name}.png` } });

function make(...content: unknown[]): Editor {
  editor = new Editor({
    element: document.createElement('div'),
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
    content: { type: 'doc', content } as never,
  });
  return editor;
}

// where a text starts, or the first empty line
function find(target: Editor, text: string): number {
  let at = -1;
  target.state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === 'paragraph' && node.textContent === text) at = pos + 1;
  });
  return at;
}

// the page as lines, what is in an item indented and pictures in brackets, with | where the cursor is
function outline(target: Editor): string {
  const { from } = target.state.selection;
  const lines: string[] = [];
  target.state.doc.descendants((node, pos, parent) => {
    const depth = target.state.doc.resolve(pos).depth;
    const at = ' '.repeat(Math.floor(depth / 2));
    if (node.type.name === 'image') lines.push(`${at}[${/(\w+)\.png/.exec(String(node.attrs.src))![1]}]`);
    if (node.type.name === 'paragraph') {
      const text = node.textContent;
      const cursor = from > pos && from < pos + node.nodeSize ? from - pos - 1 : -1;
      const shown = cursor < 0 ? text : `${text.slice(0, cursor)}|${text.slice(cursor)}`;
      lines.push(`${at}${parent!.firstChild === node && depth > 1 ? '- ' : ''}${shown}`);
    }
  });
  return lines.join('\n');
}

function paste(target: Editor, at: number, dropped = false): string {
  target.commands.setTextSelection(at);
  const media = [target.schema.nodeFromJSON(picture('x'))];
  const tr = mediaInList(target.state, at, media, dropped);
  if (!tr) return 'not in a list';
  tr.doc.check();
  target.view.dispatch(tr);
  return outline(target);
}

const enter = (target: Editor) =>
  target.view.someProp('handleKeyDown', (handler) =>
    handler(target.view, new KeyboardEvent('keydown', { key: 'Enter' })),
  );

describe('a picture put in a list', () => {
  it('goes under the words of its item with no empty line, and enter starts the next item below it', () => {
    const target = make(ul(li(p('One'), ul(li(p('Sub')), li(p('Last'))))));
    expect(paste(target, find(target, 'Sub') + 3)).toBe(' - One\n  - Sub|\n  [x]\n  - Last');
    enter(target);
    expect(outline(target)).toBe(' - One\n  - Sub\n  [x]\n  - |\n  - Last');
  });

  it('splits the words when the cursor is among them, but not when it is dropped there', () => {
    const target = make(ul(li(p('Hello'))));
    expect(paste(target, find(target, 'Hello') + 3, true)).toBe(' - Hel|lo\n [x]');
    expect(paste(target, find(target, 'Hello') + 3)).toBe(' - Hel\n [x]\n |lo\n [x]');
  });

  it('takes the place of an empty item, going to the item above or the one it is nested in', () => {
    const above = make(ul(li(p('One')), li(p('Two'), ul(li(p('Sub')))), li(p()), li(p('Four'))));
    expect(paste(above, find(above, ''))).toBe(' - One\n - Two|\n  - Sub\n [x]\n - Four');
    above.destroy();
    const nested = make(ul(li(p('One'), ul(li(p())))));
    expect(paste(nested, find(nested, ''))).toBe(' - One|\n [x]');
    nested.destroy();
    const first = make(ul(li(p('One'), ul(li(p()), li(p('Sub'))))));
    expect(paste(first, find(first, ''))).toBe(' - One|\n [x]\n  - Sub');
  });

  it('takes the place of a list with only an empty item, and of an empty line under an item', () => {
    const alone = make(p('Before'), ul(li(p())));
    expect(paste(alone, find(alone, ''))).toBe('Before\n[x]\n|');
    alone.destroy();
    const line = make(ul(li(p('One'), p()), li(p('Two'))));
    expect(paste(line, find(line, ''))).toBe(' - One|\n [x]\n - Two');
  });

  it('is left to the page anywhere else', () => {
    const target = make(p('One'));
    expect(paste(target, 2)).toBe('not in a list');
  });
});

describe('a picture moved with the keyboard', () => {
  it('goes from item to item, and out of the list past its ends', () => {
    const target = make(ul(li(p('One')), li(p('Two'), picture('a')), li(p('Three'))), p('End'));
    const step = (direction: -1 | 1) => {
      moveBlock(target.state, target.view.dispatch, direction);
      target.state.doc.check();
      return outline(target);
    };
    let at = -1;
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image') at = pos;
    });
    const select = () =>
      target.view.dispatch(target.state.tr.setSelection(NodeSelection.create(target.state.doc, at)));
    select();
    expect(step(-1)).toBe(' - One\n [a]\n - Two\n - Three\nEnd');
    expect(step(-1)).toBe('[a]\n - One\n - Two\n - Three\nEnd');
    target.commands.undo();
    select();
    expect(step(1)).toBe(' - One\n - Two\n - Three\n [a]\nEnd');
    expect(docToMarkdown(target.getJSON() as DocNode)).toContain('- Three\n\n  ![');
    expect(step(1)).toBe(' - One\n - Two\n - Three\n[a]\nEnd');
  });
});
