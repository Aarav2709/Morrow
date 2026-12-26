// which keys run which command. every command has the keys it came with, and keys of your own for one take
// their place
import { allActions } from './actions';
import type { Action } from './actions';
import { t, tAction } from './i18n';
import type { TranslationKey } from './i18n';
import { formatShortcut, normalizeKeys, pressedKeys } from './keys';
import { getPreferences, setPreferences } from './platform/preferences';

export type Command = Pick<Action, 'id' | 'shortcut' | 'alsoOn'> & { label?: string; name?: TranslationKey };

// what only works while writing, with the keys the editor itself knows it by. keys of your own are handed to
// the editor as these, see editor/OwnKeys.ts
export const WRITING: Command[] = [
  { id: 'write.bold', shortcut: 'Mod+B', name: 'editor.bold' },
  { id: 'write.italic', shortcut: 'Mod+I', name: 'editor.italic' },
  { id: 'write.underline', shortcut: 'Mod+U', name: 'editor.underline' },
  { id: 'write.strike', shortcut: 'Mod+Shift+S', name: 'editor.strikethrough' },
  { id: 'write.highlight', shortcut: 'Mod+Shift+H', name: 'editor.highlight' },
  { id: 'write.code', shortcut: 'Mod+E', name: 'editor.code' },
  { id: 'write.link', shortcut: 'Mod+K', name: 'dialogs.keyLink' },
  { id: 'write.comment', shortcut: 'Mod+Shift+M', name: 'editor.comments.add' },
  { id: 'write.text', shortcut: 'Mod+Alt+0', name: 'slash.items.text.title' },
  { id: 'write.h1', shortcut: 'Mod+Alt+1', name: 'slash.items.h1.title' },
  { id: 'write.h2', shortcut: 'Mod+Alt+2', name: 'slash.items.h2.title' },
  { id: 'write.h3', shortcut: 'Mod+Alt+3', name: 'slash.items.h3.title' },
  { id: 'write.h4', shortcut: 'Mod+Alt+4', name: 'slash.items.h4.title' },
  { id: 'write.h5', shortcut: 'Mod+Alt+5', name: 'slash.items.h5.title' },
  { id: 'write.h6', shortcut: 'Mod+Alt+6', name: 'slash.items.h6.title' },
  { id: 'write.bullets', shortcut: 'Mod+Shift+8', name: 'slash.items.bullet.title' },
  { id: 'write.numbers', shortcut: 'Mod+Shift+7', name: 'slash.items.ordered.title' },
  { id: 'write.tasks', shortcut: 'Mod+Shift+9', name: 'slash.items.task.title' },
  { id: 'write.quote', shortcut: 'Mod+Shift+B', name: 'slash.items.quote.title' },
  { id: 'write.codeBlock', shortcut: 'Mod+Alt+C', name: 'slash.items.code.title' },
  { id: 'write.moveUp', shortcut: 'Alt+Shift+ArrowUp', name: 'shortcuts.moveUp' },
  { id: 'write.moveDown', shortcut: 'Alt+Shift+ArrowDown', name: 'shortcuts.moveDown' },
  { id: 'write.save', shortcut: 'Mod+S', name: 'dialogs.keySave' },
];

// linking and searching come on the same keys: picked words are linked, without any it searches
const TOGETHER = ['search', 'write.link'];

const commands = (): Command[] => [...allActions(), ...WRITING];

const written = new Map<string, string>();
const normal = (keys: string): string => {
  const known = written.get(keys);
  if (known !== undefined) return known;
  const made = normalizeKeys(keys);
  written.set(keys, made);
  return made;
};

// the keys a command is on now, the shown ones first
export function keysOf(command: Command): string[] {
  const own = getPreferences().shortcuts[command.id];
  if (own !== undefined) return own ? [own] : [];
  return [command.shortcut, ...(command.alsoOn ?? [])].flatMap((keys) => (keys ? [normal(keys)] : []));
}

export function commandById(id: string): Command | undefined {
  return commands().find((command) => command.id === id);
}

export function commandName(command: Command): string {
  return command.name ? t(command.name) : tAction(command.id, command.label);
}

// the keys a command is shown with, empty when it has none
export function mainKeys(id: string): string {
  const command = commandById(id);
  return (command && keysOf(command)[0]) ?? '';
}

// the same as they look on the keyboard
export function shortcutOf(id: string): string {
  return formatShortcut(mainKeys(id));
}

// what a button says when the mouse rests on it: its name, and the keys that do the same
export function withKeys(label: string, id: string): string {
  const keys = shortcutOf(id);
  return keys ? `${label} (${keys})` : label;
}

// the keys a command came with, empty when it came with none
export function usualKeys(id: string): string {
  const keys = commandById(id)?.shortcut;
  return keys ? normal(keys) : '';
}

export function hasOwnKeys(id: string): boolean {
  return getPreferences().shortcuts[id] !== undefined;
}

// the other commands shown with these keys
export function commandsOn(keys: string, except: string): Command[] {
  const beside = TOGETHER.includes(except) && keys === usualKeys(except) ? TOGETHER : [except];
  return commands().filter((command) => !beside.includes(command.id) && keysOf(command)[0] === keys);
}

// puts a command on keys of your own, on none when they are empty, or for null back on the ones it came with.
// keys run one thing, so another command on them is left without
export function setShortcut(id: string, keys: string | null): void {
  const shortcuts = { ...getPreferences().shortcuts };
  const wanted = keys ?? usualKeys(id);
  if (wanted) for (const other of commandsOn(wanted, id)) shortcuts[other.id] = '';
  if (keys === null || keys === usualKeys(id)) delete shortcuts[id];
  else shortcuts[id] = keys;
  setPreferences({ shortcuts });
}

// a button waiting for keys of your own takes every one of them
export function takesKeys(event: KeyboardEvent): boolean {
  return event.target instanceof Element && event.target.closest('[data-own-keys]') !== null;
}

// the action an event runs, one on keys of your own before any other, or only such a one
export function actionFor(event: KeyboardEvent, onlyOwn = false): Action | undefined {
  const chosen = getPreferences().shortcuts;
  const actions = allActions();
  const own = actions.filter((action) => chosen[action.id]);
  if ((onlyOwn && !own.length) || takesKeys(event)) return undefined;
  for (const keys of pressedKeys(event)) {
    const on = (action: Action) => keysOf(action).includes(keys);
    const action = own.find(on) ?? (onlyOwn ? undefined : actions.find(on));
    if (action) return action;
  }
  return undefined;
}
