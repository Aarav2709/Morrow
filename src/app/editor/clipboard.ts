// cut, copy and paste from a menu rather than the keys
import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { t } from '../i18n';
import { desktop } from '../platform/desktop';
import { toast } from '../ui';

// set while a paste asked for as words alone is on its way
let wordsOnly: ReturnType<typeof setTimeout> | null = null;

function expectWordsOnly(on: boolean): void {
  if (wordsOnly) clearTimeout(wordsOnly);
  // an empty clipboard may send no paste at all, and the next one made with the keys is not this one
  wordsOnly = on ? setTimeout(() => (wordsOnly = null), 1000) : null;
}

export function copyPicked(editor: Editor, cut = false): void {
  editor.view.focus();
  if (!document.execCommand(cut ? 'cut' : 'copy')) toast(t('editor.couldNotCopy'), { tone: 'error' });
}

// a page may not read the clipboard by itself, so the window is asked to paste the way the keys do. where it
// can't, the web view asks the person first
export async function pasteHere(editor: Editor, plain = false): Promise<void> {
  editor.view.focus();
  expectWordsOnly(plain);
  const pasted = desktop?.paste
    ? await desktop.paste().then(
        () => true,
        () => false,
      )
    : document.execCommand('paste');
  if (pasted) return;
  expectWordsOnly(false);
  toast(t('editor.couldNotPaste'), { tone: 'error' });
}

// the words of the clipboard exactly as they are, nothing in them becomes a heading, a list or a link
export function pastesWordsOnly(view: EditorView, event: ClipboardEvent): boolean {
  if (!wordsOnly) return false;
  expectWordsOnly(false);
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (!text) return false;
  event.preventDefault();
  view.pasteText(text);
  return true;
}
