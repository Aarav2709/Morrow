// the page an editor is open on, for blocks that say something about it. an editor of anything else, such as a
// comment or an old version of a page, has none
import type { Editor } from '@tiptap/core';
import type { PageId } from '../../core/model';

const hosts = new WeakMap<Editor, PageId>();
export const setHostPage = (editor: Editor, id: PageId): void => void hosts.set(editor, id);
export const hostPage = (editor: Editor): PageId | null => hosts.get(editor) ?? null;
