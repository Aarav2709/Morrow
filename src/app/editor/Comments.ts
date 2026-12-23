// comments on words of the page: the mark that holds one, and the changes made to them
import { Mark, mergeAttributes } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Mark as PMMark, Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Comment } from '../../core/comments';
import type { DocNode } from '../../core/model';

interface Words {
  from: number;
  to: number;
}

// the words a comment is being written on, which hold it once it says something
const pendingKey = new PluginKey<Words[]>('commentPending');

export const CommentMark = Mark.create({
  name: 'comment',
  // what is typed right after the words is not commented on
  inclusive: false,
  // two comments can be on the same words
  excludes: '',
  addAttributes() {
    return { id: { default: null }, time: { default: null }, body: { default: [] } };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-comment-body]',
        getAttrs: (element) => {
          try {
            const body: unknown = JSON.parse(element.getAttribute('data-comment-body') ?? '');
            const id = element.getAttribute('data-comment');
            if (!id || !Array.isArray(body)) return false;
            // what it says has to be blocks this editor knows, words pasted from elsewhere may lie
            for (const node of body) this.editor?.schema.nodeFromJSON(node).check();
            return { id, time: Number(element.getAttribute('data-time')) || null, body: body as DocNode[] };
          } catch {
            return false;
          }
        },
      },
    ];
  },
  renderHTML({ mark, HTMLAttributes }) {
    const { id: _id, time: _time, body: _body, ...rest } = HTMLAttributes;
    return [
      'span',
      mergeAttributes(rest, {
        class: 'commented',
        'data-comment': mark.attrs.id,
        'data-time': mark.attrs.time,
        'data-comment-body': JSON.stringify(mark.attrs.body),
      }),
      0,
    ];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-m': () => askForComment(this.editor) };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<Words[]>({
        key: pendingKey,
        state: {
          init: () => [],
          apply: (tr, words) =>
            (tr.getMeta(pendingKey) as Words[] | undefined) ??
            words
              .map(({ from, to }) => ({ from: tr.mapping.map(from, 1), to: tr.mapping.map(to, -1) }))
              .filter(({ from, to }) => to > from),
        },
        props: {
          decorations: (state) =>
            DecorationSet.create(
              state.doc,
              pendingWords(state).map(({ from, to }) =>
                Decoration.inline(from, to, { class: 'commented is-pending' }),
              ),
            ),
        },
      }),
    ];
  },
});

const pendingWords = (state: EditorState) => pendingKey.getState(state) ?? [];

// the page asks for the comment in a panel of its own, with nothing selected there is nothing to comment on
export function askForComment(editor: Editor): boolean {
  if (!editor.isEditable || editor.state.selection.empty) return false;
  // the bar over the words makes room for the panel
  editor.view.dispatch(editor.state.tr.setMeta('formattingMenu', 'hide'));
  editor.view.dom.dispatchEvent(new Event('morrow:comment'));
  return true;
}

// holds the selected words for the comment about to be written. false when a comment can't be on any of them
export function holdWords(editor: Editor): boolean {
  const type = editor.schema.marks.comment;
  const { doc, selection } = editor.state;
  const words = selection.ranges
    .map(({ $from, $to }) => ({ from: $from.pos, to: $to.pos }))
    .filter(({ from, to }) => {
      let found = false;
      doc.nodesBetween(from, to, (node) => {
        if (node.isTextblock && type && node.type.allowsMarkType(type) && node.content.size) found = true;
        return !found;
      });
      return to > from && found;
    });
  if (words.length) editor.view.dispatch(editor.state.tr.setMeta(pendingKey, words));
  return words.length > 0;
}

export function dropWords(editor: Editor): void {
  if (!editor.isDestroyed && pendingWords(editor.state).length)
    editor.view.dispatch(editor.state.tr.setMeta(pendingKey, []));
}

export function addComment(editor: Editor, comment: Comment): void {
  const type = editor.schema.marks.comment;
  if (!type) return;
  const { tr } = editor.state;
  for (const { from, to } of pendingWords(editor.state)) tr.addMark(from, to, type.create({ ...comment }));
  // the cursor goes to the end of the words, so the next key doesn't type over them
  tr.setSelection(TextSelection.near(tr.doc.resolve(editor.state.selection.to), -1));
  editor.view.dispatch(tr.setMeta(pendingKey, []));
}

export function eachComment(doc: PMNode, visit: (mark: PMMark, node: PMNode, pos: number) => void): void {
  doc.descendants((node, pos) => {
    for (const mark of node.marks) if (mark.type.name === 'comment') visit(mark, node, pos);
  });
}

// what a comment says, changed on all of its words, or the comment taken off them
export function changeComment(editor: Editor, id: string, body: DocNode[] | null): void {
  const { tr, doc } = editor.state;
  eachComment(doc, (mark, node, pos) => {
    if (mark.attrs.id !== id) return;
    tr.removeMark(pos, pos + node.nodeSize, mark);
    if (body) tr.addMark(pos, pos + node.nodeSize, mark.type.create({ ...mark.attrs, body }));
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

export function readComments(editor: Editor): Map<string, Comment> {
  const comments = new Map<string, Comment>();
  eachComment(editor.state.doc, (mark) => {
    if (!comments.has(mark.attrs.id as string)) comments.set(mark.attrs.id as string, mark.attrs as Comment);
  });
  return comments;
}
