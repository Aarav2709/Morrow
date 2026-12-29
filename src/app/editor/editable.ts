import type { Editor } from '@tiptap/core';

declare module '@tiptap/core' {
  interface EditorEvents {
    editable: [];
  }
}

// whether a page can be written in changes while it shows, as reading mode is turned on or off, or as the writing
// on a canvas begins. the editor leaves its blocks as they were drawn, so the ones that are changed by something
// of their own hear of it here
export function setEditable(editor: Editor, editable: boolean): void {
  if (editor.isEditable === editable) return;
  editor.setEditable(editable, false);
  editor.emit('editable');
}
