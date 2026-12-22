import type { Editor, JSONContent } from '@tiptap/core';
import { Settings2 } from 'lucide-react';
import { useMemo } from 'react';
import { buttonBlockSource, buttonHosts, parseButtonBlock } from '../../core/buttons';
import type { ButtonDef } from '../../core/buttons';
import { findDatabaseOf } from '../../core/database';
import { markdownToDoc } from '../../core/markdown/parse';
import type { PageId } from '../../core/model';
import { resolveLinkTarget } from '../../core/search';
import { buttonLabel, clickButton } from '../buttons';
import { ButtonEditor } from '../components/database/ButtonEditor';
import { Popover } from '../components/Popover';
import { t, useTranslation } from '../i18n';
import { toast } from '../ui';
import { getState, useWorkspace } from '../workspace';

// a ```button block as the button it describes. a click asks the page around it to run the steps, the page
// knows which page it is and can put blocks next to the button. the gear opens its steps to change them
export function ButtonBlock({
  source,
  onRun,
  onEdit,
}: {
  source: string;
  onRun: () => void;
  onEdit: (anchor: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const button = useMemo(() => parseButtonBlock(source), [source]);
  const gear = (
    <button
      type="button"
      className="icon-button tiny button-block-edit"
      aria-label={t('buttons.edit')}
      title={t('buttons.edit')}
      onClick={(event) => onEdit(event.currentTarget)}
    >
      <Settings2 size={13} />
    </button>
  );
  if (!button)
    return (
      <div className="button-block is-error">
        <span>{t('buttons.unreadable')}</span>
        {gear}
      </div>
    );
  const hosts = buttonHosts(button);
  return (
    <div className="button-block">
      <button
        type="button"
        className={`button-chip${button.color ? ` color-${button.color}` : ''}`}
        title={hosts.length ? t('buttons.sendsTo', { hosts: hosts.join(', ') }) : undefined}
        onClick={onRun}
      >
        {button.icon && <span className="button-chip-icon">{button.icon}</span>}
        <span className="button-chip-label">{buttonLabel(button, t('buttons.untitled'))}</span>
      </button>
      {gear}
    </div>
  );
}

const isButtonBlock = (editor: Editor, pos: number) => {
  const node = editor.state.doc.nodeAt(pos);
  return node?.type.name === 'codeBlock' && node.attrs.language === 'button' ? node : null;
};

// where the block is now: still at pos, or moved by steps before this one or other typing, found by its text
function findBlock(editor: Editor, pos: number, source: string): { pos: number; size: number } | null {
  const here = isButtonBlock(editor, pos);
  if (here && here.textContent === source) return { pos, size: here.nodeSize };
  let found: { pos: number; size: number } | null = null;
  editor.state.doc.descendants((node, at) => {
    if (found) return false;
    if (node.type.name === 'codeBlock' && node.attrs.language === 'button' && node.textContent === source) {
      found = { pos: at, size: node.nodeSize };
      return false;
    }
    return true;
  });
  return found;
}

// puts the blocks of a click's insert steps next to the button. blocks above go straight over it, blocks below
// go after those the steps before put below, so the steps' blocks read in the order of the steps
export function blockInserter(
  editor: Editor,
  pos: number,
  source: string,
  resolvePage: (target: string) => PageId | null,
): (markdown: string, above: boolean) => void {
  let below = 0;
  return (markdown, above) => {
    if (editor.isDestroyed || !editor.isEditable) {
      toast(t('buttons.cannotInsert'), { tone: 'error' });
      return;
    }
    const block = findBlock(editor, pos, source);
    if (!block) return;
    const content = (markdownToDoc(markdown, { resolvePage }).content ?? []) as JSONContent[];
    if (!content.length) return;
    const { doc } = editor.state;
    const after = block.pos + block.size;
    // what was put below may have been changed since, such as while a confirm step waited, then the blocks
    // go straight under the button
    const $at = after + below <= doc.content.size ? doc.resolve(after + below) : null;
    const at = $at && $at.depth === doc.resolve(after).depth && $at.textOffset === 0 ? after + below : after;
    const size = doc.content.size;
    editor
      .chain()
      .insertContentAt(above ? block.pos : at, content)
      .run();
    if (!above) below = at - after + (editor.state.doc.content.size - size);
  };
}

// a click on a ```button block runs its steps for the page it is on, putting blocks next to it
export function runButtonBlock(editor: Editor, pageId: PageId, pos: number): void {
  const node = isButtonBlock(editor, pos);
  if (!node) return;
  const source = node.textContent;
  const button = parseButtonBlock(source);
  if (!button) return;
  const insert = blockInserter(editor, pos, source, (target) => resolveLinkTarget(getState(), target));
  void clickButton(button, pageId, `${pageId}:${pos}`, buttonLabel(button, t('buttons.untitled')), insert);
}

// a new button block from the slash menu opens its steps straight away, as notion's does
export function openNewButtonBlock(editor: Editor): void {
  const { $from } = editor.state.selection;
  let pos: number | null = null;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type.name === 'codeBlock') pos = $from.before(depth);
  if (pos === null) return;
  const at = pos;
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return;
    const dom = editor.view.nodeDOM(at) as HTMLElement | null;
    const anchor = dom?.querySelector<HTMLElement>('.button-block-edit') ?? dom;
    if (!anchor) return;
    editor.view.dom.dispatchEvent(new CustomEvent('morrow:button-edit', { detail: { pos: at, anchor } }));
  });
}

export function newButtonSource(): string {
  return buttonBlockSource({ label: t('buttons.newButton'), steps: [] });
}

// the steps of a ```button block, changed in a popover next to it and written back into the block as yaml
export function ButtonBlockSettings({
  editor,
  pageId,
  pos,
  anchor,
  onClose,
}: {
  editor: Editor;
  pageId: PageId;
  pos: number;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const state = useWorkspace();
  const node = isButtonBlock(editor, pos);
  const source = node?.textContent ?? '';
  const button = useMemo(() => parseButtonBlock(source), [source]);
  const page = state.pages[pageId];
  // a page that is a row of a database can set its own properties, the database's
  const database = page ? findDatabaseOf(state, page) : null;
  if (!node) return null;
  const save = (next: ButtonDef) => {
    const block = findBlock(editor, pos, source);
    if (!block || editor.isDestroyed) return;
    const text = buttonBlockSource(next);
    const { tr, schema } = editor.state;
    tr.replaceWith(block.pos + 1, block.pos + block.size - 1, schema.text(text));
    editor.view.dispatch(tr);
    onClose();
  };
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={t('buttons.edit')}
      className="db-panel is-wide button-editor-popover"
    >
      <ButtonEditor
        button={button ?? undefined}
        dbId={database?.id ?? ''}
        database={database?.database ?? null}
        block
        labelPlaceholder={t('buttons.untitled')}
        onSave={save}
        onCancel={onClose}
      />
    </Popover>
  );
}
