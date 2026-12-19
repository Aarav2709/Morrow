// notes on what is highlighted in a pdf. pdf.js keeps a note with its highlight and writes it into the pdf as
// the highlight's popup, which other apps show, but the box for writing one belongs to its own viewer app. this
// is that box, given to pdf.js as its comment manager, which calls these as notes are written and shown
import { t } from '../i18n';

// a highlight made here, whose note is an object, or one already in the pdf, whose note is its text
interface NoteTarget {
  comment: unknown;
  editComment?: (options?: unknown) => void;
}

const textOf = (target: NoteTarget | null): string => {
  const comment = target?.comment;
  if (typeof comment === 'string') return comment;
  if (
    comment &&
    typeof comment === 'object' &&
    'text' in comment &&
    !('deleted' in comment && comment.deleted)
  )
    return typeof comment.text === 'string' ? comment.text : '';
  return '';
};

export interface PdfNotes {
  // the comment manager pdf.js takes
  manager: object;
  destroy(): void;
}

export function pdfNotes(changed: () => void): PdfNotes {
  const dialog = document.createElement('div');
  dialog.className = 'pdf-note-dialog popover';
  // escape closes the note, not a dialog the pdf is shown in
  dialog.dataset.ownEscape = '';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-label', t('editor.pdf.noteTitle'));
  dialog.hidden = true;
  const field = document.createElement('textarea');
  field.rows = 4;
  field.placeholder = t('editor.pdf.notePlaceholder');
  field.setAttribute('aria-label', t('editor.pdf.noteTitle'));
  const actions = document.createElement('div');
  actions.className = 'pdf-note-actions';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'button small danger';
  remove.textContent = t('editor.pdf.deleteNote');
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'button small primary';
  save.textContent = t('editor.pdf.saveNote');
  actions.append(remove, save);
  dialog.append(field, actions);

  const popup = document.createElement('div');
  popup.className = 'pdf-note-popup popover';
  popup.setAttribute('role', 'tooltip');
  popup.hidden = true;
  document.body.append(dialog, popup);

  // the note being written, and where the pointer was, for showing a note beside its button
  let editing: NoteTarget | null = null;
  let pointer = { x: 0, y: 0 };
  const track = (event: PointerEvent) => (pointer = { x: event.clientX, y: event.clientY });
  window.addEventListener('pointermove', track, true);

  const place = (element: HTMLElement, x: number, y: number) => {
    element.hidden = false;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y + 8, window.innerHeight - height - 8))}px`;
  };
  const close = () => {
    dialog.hidden = true;
    editing = null;
  };
  const finish = (text: string | null) => {
    const target = editing;
    close();
    if (!target) return;
    const before = textOf(target);
    // a highlight made here takes null to drop its note, one read from the file takes no text
    const fromFile = typeof target.comment === 'string';
    if (text) target.comment = text;
    else if (before) target.comment = fromFile ? '' : null;
    else return;
    if ((text ?? '') !== before) changed();
  };
  save.addEventListener('click', () => finish(field.value.trim() || null));
  remove.addEventListener('click', () => finish(null));
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) finish(field.value.trim() || null);
  });
  const outside = (event: PointerEvent) => {
    if (!dialog.hidden && event.target instanceof Node && !dialog.contains(event.target)) close();
  };
  window.addEventListener('pointerdown', outside, true);

  const manager = {
    dialogElement: dialog,
    async showDialog(_ui: unknown, target: NoteTarget, x: number, y: number) {
      popup.hidden = true;
      editing = target;
      field.value = textOf(target);
      remove.hidden = !field.value;
      place(dialog, x, y);
      field.focus();
    },
    // pointed at, a note shows beside its button; clicked, it opens for changing
    toggleCommentPopup(target: NoteTarget | null, selected: boolean, visible?: boolean) {
      if (!target) {
        popup.hidden = true;
        return;
      }
      if (selected) {
        popup.hidden = true;
        target.editComment?.();
        return;
      }
      const text = textOf(target);
      if (visible && text && dialog.hidden) {
        popup.textContent = text;
        place(popup, pointer.x, pointer.y);
      } else popup.hidden = true;
    },
    makeCommentColor(color: unknown, opacity?: number) {
      if (typeof color === 'string') return color;
      if (Array.isArray(color) && color.length >= 3)
        return `rgba(${color.slice(0, 3).join(', ')}, ${opacity ?? 1})`;
      return null;
    },
    destroyPopup: () => (popup.hidden = true),
    updateComment: () => {},
    updatePopupColor: () => {},
    removeComments: () => {},
    addComment: () => {},
    selectComment: () => {},
    setSidebarUiManager: () => {},
    showSidebar: () => {},
    hideSidebar: () => {},
    destroy: () => {},
  };

  return {
    manager,
    destroy() {
      window.removeEventListener('pointermove', track, true);
      window.removeEventListener('pointerdown', outside, true);
      dialog.remove();
      popup.remove();
    },
  };
}
