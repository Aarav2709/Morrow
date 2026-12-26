// which keys run which command. every command has the keys it came with, and keys of your own for one take
// their place
import { allActions } from './actions';
import type { Action } from './actions';
import { tAction } from './i18n';
import { formatShortcut, normalizeKeys, pressedKeys } from './keys';
import { getPreferences, setPreferences } from './platform/preferences';

export type Command = Pick<Action, 'id' | 'label' | 'shortcut' | 'alsoOn'>;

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
  return allActions().find((action) => action.id === id);
}

export function commandName(command: Command): string {
  return tAction(command.id, command.label);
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
  return allActions().filter((action) => action.id !== except && keysOf(action)[0] === keys);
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
