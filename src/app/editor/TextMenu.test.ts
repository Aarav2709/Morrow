// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MenuEntry } from '../components/Menu';
import type * as Desktop from '../platform/desktop';
import { pastesWordsOnly, pasteHere } from './clipboard';
import { createExtensions } from './extensions';
import { isPicked, keepsPicked, textMenuEntries } from './TextMenu';

const paste = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../platform/desktop', async (original) => {
  const actual = await original<typeof Desktop>();
  return { ...actual, isMobile: false, desktop: { ...actual.desktop, platform: 'win32', paste } };
});
vi.mock('./bases', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  onPagesChange: () => () => {},
}));

let editor: Editor | null = null;

function make(content: string, editable = true): Editor {
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    editable,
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

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = '';
});

const labels = (entries: MenuEntry[]) => entries.flatMap((entry) => ('label' in entry ? [entry.label] : []));
const menuOf = (target: Editor, href: string | null = null) =>
  labels(textMenuEntries(target, { pageId: 'page', pageTitle: 'Page', href }));

describe('the menu of words', () => {
  it('offers formatting for picked words and a new block without any', () => {
    const target = make('<p>Some words</p>');
    target.commands.setTextSelection(3);
    const without = menuOf(target);
    expect(without).toContain('Paste');
    expect(without).toContain('Insert a block');
    expect(without).not.toContain('Cut');
    expect(without).not.toContain('Format');
    target.commands.setTextSelection({ from: 1, to: 5 });
    const picked = menuOf(target);
    expect(picked.slice(0, 4)).toEqual(['Cut', 'Copy', 'Paste', 'Paste without formatting']);
    expect(picked).toEqual(expect.arrayContaining(['Format', 'Text colour', 'Highlight', 'Link', 'Comment']));
    expect(picked).not.toContain('Insert a block');
  });

  it('puts what a link can do first, without a second way to link it', () => {
    const target = make('<p><a href="https://example.com">a link</a></p>');
    target.commands.setTextSelection({ from: 1, to: 4 });
    const entries = menuOf(target, 'https://example.com');
    expect(entries.slice(0, 4)).toEqual(['Open link', 'Copy link', 'Edit link', 'Remove link']);
    expect(entries).not.toContain('Link');
  });

  it('has the rows and columns inside a table', () => {
    const target = make('<table><tbody><tr><th><p>a</p></th></tr><tr><td><p>b</p></td></tr></tbody></table>');
    let at = 0;
    target.state.doc.descendants((node, pos) => void (node.text === 'b' && (at = pos)));
    target.commands.setTextSelection(at);
    const table = textMenuEntries(target, { pageId: 'page', pageTitle: 'Page', href: null }).find(
      (entry) => 'label' in entry && entry.label === 'Table',
    ) as { submenu: MenuEntry[] };
    (table.submenu[0] as { onSelect: () => void }).onSelect();
    expect(target.getHTML().match(/<tr/g)).toHaveLength(3);
    (
      table.submenu.find((entry) => 'label' in entry && entry.label === 'Delete table') as {
        onSelect: () => void;
      }
    ).onSelect();
    expect(target.getHTML()).not.toContain('<table');
  });

  it('only copies from a page that can not be changed, and leaves formatting out of code', () => {
    const locked = make('<p>Some words</p>', false);
    locked.commands.setTextSelection({ from: 1, to: 5 });
    expect(menuOf(locked)).toEqual(['Copy', 'Select all']);
    locked.destroy();
    const code = make('<pre><code>let a = 1;</code></pre>');
    code.commands.setTextSelection({ from: 1, to: 4 });
    const entries = menuOf(code);
    expect(entries).toContain('Paste');
    expect(entries).not.toContain('Format');
  });
});

describe('a right click on picked words', () => {
  it('leaves them picked, one beside them does not', () => {
    const target = make('<p>Some words</p>');
    target.commands.setTextSelection({ from: 1, to: 5 });
    expect(isPicked(target, 3)).toBe(true);
    expect(isPicked(target, 8)).toBe(false);
    const press = (pos: number, button: number) => {
      target.view.posAtCoords = () => ({ pos, inside: 0 });
      const event = new MouseEvent('mousedown', { button, cancelable: true });
      return [keepsPicked(target, event), event.defaultPrevented];
    };
    expect(press(3, 2)).toEqual([true, true]);
    expect(press(8, 2)).toEqual([false, false]);
    // the left button puts the cursor there
    expect(press(3, 0)).toEqual([false, false]);
  });
});

describe('pasting without formatting', () => {
  const clipboard = (text: string) => {
    const event = new Event('paste', { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
    return event;
  };

  it('keeps the words as they are, for that one paste alone', async () => {
    const target = make('<p></p>');
    const words = vi.spyOn(target.view, 'pasteText').mockReturnValue(true);
    expect(pastesWordsOnly(target.view, clipboard('# not a heading'))).toBe(false);
    await pasteHere(target, true);
    expect(paste).toHaveBeenCalled();
    expect(pastesWordsOnly(target.view, clipboard('# not a heading'))).toBe(true);
    expect(words).toHaveBeenCalledWith('# not a heading');
    expect(pastesWordsOnly(target.view, clipboard('# a heading'))).toBe(false);
  });
});
