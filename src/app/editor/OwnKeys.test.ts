// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Desktop from '../platform/desktop';

vi.mock('../platform/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof Desktop>()),
  isMac: false,
}));

const { setPreferences } = await import('../platform/preferences');
const { setShortcut } = await import('../shortcuts');
const { createExtensions } = await import('./extensions');
const { OwnKeys } = await import('./OwnKeys');

const nothing = () => null;
let editor: Editor;

beforeEach(() => {
  setPreferences({ shortcuts: {} });
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [
      ...createExtensions({
        getTitle: nothing,
        getIcon: nothing,
        getBlockText: nothing,
        subscribe: () => () => {},
        open: () => {},
        findPages: () => [],
        createPage: () => '',
        resolveTarget: nothing,
        createFromTarget: () => '',
        openTag: () => {},
        renderEmbed: nothing,
        createChild: nothing,
        openDate: () => {},
        onBlockMenu: () => {},
        resolvePage: nothing,
      } as unknown as Parameters<typeof createExtensions>[0]),
      OwnKeys,
    ],
    content: '<p>words</p>',
  });
  editor.commands.setTextSelection({ from: 1, to: 6 });
});

afterEach(() => editor.destroy());

const press = (key: string, code: string, held = 'c') => {
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: held.includes('c'),
    altKey: held.includes('a'),
    shiftKey: held.includes('s'),
    bubbles: true,
    cancelable: true,
  });
  editor.view.dom.dispatchEvent(event);
  return event;
};

describe('writing with keys of your own', () => {
  it('leaves the editor alone until there are some', () => {
    press('b', 'KeyB');
    expect(editor.isActive('bold')).toBe(true);
  });

  it('runs a command on its new keys and no longer on the old ones', () => {
    setShortcut('write.bold', 'Mod+Shift+J');
    expect(press('J', 'KeyJ', 'cs').defaultPrevented).toBe(true);
    expect(editor.isActive('bold')).toBe(true);
    // the web view would make the words bold itself if nobody stopped it
    expect(press('b', 'KeyB').defaultPrevented).toBe(true);
    expect(editor.isActive('bold')).toBe(true);
  });

  it('knows headings and other combinations with several keys held', () => {
    setShortcut('write.h2', 'Alt+2');
    press('2', 'Digit2', 'a');
    expect(editor.isActive('heading', { level: 2 })).toBe(true);
    setShortcut('write.text', 'Alt+0');
    press('0', 'Digit0', 'a');
    expect(editor.isActive('paragraph')).toBe(true);
  });

  it('takes keys away from one command to give them to another', () => {
    setShortcut('write.italic', 'Mod+B');
    press('b', 'KeyB');
    expect(editor.isActive('italic')).toBe(true);
    expect(editor.isActive('bold')).toBe(false);
  });

  it('lets keys a command gave up through to what has them now', () => {
    setShortcut('page.history', 'Mod+E');
    expect(press('e', 'KeyE').defaultPrevented).toBe(false);
    expect(editor.isActive('code')).toBe(false);
  });
});
