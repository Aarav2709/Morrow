// key combinations as they are written in the code and kept in the settings: Mod+Shift+K, where mod is ctrl, or
// cmd on a mac
import { isMac } from './platform/desktop';

// the character a us keyboard has at the place of a key, for the ones shift, alt or another layout turn into
// something else. the key beside the left shift is the backslash of most keyboards outside the us
const PLACES: Record<string, string> = {
  Backslash: '\\',
  IntlBackslash: '\\',
  Slash: '/',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
};

// keys that say nothing by themselves
const SILENT = new Set([
  'Control',
  'Shift',
  'Alt',
  'AltGraph',
  'Meta',
  'OS',
  'Fn',
  'FnLock',
  'Hyper',
  'Super',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Compose',
  'Process',
  'Unidentified',
]);

const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift'];

// what the key of an event is called, the likeliest name first. a letter of the latin alphabet is itself
// wherever the layout puts it. in another alphabet, and with shift or alt making another character of it, a
// key goes by its place
function names({ key, code, shiftKey, altKey }: KeyboardEvent): string[] {
  if (/^[a-z0-9]$/i.test(key)) return [key.toUpperCase()];
  if (SILENT.has(key)) return [];
  if (key.length > 1 && key !== 'Dead') return [key];
  const place = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(code)?.[1] ?? PLACES[code];
  const symbol = key === '+' ? 'Plus' : key === ' ' ? 'Space' : /^[!-~]$/.test(key) ? key : null;
  // ü has a key of its own on a german keyboard, ı on a turkish one is where i is
  const letter =
    !altKey && !/^Key/.test(code) && /^\p{Script=Latin}$/u.test(key) && key.toUpperCase().length === 1
      ? key.toUpperCase()
      : null;
  const found = letter ? [letter, place] : shiftKey || altKey ? [place, symbol] : [symbol, place];
  return [...new Set(found.filter((name): name is string => Boolean(name)))];
}

// the combinations an event stands for, the likeliest first. none for a modifier pressed by itself, and none
// with the windows key held, which belongs to the system
export function pressedKeys(event: KeyboardEvent): string[] {
  if (!isMac && event.metaKey) return [];
  const held = [
    (isMac ? event.metaKey : event.ctrlKey) && 'Mod',
    isMac && event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ].filter(Boolean);
  return names(event).map((name) => [...held, name].join('+'));
}

// the same combination always written the same way, whoever wrote it
export function normalizeKeys(shortcut: string): string {
  const parts = shortcut.replace(/\+\+$/, '+Plus').split('+');
  const key = parts.pop() ?? '';
  const held = MODIFIERS.filter((name) => parts.some((part) => part.toLowerCase() === name.toLowerCase()));
  return [...held, key.length === 1 ? key.toUpperCase() : key].join('+');
}

export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  return pressedKeys(event).includes(normalizeKeys(shortcut));
}

const SHOWN: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Plus: '+',
};
const MAC_KEYS: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };

export function formatShortcut(shortcut: string): string {
  return shortcut
    .split('+')
    .map((key) => (isMac ? MAC_KEYS[key] : key === 'Mod' ? 'Ctrl' : undefined) ?? SHOWN[key] ?? key)
    .join(isMac ? '' : '+');
}

// combinations that mean one thing in every app, or that morrow uses for picking tabs and zooming. nothing else
// can be put on them
const FIXED = new Set([
  ...['A', 'C', 'V', 'X', 'Y', 'Z', 'Shift+V', 'Shift+Z'].map((key) => `Mod+${key}`),
  ...['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => `Mod+${key}`),
  ...['=', '-', 'Plus', 'Shift+=', 'Shift+Plus', 'Enter', 'Tab', 'Shift+Tab'].map((key) => `Mod+${key}`),
  ...['Q', 'H', 'M'].flatMap((key) => (isMac ? [`Mod+${key}`] : [])),
  ...(isMac ? ['Ctrl+Tab', 'Ctrl+Shift+Tab'] : ['Alt+F4', 'Alt+Tab', 'Alt+Space']),
]);

// what was pressed for a shortcut of your own: the keys, or why they can't be one. a letter by itself is
// writing, so it takes ctrl or alt, while f1 and its like work alone. null while only ctrl or alt is down
export function recordKeys(event: KeyboardEvent): { keys: string } | { problem: 'alone' | 'fixed' } | null {
  const keys = pressedKeys(event)[0];
  if (!keys) return null;
  if (!/^(?:Mod|Ctrl|Alt)\+/.test(keys) && !/^(?:Shift\+)?F\d+$/.test(keys)) return { problem: 'alone' };
  return FIXED.has(keys) ? { problem: 'fixed' } : { keys };
}

// a combination the way the desktop app listens for it in every app. null for keys it has no name for, such
// as ü, which only work inside morrow
export function systemKeys(shortcut: string): string | null {
  const parts = shortcut.split('+');
  const key = parts.pop() ?? '';
  const known =
    /^(?:[A-Z0-9]|F\d+|Arrow\w+|Page\w+|Home|End|Insert|Delete|Backspace|Space|Enter|Tab)$/.test(key) ||
    Object.values(PLACES).includes(key);
  if (!known) return null;
  return [
    ...parts.map((part) => (part === 'Mod' ? 'CommandOrControl' : part === 'Ctrl' ? 'Control' : part)),
    key,
  ].join('+');
}
