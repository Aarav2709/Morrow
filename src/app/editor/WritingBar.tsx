// the tools for writing on a phone, in a bar that stays over the keyboard while a page is written in
import type { Editor } from '@tiptap/core';
import { redoDepth, undoDepth } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import { useEditorState } from '@tiptap/react';
import {
  ALargeSmall,
  ArrowDown,
  ArrowUp,
  Bold,
  CaseLower,
  CaseUpper,
  ChevronRight,
  Code,
  Code2,
  Ellipsis,
  Image as ImageIcon,
  Info,
  Italic,
  KeyboardOff,
  LayoutList,
  Link2,
  List,
  ListChecks,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  MessageSquareText,
  Minus,
  Palette,
  Paperclip,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Sigma,
  Sparkles,
  Strikethrough,
  Table,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { attachSelection } from '../assistant/selection';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n';
import { desktop, isMobile } from '../platform/desktop';
import { setPreferences, usePreferences } from '../platform/preferences';
import { openDialog } from '../ui';
import { moveBlock } from './BlockHandle';
import type { BlockMenuRequest } from './BlockHandle';
import { askForComment } from './Comments';
import {
  AlignPanel,
  changeCase,
  clearFormatting,
  ColorPanel,
  currentKind,
  HeadingPanel,
  LinkInput,
  selectionBlocks,
  ToolButton,
  toEquation,
  turnBlocks,
  useMarks,
} from './EditorMenus';
import { insertStored } from './Media';
import { runSlashItem } from './SlashCommand';
import { insertTable, insertTask } from './inserts';
import { insertBlock } from './TextMenu';
import type { TurnTarget } from './turnInto';

type Panel = 'words' | 'colours' | 'link' | 'insert' | 'blocks';

// what the cursor's block can be made, named the way the list of blocks names them
const TURNS: Array<[string, LucideIcon, TurnTarget]> = [
  ['bullet', List, { kind: 'bulletList' }],
  ['ordered', ListOrdered, { kind: 'orderedList' }],
  ['task', ListChecks, { kind: 'taskList' }],
  ['quote', Quote, { kind: 'blockquote' }],
  ['callout', Info, { kind: 'callout' }],
  ['toggle', ChevronRight, { kind: 'toggle' }],
  ['code', Code2, { kind: 'codeBlock' }],
];
const INSERTS: Array<[string, LucideIcon]> = [
  ['divider', Minus],
  ['table', Table],
  ['math', Sigma],
];
// what the Insert panel offers straight away on a phone, named the way the slash menu names them
const INSERT_OPTIONS: Array<[string, LucideIcon]> = [
  ['task', ListChecks],
  ['table', Table],
  ['toggle', ChevronRight],
  ['callout', Info],
  ['divider', Minus],
  ['math', Sigma],
  ['image', ImageIcon],
  ['code', Code2],
];
const nameOf = (id: string) => t(`slash.items.${id}.title` as TranslationKey);

// whether the page or a field of its bar has the focus. a page shown in this one has a bar of its own
function useWriting(editor: Editor, bar: RefObject<HTMLElement | null>): boolean {
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    let frame = 0;
    // what is tapped next has the focus only once the last one lost it
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        setWriting(
          !editor.isDestroyed &&
            editor.isEditable &&
            (active === editor.view.dom || bar.current?.contains(active) === true),
        );
      });
    };
    look();
    document.addEventListener('focusin', look);
    document.addEventListener('focusout', look);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', look);
      document.removeEventListener('focusout', look);
    };
  }, [editor, bar]);
  return writing;
}

export function WritingBar({
  editor,
  pageId,
  onBlockMenu,
}: {
  editor: Editor;
  pageId?: string;
  onBlockMenu?: (request: BlockMenuRequest) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const writing = useWriting(editor, bar);

  // the bar and the keyboard take room from the page, the line being written stays in view above them
  useEffect(() => {
    const scroller = writing && editor.view.dom.closest('.page-scroll');
    if (!scroller) return;
    let height = Infinity;
    const observer = new ResizeObserver(() => {
      const less = scroller.clientHeight < height;
      height = scroller.clientHeight;
      if (less && !editor.isDestroyed && editor.view.hasFocus()) editor.commands.scrollIntoView();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [editor, writing]);

  // what floats at the bottom of the window stays over it, however tall its panel is
  useEffect(() => {
    const element = bar.current;
    if (!writing || !element) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty('--writing-bar', `${element.offsetHeight}px`),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--writing-bar');
    };
  }, [writing]);

  const view = writing ? editor.view.dom.closest('.view') : null;
  return view
    ? createPortal(
        <div ref={bar} className="writing-bar" role="toolbar" aria-label={t('editor.writingTools')}>
          <Tools editor={editor} pageId={pageId} onBlockMenu={onBlockMenu} />
        </div>,
        view,
      )
    : null;
}

// phones have it unless it is turned off, the bar over picked words is there instead then
export function useHasWritingBar(): boolean {
  return usePreferences().writingBar && isMobile;
}

function Tools({
  editor,
  pageId,
  onBlockMenu,
}: {
  editor: Editor;
  pageId?: string;
  onBlockMenu?: (request: BlockMenuRequest) => void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const { assistant } = usePreferences();
  const marks = useMarks(editor);
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const block = selectionBlocks(e);
      return {
        undo: undoDepth(e.state) > 0,
        redo: redoDepth(e.state) > 0,
        picked: !e.state.selection.empty,
        kind: block ? (currentKind(e, block.pos)?.kind ?? null) : null,
        inTable: e.isActive('table'),
        inCode: e.isActive('codeBlock'),
        up: moveBlock(e.state, undefined, -1),
        down: moveBlock(e.state, undefined, 1),
      };
    },
  });

  // the keys for a link and for a colour, on a phone with a keyboard of its own
  useEffect(() => {
    const dom = editor.view.dom;
    const link = () => setPanel('link');
    const colour = () => setPanel('colours');
    dom.addEventListener('morrow:edit-link', link);
    dom.addEventListener('morrow:colour', colour);
    return () => {
      dom.removeEventListener('morrow:edit-link', link);
      dom.removeEventListener('morrow:colour', colour);
    };
  }, [editor]);

  const toggle = (next: Panel) => setPanel((open) => (open === next ? null : next));
  const insert = (id: string) => {
    const { from } = editor.state.selection;
    runSlashItem(editor, { from, to: from }, id, { createChild: () => null });
  };
  const insertFromPanel = (id: string) => {
    setPanel(null);
    if (id === 'task') insertTask(editor);
    else if (id === 'table') insertTable(editor);
    else insert(id);
  };
  const inPanel = panel === 'words' || panel === 'colours';

  return (
    <>
      {panel === 'link' && <LinkInput editor={editor} onDone={() => setPanel(null)} />}
      {panel === 'colours' && <ColorPanel editor={editor} onDone={() => setPanel('words')} />}
      {panel === 'insert' && (
        <div className="writing-panel">
          <div className="writing-insert">
            {INSERT_OPTIONS.map(([id, Icon]) => (
              <button
                key={id}
                type="button"
                className="writing-insert-button"
                onClick={() => insertFromPanel(id)}
              >
                <Icon aria-hidden="true" />
                <span>{nameOf(id)}</span>
              </button>
            ))}
            <button
              type="button"
              className="writing-insert-button is-wide"
              onClick={() => {
                setPanel(null);
                insertBlock(editor);
              }}
            >
              <Ellipsis aria-hidden="true" />
              <span>{t('editor.allBlocks')}</span>
            </button>
          </div>
        </div>
      )}
      {panel === 'words' && (
        <div className="writing-panel">
          {/* a heading would take the line out of its list, and a table's cells have none */}
          {!now.inTable && !marks.inList && !now.inCode && (
            <div className="writing-group is-wide">
              <HeadingPanel editor={editor} onDone={() => {}} />
            </div>
          )}
          <div className="writing-group">
            <ToolButton
              label={t('editor.bold')}
              icon={Bold}
              active={marks.bold}
              disabled={now.inCode}
              onClick={() => editor.chain().focus().toggleBold().run()}
            />
            <ToolButton
              label={t('editor.italic')}
              icon={Italic}
              active={marks.italic}
              disabled={now.inCode}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            />
            <ToolButton
              label={t('editor.underline')}
              icon={Underline}
              active={marks.underline}
              disabled={now.inCode}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
            />
            <ToolButton
              label={t('editor.strikethrough')}
              icon={Strikethrough}
              active={marks.strike}
              disabled={now.inCode}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            />
            <ToolButton
              label={t('editor.code')}
              icon={Code}
              active={marks.code}
              disabled={now.inCode}
              onClick={() => editor.chain().focus().toggleCode().run()}
            />
          </div>
          <div className="writing-group">
            <ToolButton
              label={t('editor.colour')}
              icon={Palette}
              active={marks.colour}
              disabled={now.inCode}
              onClick={() => setPanel('colours')}
            />
            <ToolButton
              label={t('editor.equation')}
              icon={Sigma}
              disabled={now.inCode}
              onClick={() => toEquation(editor)}
            />
            <ToolButton
              label={t('editor.clearFormatting')}
              icon={RemoveFormatting}
              disabled={now.inCode}
              onClick={() => clearFormatting(editor)}
            />
          </div>
          {!now.inCode && (
            <div className="writing-group">
              <AlignPanel editor={editor} onDone={() => {}} />
            </div>
          )}
          {now.picked && (
            <div className="writing-group">
              <ToolButton
                label={t('editor.uppercase')}
                icon={CaseUpper}
                onClick={() => changeCase(editor, (text) => text.toLocaleUpperCase())}
              />
              <ToolButton
                label={t('editor.lowercase')}
                icon={CaseLower}
                onClick={() => changeCase(editor, (text) => text.toLocaleLowerCase())}
              />
              {pageId && (
                <ToolButton
                  label={t('editor.comments.add')}
                  icon={MessageSquareText}
                  onClick={() => askForComment(editor)}
                />
              )}
              {assistant && (desktop?.assistant || desktop?.acp) && pageId && (
                <ToolButton
                  label={t('editor.askAssistant')}
                  icon={Sparkles}
                  onClick={() => {
                    if (attachSelection(editor, pageId)) setPreferences({ assistantOpen: true });
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}
      {panel === 'blocks' && (
        <div className="writing-panel">
          <div className="writing-group">
            {TURNS.map(([id, icon, target]) => (
              <ToolButton
                key={id}
                label={nameOf(id)}
                icon={icon}
                active={now.kind === target.kind}
                onClick={() => turnLine(editor, now.kind === target.kind ? { kind: 'paragraph' } : target)}
              />
            ))}
          </div>
          <div className="writing-group">
            <ToolButton
              label={t('editor.outdent')}
              icon={ListIndentDecrease}
              disabled={!marks.inList && !now.inCode}
              onClick={() => pressTab(editor, true)}
            />
            <ToolButton
              label={t('editor.indent')}
              icon={ListIndentIncrease}
              disabled={!marks.inList && !now.inCode}
              onClick={() => pressTab(editor, false)}
            />
          </div>
          <div className="writing-group">
            <ToolButton
              label={t('editor.moveUp')}
              icon={ArrowUp}
              disabled={!now.up}
              onClick={() => moveBlock(editor.state, editor.view.dispatch, -1)}
            />
            <ToolButton
              label={t('editor.moveDown')}
              icon={ArrowDown}
              disabled={!now.down}
              onClick={() => moveBlock(editor.state, editor.view.dispatch, 1)}
            />
          </div>
          <div className="writing-group">
            {INSERTS.map(([id, icon]) => (
              <ToolButton key={id} label={nameOf(id)} icon={icon} onClick={() => insert(id)} />
            ))}
            {onBlockMenu && (
              <ToolButton
                label={t('editor.moreOptions')}
                icon={Ellipsis}
                onClick={(event) => {
                  const request = selectionBlocks(editor);
                  if (request) onBlockMenu({ ...request, rect: event.currentTarget.getBoundingClientRect() });
                }}
              />
            )}
          </div>
        </div>
      )}
      <div className="writing-row">
        <ToolButton
          label={t('files.addFiles')}
          icon={Paperclip}
          onClick={() =>
            openDialog({
              kind: 'files',
              many: true,
              ...(pageId ? { pageId } : {}),
              onPick: (files) => insertStored(editor, files),
            })
          }
        />
        <ToolButton
          label={t('editor.insert')}
          icon={Plus}
          active={panel === 'insert'}
          onClick={() => toggle('insert')}
        />
        {/* picked words are made a link, and one that is there is changed. anywhere else it is a link to a page */}
        <ToolButton
          label={t(now.picked || marks.link ? 'editor.link' : 'slash.items.link.title')}
          icon={Link2}
          active={marks.link || panel === 'link'}
          disabled={now.inCode}
          onClick={() => (now.picked || marks.link ? toggle('link') : insert('link'))}
        />
        <ToolButton
          label={t('toasts.undo')}
          icon={Undo2}
          disabled={!now.undo}
          onClick={() => editor.chain().focus().undo().run()}
        />
        <ToolButton
          label={t('canvas.redo')}
          icon={Redo2}
          disabled={!now.redo}
          onClick={() => editor.chain().focus().redo().run()}
        />
        <ToolButton
          label={t('editor.format')}
          icon={ALargeSmall}
          active={inPanel}
          onClick={() => setPanel(inPanel ? null : 'words')}
        />
        <ToolButton
          label={t('editor.blockTools')}
          icon={LayoutList}
          active={panel === 'blocks'}
          onClick={() => toggle('blocks')}
        />
        <span className="toolbar-divider" />
        {panel ? (
          <ToolButton label={t('common.close')} icon={X} onClick={() => setPanel(null)} />
        ) : (
          <ToolButton
            label={t('editor.hideKeyboard')}
            icon={KeyboardOff}
            onClick={() => editor.commands.blur()}
          />
        )}
      </div>
    </>
  );
}

// makes the lines with the cursor something else, and leaves the cursor at the letter it was at
export function turnLine(editor: Editor, target: TurnTarget): void {
  const block = selectionBlocks(editor);
  const node = block && editor.state.doc.nodeAt(block.pos);
  if (!block || !node) return;
  const { $from, $to } = editor.state.selection;
  const [from, to] = [$from.parentOffset, $from.sameParent($to) ? $to.parentOffset : $from.parentOffset];
  turnBlocks(editor, [block.range ?? { from: block.pos, to: block.pos + node.nodeSize }], target);
  const { $from: line } = editor.state.selection;
  if (!line.parent.isTextblock) return;
  const at = (offset: number) => line.start() + Math.min(offset, line.parent.content.size);
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(from), at(to))).scrollIntoView(),
  );
}

// what the tab key does on the page, for a keyboard that has none
export function pressTab(editor: Editor, shiftKey: boolean): void {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
  editor.view.someProp('handleKeyDown', (handle) => handle(editor.view, event) || undefined);
}
