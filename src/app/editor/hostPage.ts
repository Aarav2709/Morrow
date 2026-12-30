// the page an editor is open on, for blocks that say something about it. an editor of anything else, such as a
// comment or an old version of a page, has none
import type { Editor } from '@tiptap/core';
import type { PageId } from '../../core/model';

const hosts = new WeakMap<Editor, PageId>();
const open = new Map<PageId, Set<Editor>>();
export const setHostPage = (editor: Editor, id: PageId): void => {
  hosts.set(editor, id);
  const editors = open.get(id) ?? new Set<Editor>();
  editors.add(editor);
  open.set(id, editors);
};
export const clearHostPage = (editor: Editor): void => {
  const id = hosts.get(editor);
  const editors = id === undefined ? undefined : open.get(id);
  editors?.delete(editor);
  if (editors && editors.size === 0) open.delete(id!);
  hosts.delete(editor);
};
export const hostPage = (editor: Editor): PageId | null => hosts.get(editor) ?? null;
// the editor of a page that is open, for commands run from outside it, such as the command palette
export const pageEditor = (id: PageId): Editor | null => {
  for (const editor of open.get(id) ?? []) {
    if (!editor.isDestroyed) return editor;
  }
  return null;
};
