// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Desktop from './platform/desktop';

vi.mock('./platform/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof Desktop>()),
  isMac: false,
}));

const { getPreferences, openPreferences, setPreferences } = await import('./platform/preferences');
const { actionFor, commandsOn, hasOwnKeys, setShortcut, shortcutOf, withKeys } = await import('./shortcuts');

const press = (key: string, code: string, held = 'c') =>
  new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: held.includes('c'),
    altKey: held.includes('a'),
    shiftKey: held.includes('s'),
  });

beforeEach(() => setPreferences({ shortcuts: {} }));

describe('the keys commands come with', () => {
  it('run them', () => {
    expect(actionFor(press('k', 'KeyK'))?.id).toBe('search');
    expect(actionFor(press('p', 'KeyP'))?.id).toBe('search');
    expect(actionFor(press('m', 'KeyM', 'ca'))?.id).toBe('capture');
    expect(actionFor(press('|', 'Backslash', 'cs'))?.id).toBe('view.split');
    expect(actionFor(press('?', 'Slash', 'cs'))?.id).toBe('view.split');
    expect(actionFor(press('/', 'Slash'))?.id).toBe('view.shortcuts');
    expect(actionFor(press('q', 'KeyQ'))).toBeUndefined();
  });

  it('are on one command each', () => {
    const shown = ['tab.new', 'search', 'view.split', 'capture', 'view.shortcuts', 'page.new'];
    for (const id of shown) {
      expect(shortcutOf(id), id).not.toBe('');
      expect(commandsOn(shortcutOf(id).replace('Ctrl', 'Mod'), id), id).toEqual([]);
    }
  });
});

describe('keys of your own', () => {
  it('take the place of the ones a command came with, the hidden ones too', () => {
    setShortcut('search', 'Mod+Shift+J');
    expect(shortcutOf('search')).toBe('Ctrl+Shift+J');
    expect(actionFor(press('J', 'KeyJ', 'cs'))?.id).toBe('search');
    expect(actionFor(press('k', 'KeyK'))).toBeUndefined();
    expect(actionFor(press('p', 'KeyP'))).toBeUndefined();
  });

  it('leave the command they are taken from without any', () => {
    setShortcut('go.tasks', 'Mod+T');
    expect(actionFor(press('t', 'KeyT'))?.id).toBe('go.tasks');
    expect(shortcutOf('tab.new')).toBe('');
    expect(withKeys('New tab', 'tab.new')).toBe('New tab');
  });

  it('win over a hidden way to run another command, which keeps the one it is shown with', () => {
    setShortcut('page.history', 'Mod+P');
    expect(actionFor(press('p', 'KeyP'))?.id).toBe('page.history');
    expect(shortcutOf('search')).toBe('Ctrl+K');
  });

  it('go back to the usual ones, taking them from whatever has them now', () => {
    setShortcut('go.tasks', 'Mod+T');
    setShortcut('tab.new', null);
    expect(hasOwnKeys('tab.new')).toBe(false);
    expect(actionFor(press('t', 'KeyT'))?.id).toBe('tab.new');
    expect(shortcutOf('go.tasks')).toBe('');
    // the ones it came with, picked by hand, are not keys of your own
    setShortcut('tab.new', 'Mod+Shift+J');
    setShortcut('tab.new', 'Mod+T');
    expect(hasOwnKeys('tab.new')).toBe(false);
  });

  it('can be told from the usual ones, which are heard later', () => {
    expect(actionFor(press('k', 'KeyK'), true)).toBeUndefined();
    setShortcut('page.favorite', 'Mod+Shift+D');
    expect(actionFor(press('D', 'KeyD', 'cs'), true)?.id).toBe('page.favorite');
  });

  it('are the same in every vault, and kept as they were written', () => {
    setShortcut('page.favorite', 'Mod+Shift+D');
    openPreferences('/another vault', []);
    expect(getPreferences().shortcuts).toEqual({ 'page.favorite': 'Mod+Shift+D' });
  });
});
