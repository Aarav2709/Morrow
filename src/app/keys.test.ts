// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type * as Desktop from './platform/desktop';

vi.mock('./platform/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof Desktop>()),
  isMac: false,
}));

const { formatShortcut, matchesShortcut, normalizeKeys, pressedKeys, recordKeys, systemKeys } =
  await import('./keys');

const press = (key: string, code: string, held = '') =>
  new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: held.includes('c'),
    altKey: held.includes('a'),
    shiftKey: held.includes('s'),
    metaKey: held.includes('m'),
  });

describe('which keys were pressed', () => {
  it('names a letter by what it types', () => {
    expect(pressedKeys(press('k', 'KeyK', 'c'))).toEqual(['Mod+K']);
    expect(pressedKeys(press('K', 'KeyK', 'cs'))).toEqual(['Mod+Shift+K']);
    expect(pressedKeys(press('n', 'KeyN', 'a'))).toEqual(['Alt+N']);
  });

  it('goes by the place of the key in another alphabet', () => {
    expect(pressedKeys(press('л', 'KeyK', 'c'))).toEqual(['Mod+K']);
    expect(pressedKeys(press('ı', 'KeyI', 'c'))).toEqual(['Mod+I']);
  });

  it('never takes a letter for the one a us keyboard has there', () => {
    // ctrl z on a french keyboard, whose z is where w is, must not close the tab
    expect(matchesShortcut(press('z', 'KeyW', 'c'), 'Mod+W')).toBe(false);
    expect(matchesShortcut(press('z', 'KeyW', 'c'), 'Mod+Z')).toBe(true);
  });

  it('sees past the character shift makes', () => {
    expect(matchesShortcut(press('|', 'Backslash', 'cs'), 'Mod+Shift+\\')).toBe(true);
    expect(matchesShortcut(press('?', 'Slash', 'cs'), 'Mod+Shift+/')).toBe(true);
    expect(matchesShortcut(press('!', 'Digit1', 'cs'), 'Mod+Shift+1')).toBe(true);
    // shift and 7 is the slash of a german keyboard
    expect(matchesShortcut(press('/', 'Digit7', 'cs'), 'Mod+Shift+/')).toBe(true);
  });

  it('finds the backslash of a british keyboard', () => {
    expect(matchesShortcut(press('\\', 'IntlBackslash', 'c'), 'Mod+\\')).toBe(true);
    expect(matchesShortcut(press('|', 'IntlBackslash', 'cs'), 'Mod+Shift+\\')).toBe(true);
  });

  it('keeps a letter with a key of its own', () => {
    expect(pressedKeys(press('ü', 'BracketLeft', 'c'))).toEqual(['Mod+Ü', 'Mod+[']);
    expect(pressedKeys(press('Ü', 'BracketLeft', 'cs'))[0]).toBe('Mod+Shift+Ü');
  });

  it('says nothing for a modifier alone or with the windows key', () => {
    expect(pressedKeys(press('Control', 'ControlLeft', 'c'))).toEqual([]);
    expect(pressedKeys(press('k', 'KeyK', 'm'))).toEqual([]);
  });

  it('tells the numbers beside the keyboard from the arrows on them', () => {
    expect(pressedKeys(press('7', 'Numpad7', 'c'))).toEqual(['Mod+7']);
    expect(pressedKeys(press('Home', 'Numpad7', 'c'))).toEqual(['Mod+Home']);
  });
});

describe('writing keys down', () => {
  it('puts them in one order', () => {
    expect(normalizeKeys('shift+mod+k')).toBe('Mod+Shift+K');
    expect(normalizeKeys('Alt+ArrowLeft')).toBe('Alt+ArrowLeft');
    expect(normalizeKeys('Mod++')).toBe('Mod+Plus');
    expect(normalizeKeys('F11')).toBe('F11');
  });

  it('shows them as they are on the keyboard', () => {
    expect(formatShortcut('Mod+Shift+K')).toBe('Ctrl+Shift+K');
    expect(formatShortcut('Alt+Shift+ArrowUp')).toBe('Alt+Shift+↑');
    expect(formatShortcut('Mod+Plus')).toBe('Ctrl++');
  });
});

describe('keys of your own', () => {
  it('waits for more than a modifier', () => {
    expect(recordKeys(press('Control', 'ControlLeft', 'c'))).toBeNull();
    expect(recordKeys(press('b', 'KeyB', 'cs'))).toEqual({ keys: 'Mod+Shift+B' });
  });

  it('takes f keys alone but no letter or shift and a letter', () => {
    expect(recordKeys(press('F6', 'F6'))).toEqual({ keys: 'F6' });
    expect(recordKeys(press('b', 'KeyB'))).toEqual({ problem: 'alone' });
    expect(recordKeys(press('B', 'KeyB', 's'))).toEqual({ problem: 'alone' });
    expect(recordKeys(press('ArrowUp', 'ArrowUp'))).toEqual({ problem: 'alone' });
  });

  it('leaves copy, undo, the tabs and zoom alone', () => {
    for (const [key, code, held] of [
      ['c', 'KeyC', 'c'],
      ['z', 'KeyZ', 'cs'],
      ['3', 'Digit3', 'c'],
      ['=', 'Equal', 'c'],
      ['Tab', 'Tab', 'c'],
    ] as const)
      expect(recordKeys(press(key, code, held)), key).toEqual({ problem: 'fixed' });
  });
});

describe('keys every app hears', () => {
  it('are named the way the system listens for them', () => {
    expect(systemKeys('Mod+Alt+M')).toBe('CommandOrControl+Alt+M');
    expect(systemKeys('Alt+Shift+\\')).toBe('Alt+Shift+\\');
    expect(systemKeys('F9')).toBe('F9');
    expect(systemKeys('Mod+Alt+Ü')).toBeNull();
  });
});
