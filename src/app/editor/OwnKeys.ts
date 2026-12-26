import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { pressedKeys } from '../keys';
import { isMac } from '../platform/desktop';
import { actionFor, hasOwnKeys, mainKeys, usualKeys, WRITING } from '../shortcuts';

// what the editor listens for by itself. finding on a page is morrow's, which the editor hears first
const LISTENED = [...WRITING.map((command) => command.id), 'page.find'];

// writing with keys of your own. they are handed on as the keys the editor knows the command by, so what each
// does stays written in one place, and the keys a command gave up do nothing here any more
export const OwnKeys = Extension.create({
  name: 'ownKeys',
  priority: 2000,
  addProseMirrorPlugins() {
    const handedOn = new WeakSet<KeyboardEvent>();
    const handOn = (view: EditorView, keys: string) => {
      const held = keys.split('+');
      const key = held.pop() ?? '';
      const event = new KeyboardEvent('keydown', {
        key: key.length === 1 ? key.toLowerCase() : key,
        ctrlKey: held.includes('Ctrl') || (!isMac && held.includes('Mod')),
        metaKey: isMac && held.includes('Mod'),
        altKey: held.includes('Alt'),
        shiftKey: held.includes('Shift'),
        bubbles: true,
        cancelable: true,
      });
      handedOn.add(event);
      view.someProp('handleKeyDown', (handle) => handle(view, event) || undefined);
    };
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown(view, event) {
              if (event.isComposing || handedOn.has(event)) return false;
              const pressed = pressedKeys(event);
              const own = LISTENED.filter(hasOwnKeys);
              if (!own.length || !pressed.length) return false;
              const chosen = own.find((id) => pressed.includes(mainKeys(id)));
              if (chosen) {
                event.preventDefault();
                handOn(view, usualKeys(chosen));
                return true;
              }
              if (!own.some((id) => pressed.includes(usualKeys(id)))) return false;
              // morrow may have something else on them, and hears them after the editor. if not, the web view
              // does nothing of its own with them either, such as making the words bold
              if (!actionFor(event)) event.preventDefault();
              return true;
            },
          },
        },
      }),
    ];
  },
});
