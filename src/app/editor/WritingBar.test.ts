// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExtensions } from './extensions';
import { pressTab, turnLine } from './WritingBar';

vi.mock('./bases', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  onPagesChange: () => () => {},
}));

let editor: Editor | null = null;

function make(content: string): Editor {
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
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
    content,
  });
  return editor;
}

// the cursor after these words, wherever they are now
function putAfter(target: Editor, words: string): void {
  target.state.doc.descendants((node, pos) => {
    const at = node.isText ? node.text!.indexOf(words) : -1;
    if (at >= 0) target.commands.setTextSelection(pos + at + words.length);
  });
}
const kinds = (target: Editor) => target.state.doc.content.content.map((node) => node.type.name);

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = '';
});

describe('the bar for writing on a phone', () => {
  it('turns the line with the cursor and leaves the cursor at its letter', () => {
    for (const kind of ['bulletList', 'taskList', 'blockquote', 'callout', 'codeBlock'] as const) {
      const target = make('<p>Above</p><p>Some words</p>');
      putAfter(target, 'Some');
      turnLine(target, { kind });
      expect(kinds(target).slice(0, 2)).toEqual(['paragraph', kind]);
      target.commands.insertContent('!');
      expect(target.state.selection.$from.parent.textContent).toBe('Some! words');
      turnLine(target, { kind: 'paragraph' });
      expect(kinds(target).slice(0, 2)).toEqual(['paragraph', 'paragraph']);
      target.commands.insertContent('?');
      expect(target.state.selection.$from.parent.textContent).toBe('Some!? words');
      target.destroy();
    }
  });

  it('keeps the words picked in a line', () => {
    const target = make('<p>Some words</p>');
    target.commands.setTextSelection({ from: 6, to: 11 });
    turnLine(target, { kind: 'orderedList' });
    const { from, to } = target.state.selection;
    expect(target.state.doc.textBetween(from, to)).toBe('words');
  });

  it('indents and outdents the way the tab key does', () => {
    const target = make('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    putAfter(target, 'two');
    pressTab(target, false);
    expect(target.getHTML()).toContain('<p>one</p><ul');
    pressTab(target, true);
    expect(target.getHTML()).not.toContain('<p>one</p><ul');
    // a line that can't go further stays, and nothing is typed in it
    pressTab(target, true);
    expect(target.state.doc.textContent).toBe('onetwo');
  });
});
