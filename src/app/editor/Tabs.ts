import { mergeAttributes, Node } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { t } from '../i18n';
import { SHOW_EVENT } from './showAround';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tabs: {
      setTabs: () => ReturnType;
    };
  }
}

const tabTitle = (node: PMNode | null | undefined, index: number) =>
  String(node?.attrs.title ?? '').trim() || t('editor.tabs.untitled', { index: index + 1 });

// sections of a page one beside the other as tabs, only the picked one shows. each tab holds any blocks
export const Tabs = Node.create({
  name: 'tabs',
  group: 'block',
  content: 'tab+',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-tabs]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-tabs': '', class: 'tabs-block' }), 0];
  },

  addCommands() {
    return {
      setTabs:
        () =>
        ({ chain, state }) => {
          const start = state.selection.from;
          return chain()
            .insertContent({
              type: 'tabs',
              content: [1, 2].map((index) => ({
                type: 'tab',
                attrs: { title: t('editor.tabs.untitled', { index }) },
                content: [{ type: 'paragraph' }],
              })),
            })
            .command(({ tr }) => {
              let target: number | null = null;
              tr.doc.nodesBetween(Math.max(0, start - 2), tr.doc.content.size, (node, pos) => {
                if (target !== null) return false;
                if (node.type.name === 'tab') {
                  target = pos + 2;
                  return false;
                }
                return true;
              });
              if (target !== null) tr.setSelection(TextSelection.near(tr.doc.resolve(target)));
              return true;
            })
            .run();
        },
    };
  },

  addNodeView() {
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      // the tab shown is the reader's choice, not part of the page, so it is kept here and not in the file
      let active = 0;
      const dom = document.createElement('div');
      dom.className = 'tabs-block';
      dom.setAttribute('data-tabs', '');
      const bar = document.createElement('div');
      bar.className = 'tabs-bar';
      bar.contentEditable = 'false';
      bar.setAttribute('role', 'tablist');
      const contentDOM = document.createElement('div');
      contentDOM.className = 'tabs-panels';
      dom.append(bar, contentDOM);

      const position = () => (typeof getPos === 'function' ? getPos() : undefined);
      const childPos = (index: number) => {
        const at = position();
        if (at === undefined) return undefined;
        let pos = at + 1;
        for (let i = 0; i < index; i++) pos += node.child(i).nodeSize;
        return pos;
      };

      const show = (index: number) => {
        active = Math.max(0, Math.min(node.childCount - 1, index));
        // marked on the panels' wrapper, which is this view's own, so the editor never draws the tabs again for it
        contentDOM.setAttribute('data-active', String(active + 1));
        [...bar.querySelectorAll<HTMLElement>('.tabs-tab')].forEach((button, i) => {
          button.classList.toggle('is-active', i === active);
          button.setAttribute('aria-selected', String(i === active));
          button.tabIndex = i === active ? 0 : -1;
        });
      };

      const focusTab = (index: number) => {
        const pos = childPos(index);
        if (pos === undefined) return;
        const { tr } = editor.state;
        editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))));
        editor.view.focus();
      };

      const rename = (index: number, button: HTMLElement) => {
        if (!editor.isEditable) return;
        const input = document.createElement('input');
        input.className = 'tabs-rename';
        input.value = String(node.child(index).attrs.title ?? '');
        input.setAttribute('aria-label', t('editor.tabs.rename'));
        button.replaceWith(input);
        input.focus();
        input.select();
        let done = false;
        const finish = (save: boolean) => {
          if (done) return;
          done = true;
          const pos = childPos(index);
          if (
            save &&
            pos !== undefined &&
            input.value.trim() !== String(node.child(index).attrs.title ?? '')
          ) {
            editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'title', input.value.trim()));
          } else draw();
        };
        input.addEventListener('keydown', (event) => {
          event.stopPropagation();
          if (event.key === 'Enter') finish(true);
          if (event.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
      };

      const remove = (index: number) => {
        const pos = childPos(index);
        if (pos === undefined || node.childCount < 2) return;
        editor.view.dispatch(editor.state.tr.delete(pos, pos + node.child(index).nodeSize));
        show(Math.min(index, node.childCount - 1));
      };

      const add = () => {
        const at = position();
        if (at === undefined) return;
        const end = at + node.nodeSize - 1;
        const schema = editor.state.schema;
        const tab = schema.nodes.tab!.create(
          { title: t('editor.tabs.untitled', { index: node.childCount + 1 }) },
          schema.nodes.paragraph!.create(),
        );
        const tr = editor.state.tr.insert(end, tab);
        tr.setSelection(TextSelection.near(tr.doc.resolve(end + 2)));
        active = node.childCount;
        editor.view.dispatch(tr);
        editor.view.focus();
      };

      const draw = () => {
        bar.replaceChildren();
        node.forEach((child, _, index) => {
          const item = document.createElement('span');
          item.className = 'tabs-item';
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'tabs-tab';
          button.setAttribute('role', 'tab');
          button.textContent = tabTitle(child, index);
          button.title = editor.isEditable ? t('editor.tabs.renameHint') : '';
          button.addEventListener('mousedown', (event) => event.preventDefault());
          button.addEventListener('click', () => {
            if (index === active && editor.isEditable) rename(index, button);
            else {
              show(index);
              if (editor.isEditable) focusTab(index);
            }
          });
          button.addEventListener('keydown', (event) => {
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            show((active + step + node.childCount) % node.childCount);
            bar.querySelectorAll<HTMLElement>('.tabs-tab')[active]?.focus();
          });
          item.append(button);
          if (editor.isEditable && node.childCount > 1) {
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'tabs-close';
            close.textContent = '×';
            close.setAttribute('aria-label', t('editor.tabs.remove', { title: tabTitle(child, index) }));
            close.addEventListener('mousedown', (event) => event.preventDefault());
            close.addEventListener('click', () => remove(index));
            item.append(close);
          }
          bar.append(item);
        });
        if (editor.isEditable) {
          const plus = document.createElement('button');
          plus.type = 'button';
          plus.className = 'tabs-add';
          plus.textContent = '+';
          plus.setAttribute('aria-label', t('editor.tabs.add'));
          plus.addEventListener('mousedown', (event) => event.preventDefault());
          plus.addEventListener('click', add);
          bar.append(plus);
        }
        show(active);
      };

      // the cursor moving into a tab, by the arrow keys or a search, shows that tab
      const follow = ({ editor: from }: { editor: Editor }) => {
        const at = position();
        if (at === undefined) return;
        const { from: cursor } = from.state.selection;
        if (cursor <= at || cursor >= at + node.nodeSize) return;
        let pos = at + 1;
        for (let index = 0; index < node.childCount; index++) {
          const size = node.child(index).nodeSize;
          if (cursor > pos && cursor < pos + size) {
            if (index !== active) show(index);
            return;
          }
          pos += size;
        }
      };
      editor.on('selectionUpdate', follow);
      editor.on('editable', draw);
      // a match the find bar is at while its words are still being typed, which moves no cursor
      contentDOM.addEventListener(SHOW_EVENT, (event) => {
        const index = [...contentDOM.children].findIndex((panel) => panel.contains(event.target as Element));
        if (index !== -1 && index !== active) show(index);
      });
      draw();

      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          draw();
          return true;
        },
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (bar.contains(mutation.target) ||
            (mutation.type === 'attributes' && (mutation.target === contentDOM || mutation.target === dom))),
        stopEvent: (event) => bar.contains(event.target as HTMLElement),
        destroy: () => {
          editor.off('selectionUpdate', follow);
          editor.off('editable', draw);
        },
      };
    };
  },
});

export const Tab = Node.create({
  name: 'tab',
  content: 'block+',
  isolating: true,

  addAttributes() {
    return {
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-tab') ?? '',
        renderHTML: (attributes) => ({ 'data-tab': attributes.title ?? '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-tab]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'tabs-panel' }), 0];
  },
});
