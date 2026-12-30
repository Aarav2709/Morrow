import type { Editor } from '@tiptap/core';
import { findParentNode, getMarkRange } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { useEditorState } from '@tiptap/react';
import type { BubbleMenuProps } from '@tiptap/react/menus';
import {
  ArrowDown,
  AlignCenter,
  AlignLeft,
  Crop,
  AlignJustify,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  ChevronRight,
  Columns3,
  Code,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Ellipsis,
  Heading,
  Heading1,
  RemoveFormatting,
  Sigma,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  ImageIcon,
  Info,
  Italic,
  Link2,
  Link2Off,
  ImageUp,
  Accessibility,
  PanelTop,
  List,
  ListChecks,
  ListOrdered,
  Palette,
  Pencil,
  Pilcrow,
  Quote,
  RefreshCw,
  Smile,
  Square,
  MessageSquareText,
  Strikethrough,
  Table,
  Trash2,
  Type,
  Underline,
  CaseLower,
  CaseUpper,
  Sparkles,
} from 'lucide-react';
import { ListLettered } from './icons';
import { TEXT_ALIGNS } from './extensions';
import type { TextAlign } from './extensions';
import { columnAt, moveColumn, removeAll } from './ColumnGrip';
import { columnShares, setColumnShares } from './ColumnResize';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { writtenAlt } from '../../core/files';
import { pageIdFromHref } from '../../core/links';
import { COLORS } from '../../core/model';
import type { ColorName } from '../../core/model';
import { shortcutOf, withKeys } from '../shortcuts';
import { Menu } from '../components/Menu';
import { menuGroup } from '../components/menuGroup';
import { colourSwatch } from '../components/TagColorMenu';
import { t } from '../i18n';
import type { MenuEntry } from '../components/Menu';
import { copyImageFile, downloadFile } from '../platform/attachments';
import { copyText, desktop, isMac, openExternal } from '../platform/desktop';
import { attachSelection } from '../assistant/selection';
import { pickFiles } from '../platform/files';
import { foldSection } from './foldSection';
import { replacePicture } from './Media';
import { insertTable } from './inserts';
import { PageBar } from './PageBar';
import { getPreferences, setPreferences, usePreferences } from '../platform/preferences';
import { activeRoute, openPage } from '../router';
import { moveBlock, selectedTextBlocks } from './BlockHandle';
import { askForComment } from './Comments';
import { editMathNear } from './Extras';
import type { BlockMenuRequest } from './BlockHandle';
import { clearBlockSelection } from './BlockSelect';
import { selectedBlocks } from './BlocksSelection';
import { turnListItem, turnWrapped } from './turnInto';
import type { TurnTarget } from './turnInto';
import { blocksOf, blockStarts, replaceBlocks, standalone } from './wholeBlocks';
import type { BlockRange } from './wholeBlocks';
import { openDialog, toast } from '../ui';
import { getSession } from '../workspace';
import { colorLabel } from '../i18n/labels';

export function ToolButton({
  label,
  icon: Icon,
  active,
  disabled,
  onClick,
  command,
}: {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  // the command of its keys, see shortcuts.ts
  command?: string;
}) {
  return (
    <button
      type="button"
      className={`tool-button${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      title={command ? withKeys(label, command) : label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <Icon size={16} strokeWidth={2} />
    </button>
  );
}

// a file or folder on the computer: ./ and ../ from the page's own folder, ~/ from the home folder, a full
// path or a file:// address. a path like Reading/paper.pdf, whose first folder has no dot in it the way a
// web address would, is one too
const LOCAL_HREF = /^(file:|\.{1,2}[/\\]|~[/\\]|\/|[a-z]:[/\\]|[^./\\:#?]+[/\\])/i;

export function normalizeHref(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (LOCAL_HREF.test(value)) return value;
  if (/^(https?:|mailto:|#\/page\/)/i.test(value)) return value;
  if (/^[\w.-]+@[\w.-]+\.\w+$/.test(value)) return `mailto:${value}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return `https://${value}`;
}

export function openHref(href: string): void {
  const pageId = pageIdFromHref(href);
  if (pageId) openPage(pageId);
  else if (LOCAL_HREF.test(href)) void openLocal(href);
  else openExternal(href);
}

async function openLocal(href: string): Promise<void> {
  const route = activeRoute();
  const pagePath = route.name === 'page' ? getSession().pathOf(route.id) : null;
  const opened = await (desktop?.vault?.openLink?.(href, pagePath) ?? Promise.resolve(false)).catch(
    () => false,
  );
  if (!opened) toast(t('editor.fileNotFound', { path: href }), { tone: 'error' });
}

export function LinkInput({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const [value, setValue] = useState(() => String(editor.getAttributes('link').href ?? ''));
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const apply = () => {
    if (!value.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      onDone();
      return;
    }
    const href = normalizeHref(value);
    if (!href) {
      setError(true);
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    onDone();
  };
  return (
    <form
      className="link-form"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <input
        ref={inputRef}
        className={`link-input${error ? ' is-invalid' : ''}`}
        placeholder={t('editor.linkPlaceholder')}
        aria-label={t('editor.linkAddressAria')}
        aria-invalid={error}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setError(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            editor.commands.focus();
            onDone();
          }
        }}
      />
      <button type="submit" className="link-apply">
        {t('editor.apply')}
      </button>
    </form>
  );
}

// a word picked by a right click belongs to the system's menu, with its spelling suggestions, so the
// formatting bar stays away until the next left click or key
const rightClicked = new WeakSet<Editor>();
export function noteMouseButton(editor: Editor, event: MouseEvent | KeyboardEvent): void {
  if (event instanceof MouseEvent && (event.button === 2 || (isMac && event.ctrlKey)))
    rightClicked.add(editor);
  else rightClicked.delete(editor);
}
export const wasRightClicked = (editor: Editor): boolean => rightClicked.has(editor);

// the bar over the picked words after all, open on one of its panels, for the menu of a right click
export function showFormattingFor(editor: Editor, panel: 'morrow:edit-link' | 'morrow:colour'): void {
  rightClicked.delete(editor);
  dismissedFormatting.delete(editor);
  editor.view.focus();
  editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('formattingMenu', 'show'));
  editor.view.dom.dispatchEvent(new Event(panel));
}

// bubble menu props must keep their identity, new objects make tiptap dispatch and rerender in a loop
// words whose bar was put away with escape keep it away until something else is picked
const dismissedFormatting = new WeakMap<Editor, string>();
const showFormatting: BubbleMenuProps['shouldShow'] = ({ editor, state, from, to }) => {
  if (!editor.isEditable || from === to || state.selection instanceof NodeSelection) return false;
  if (rightClicked.has(editor)) return false;
  const dismissed = dismissedFormatting.get(editor);
  if (dismissed === `${from}:${to}`) return false;
  if (dismissed !== undefined) dismissedFormatting.delete(editor);
  // picked blocks have the block menu instead
  return !editor.isActive('codeBlock') && !selectedBlocks(state).length;
};
// a link whose card was used, opened, copied or edited, keeps it closed until the cursor leaves the link
const dismissedLinks = new WeakMap<Editor, number>();
function linkStart(editor: Editor): number | null {
  const type = editor.schema.marks.link;
  if (!type) return null;
  return getMarkRange(editor.state.selection.$from, type)?.from ?? null;
}
function dismissLink(editor: Editor): void {
  const start = linkStart(editor);
  if (start === null) return;
  dismissedLinks.set(editor, start);
  // the menu only looks again when the page or the cursor changed, so it is told to hide
  editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('linkMenu', 'hide'));
}
// escape puts the bar over picked words or a link's card away, and leaves the words picked. true when
// there was one to put away, so escape does nothing else then
function dismissWithEscape(editor: Editor, formattingShown: boolean): boolean {
  const { from, to } = editor.state.selection;
  if (formattingShown && from !== to) {
    dismissedFormatting.set(editor, `${from}:${to}`);
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false).setMeta('formattingMenu', 'hide'));
    return true;
  }
  const start = from === to && editor.isActive('link') ? linkStart(editor) : null;
  if (start === null || dismissedLinks.get(editor) === start) return false;
  dismissLink(editor);
  return true;
}
const showLink: BubbleMenuProps['shouldShow'] = ({ editor, view, from, to }) => {
  // the menu of a right click has everything the card does
  if (rightClicked.has(editor)) return false;
  const start = from === to && editor.isActive('link') ? linkStart(editor) : null;
  const dismissed = dismissedLinks.get(editor);
  if (dismissed !== undefined && dismissed !== start) dismissedLinks.delete(editor);
  return start !== null && dismissed !== start && view.hasFocus();
};
// cells picked across a table keep its bar, for merging them
const showTable: BubbleMenuProps['shouldShow'] = ({ editor, state, from, to }) =>
  editor.isEditable && (from === to || state.selection instanceof CellSelection) && editor.isActive('table');
const TABLE_OPTIONS = { placement: 'top-start', offset: 8, flip: false, shift: { padding: 8 } } as const;

export function useMarks(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      strike: current.isActive('strike'),
      code: current.isActive('code'),
      highlight: current.isActive('highlight'),
      colour: current.isActive('textColor') || current.isActive('highlight'),
      link: current.isActive('link'),
      heading: headingLevel(current) !== null,
      align: textAlignAt(current),
      // words in a list's items, a heading there would take the line out of its list
      inList: current.isActive('listItem') || current.isActive('taskItem'),
      href: String(current.getAttributes('link').href ?? ''),
    }),
  });
}

// the nine colours for text and for highlighting, the same set notion, affine and select options use
// escape in a panel of the bar goes back to the bar, a second one puts the bar away
function escapeTo(event: React.KeyboardEvent, back: () => void): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  back();
}

export function ColorPanel({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const current = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      text: (e.getAttributes('textColor').color as ColorName | undefined) ?? null,
      bg: e.isActive('highlight')
        ? ((e.getAttributes('highlight').color as ColorName | undefined) ?? 'yellow')
        : null,
    }),
  });
  // a colour is picked, then the menu goes back to bold, italic and the rest for the same words
  const pick = (kind: 'text' | 'bg', color: ColorName | null) => {
    if (color) setPreferences({ lastColor: { kind, color } });
    if (kind === 'text') editor.chain().focus().setTextColor(color).run();
    else editor.chain().focus().setHighlightColor(color).run();
    onDone();
  };
  const row = (kind: 'text' | 'bg') => (
    <div
      className="color-row"
      role="group"
      aria-label={kind === 'text' ? t('editor.textColour') : t('editor.highlight')}
    >
      <button
        type="button"
        className={`color-dot default${(kind === 'text' ? current.text : current.bg) === null ? ' is-active' : ''}`}
        title={kind === 'text' ? t('editor.defaultTextColor') : t('editor.noHighlight')}
        aria-label={kind === 'text' ? t('editor.defaultTextColor') : t('editor.noHighlight')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => pick(kind, null)}
      >
        {kind === 'text' ? 'A' : ''}
      </button>
      {COLORS.map((color) => (
        <button
          key={color}
          type="button"
          className={`color-dot ${kind}-${color}${(kind === 'text' ? current.text : current.bg) === color ? ' is-active' : ''}`}
          title={
            kind === 'bg' ? t('editor.colourHighlight', { colour: colorLabel(color) }) : colorLabel(color)
          }
          aria-label={
            kind === 'bg'
              ? t('editor.colourHighlight', { colour: colorLabel(color) })
              : t('editor.colourText', { colour: colorLabel(color) })
          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(kind, color)}
        >
          {kind === 'text' ? 'A' : ''}
        </button>
      ))}
    </div>
  );
  return (
    <div className="color-panel" onKeyDown={(event) => escapeTo(event, onDone)}>
      <span className="color-panel-label">{t('slash.items.text.title')}</span>
      {row('text')}
      <span className="color-panel-label">{t('editor.highlight')}</span>
      {row('bg')}
    </div>
  );
}

// the picked words in capitals or small letters, keeping their formatting. each run of text is changed on
// its own so bold, links and colours stay where they were
// a heading from the toolbar. in a toggle's title the level goes on the title, which makes a toggle heading
export function setHeading(editor: Editor, level: 1 | 2 | 3 | 4 | 5 | 6): void {
  const { $from } = editor.state.selection;
  if ($from.parent.type.name === 'detailsSummary') {
    const same = $from.parent.attrs.level === level;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup($from.before(), undefined, {
        ...$from.parent.attrs,
        level: same ? null : level,
      }),
    );
    editor.commands.focus();
    return;
  }
  editor.chain().focus().toggleHeading({ level }).run();
}

const headingLevel = (editor: Editor): number | null => {
  const { $from } = editor.state.selection;
  if ($from.parent.type.name === 'detailsSummary') return Number($from.parent.attrs.level) || null;
  return $from.parent.type.name === 'heading' ? Number($from.parent.attrs.level) : null;
};

export function changeCase(editor: Editor, change: (text: string) => string): void {
  const { selection } = editor.state;
  const { tr } = editor.state;
  // cells picked across a table are a range each, all of them change, not only the first
  for (const range of selection.ranges) {
    const from = range.$from.pos;
    const to = range.$to.pos;
    editor.state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText || !node.text) return;
      const start = Math.max(from, pos);
      const end = Math.min(to, pos + node.nodeSize);
      const text = node.text.slice(start - pos, end - pos);
      const changed = change(text);
      // a letter that grows into two, like ß into SS, would move what follows, so those keep their case
      if (changed !== text && changed.length === text.length) tr.insertText(changed, start, end);
    });
  }
  if (!tr.docChanged) return;
  // text keeps its length, so the same selection still fits, cells and all
  tr.setSelection(selection.map(tr.doc, tr.mapping));
  editor.view.dispatch(tr);
  editor.commands.focus();
}

export function FormattingMenu({
  editor,
  pageId,
  onBlockMenu,
}: {
  editor: Editor;
  pageId?: string;
  onBlockMenu?: (request: BlockMenuRequest) => void;
}) {
  const [editingLink, setEditingLink] = useState(false);
  const [coloring, setColoring] = useState(false);
  const [headings, setHeadings] = useState(false);
  const [aligning, setAligning] = useState(false);
  const marks = useMarks(editor);
  const { assistant } = usePreferences();
  const shown = useRef(false);
  const [options] = useState(
    () =>
      ({
        placement: 'top',
        offset: 8,
        flip: true,
        shift: { padding: 8 },
        onShow: () => {
          shown.current = true;
        },
        onHide: () => {
          shown.current = false;
          setEditingLink(false);
          setColoring(false);
          setHeadings(false);
          setAligning(false);
        },
      }) as const,
  );

  // words picked and then deleted or typed over leave nothing to format. the bar waits a moment before it
  // looks again after a change, and could stay over the empty space, so it is told to hide right away
  useEffect(() => {
    const hide = ({ transaction }: { transaction: Transaction }) => {
      if (!shown.current || !transaction.docChanged || !editor.state.selection.empty) return;
      queueMicrotask(() => {
        if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('formattingMenu', 'hide'));
      });
    };
    editor.on('transaction', hide);
    return () => {
      editor.off('transaction', hide);
    };
  }, [editor]);

  // escape in the page puts the bar or a link's card away before it does anything else, such as picking
  // the block. it is caught before the editor's own keys, which skip a key already handled
  useEffect(() => {
    const dom = editor.view.dom;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (dismissWithEscape(editor, shown.current)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    dom.addEventListener('keydown', onKey, true);
    return () => dom.removeEventListener('keydown', onKey, true);
  }, [editor]);

  useEffect(() => {
    // capture the node now, the editor can be destroyed before this cleanup runs
    const dom = editor.view.dom;
    const open = () => setEditingLink(true);
    const colour = () => setColoring(true);
    dom.addEventListener('morrow:edit-link', open);
    dom.addEventListener('morrow:colour', colour);
    return () => {
      dom.removeEventListener('morrow:edit-link', open);
      dom.removeEventListener('morrow:colour', colour);
    };
  }, [editor]);

  // headings make no sense inside a table's cells, so the button is left out there
  const inTable = useEditorState({ editor, selector: ({ editor: e }) => e.isActive('table') });

  return (
    <PageBar editor={editor} pluginKey="formattingMenu" options={options} shouldShow={showFormatting}>
      <div
        className="toolbar popover"
        role="toolbar"
        aria-label={t('editor.formattingAria')}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          dismissWithEscape(editor, true);
          editor.commands.focus();
        }}
      >
        {editingLink ? (
          <LinkInput editor={editor} onDone={() => setEditingLink(false)} />
        ) : coloring ? (
          <ColorPanel editor={editor} onDone={() => setColoring(false)} />
        ) : headings ? (
          <HeadingPanel editor={editor} onDone={() => setHeadings(false)} />
        ) : aligning ? (
          <AlignPanel editor={editor} onDone={() => setAligning(false)} />
        ) : (
          <>
            <ToolButton
              label={t('editor.colour')}
              icon={Palette}
              active={marks.colour}
              onClick={() => setColoring(true)}
            />
            <span className="toolbar-divider" />
            <ToolButton
              label={t('editor.bold')}
              icon={Bold}
              command="write.bold"
              active={marks.bold}
              onClick={() => editor.chain().focus().toggleBold().run()}
            />
            <ToolButton
              label={t('editor.italic')}
              icon={Italic}
              command="write.italic"
              active={marks.italic}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            />
            <ToolButton
              label={t('editor.underline')}
              icon={Underline}
              command="write.underline"
              active={marks.underline}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
            />
            <ToolButton
              label={t('editor.strikethrough')}
              icon={Strikethrough}
              command="write.strike"
              active={marks.strike}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            />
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
            <span className="toolbar-divider" />
            <ToolButton
              label={t('editor.link')}
              icon={Link2}
              command="write.link"
              active={marks.link}
              onClick={() => setEditingLink(true)}
            />
            <ToolButton
              label={t('editor.code')}
              icon={Code}
              command="write.code"
              active={marks.code}
              onClick={() => editor.chain().focus().toggleCode().run()}
            />
            <ToolButton label={t('editor.equation')} icon={Sigma} onClick={() => toEquation(editor)} />
            {!inTable && !marks.inList && (
              <ToolButton
                label={t('editor.heading')}
                icon={Heading}
                active={marks.heading}
                onClick={() => setHeadings(true)}
              />
            )}
            <ToolButton
              label={t('editor.alignText')}
              icon={ALIGN_ICONS[marks.align ?? 'left']}
              active={marks.align !== null && marks.align !== 'left'}
              onClick={() => setAligning(true)}
            />
            <ToolButton
              label={t('editor.clearFormatting')}
              icon={RemoveFormatting}
              onClick={() => clearFormatting(editor)}
            />
            {/* comments, the assistant and more options sit together at the end, past one divider */}
            {(pageId || onBlockMenu) && <span className="toolbar-divider" />}
            {pageId && (
              <ToolButton
                label={t('editor.comments.add')}
                icon={MessageSquareText}
                command="write.comment"
                onClick={() => askForComment(editor)}
              />
            )}
            {/* only while the assistant is turned on, a workspace without it shows no trace of it */}
            {assistant && (desktop?.assistant || desktop?.acp) && pageId && (
              <ToolButton
                label={t('editor.askAssistant')}
                icon={Sparkles}
                onClick={() => {
                  // the highlighted words go to the assistant, which changes only those
                  if (attachSelection(editor, pageId)) setPreferences({ assistantOpen: true });
                }}
              />
            )}
            {onBlockMenu && (
              <ToolButton
                label={t('editor.moreOptions')}
                icon={Ellipsis}
                onClick={(event) => {
                  const request = selectionBlocks(editor);
                  if (!request) return;
                  onBlockMenu({ ...request, rect: event.currentTarget.getBoundingClientRect() });
                  // the turn into menu takes the bar's place rather than opening on top of it
                  editor.view.dispatch(editor.state.tr.setMeta('formattingMenu', 'hide'));
                }}
              />
            )}
          </>
        )}
      </div>
    </PageBar>
  );
}

// the six heading levels from the toolbar, with text to take a heading back to a line
export function HeadingPanel({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const level = useEditorState({ editor, selector: ({ editor: e }) => headingLevel(e) });
  const icons = [Heading1, Heading2, Heading3, Heading4, Heading5, Heading6] as const;
  return (
    <div className="heading-panel" onKeyDown={(event) => escapeTo(event, onDone)}>
      <ToolButton
        label={t('slash.items.text.title')}
        icon={Pilcrow}
        active={level === null}
        onClick={() => {
          if (level !== null) setHeading(editor, level as 1 | 2 | 3 | 4 | 5 | 6);
          onDone();
        }}
      />
      {icons.map((icon, index) => {
        const value = (index + 1) as 1 | 2 | 3 | 4 | 5 | 6;
        return (
          <ToolButton
            key={value}
            label={t(`slash.items.h${value}.title`)}
            icon={icon}
            active={level === value}
            onClick={() => {
              if (level !== value) setHeading(editor, value);
              onDone();
            }}
          />
        );
      })}
    </div>
  );
}

// a comment is not a way the words look, it stays on them
export function clearFormatting(editor: Editor): void {
  const { tr, selection, schema } = editor.state;
  for (const { $from, $to } of selection.ranges)
    for (const type of Object.values(schema.marks))
      if (type.name !== 'comment') tr.removeMark($from.pos, $to.pos, type);
  editor.view.dispatch(tr);
  editor.commands.focus();
}

// the picked words become an inline equation written in latex, then it opens for editing
export function toEquation(editor: Editor): void {
  const { from, to, empty } = editor.state.selection;
  const math = editor.schema.nodes.inlineMath;
  if (!math) return;
  const latex = empty ? '' : editor.state.doc.textBetween(from, to, ' ').trim();
  editor.chain().focus().insertContentAt({ from, to }, { type: 'inlineMath', attrs: { latex } }).run();
  editMathNear(editor, from);
}

// the blocks the selected words are in, for the turn into menu the toolbar opens
export function selectionBlocks(editor: Editor): Omit<BlockMenuRequest, 'rect'> | null {
  const { $from } = editor.state.selection;
  if ($from.depth < 1) return null;
  // words across several items or lines turn them all
  const range = selectedTextBlocks(editor.state);
  if (range) return { pos: range.from, range };
  // the innermost item of a list, or block directly in a column, a toggle or the page
  for (let depth = $from.depth; depth > 0; depth--) {
    if (['listItem', 'taskItem'].includes($from.node(depth).type.name)) return { pos: $from.before(depth) };
    if (['doc', 'column', 'detailsContent'].includes($from.node(depth - 1).type.name))
      return { pos: $from.before(depth) };
  }
  return { pos: $from.before(1) };
}

export function LinkMenu({ editor }: { editor: Editor }) {
  const [editing, setEditing] = useState(false);
  const { href } = useMarks(editor);
  const [options] = useState(
    () => ({ placement: 'bottom-start', offset: 6, flip: true, onHide: () => setEditing(false) }) as const,
  );
  return (
    <PageBar editor={editor} pluginKey="linkMenu" options={options} shouldShow={showLink}>
      <div
        className="toolbar popover link-popover"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          dismissLink(editor);
          editor.commands.focus();
        }}
      >
        {editing ? (
          <LinkInput
            editor={editor}
            onDone={() => {
              setEditing(false);
              dismissLink(editor);
            }}
          />
        ) : (
          <>
            <button
              type="button"
              className="link-preview"
              title={href}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                dismissLink(editor);
                openHref(href);
              }}
            >
              {href.replace(/^https?:\/\//, '').replace(/^#\/page\/.*/, t('editor.morrowPage'))}
            </button>
            <ToolButton
              label={t('editor.openLink')}
              icon={ExternalLink}
              onClick={() => {
                dismissLink(editor);
                openHref(href);
              }}
            />
            <ToolButton
              label={t('editor.copyLink')}
              icon={Copy}
              onClick={() => {
                dismissLink(editor);
                void copyText(href).then((copied) =>
                  copied
                    ? toast(t('editor.linkCopied'), { durationMs: 2000 })
                    : toast(t('editor.couldNotCopy'), { tone: 'error' }),
                );
              }}
            />
            <ToolButton label={t('editor.editLink')} icon={Pencil} onClick={() => setEditing(true)} />
            <ToolButton
              label={t('editor.removeLink')}
              icon={Link2Off}
              onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}
            />
          </>
        )}
      </div>
    </PageBar>
  );
}

function tableAround(editor: Editor): DOMRect | null {
  const table = findParentNode((node) => node.type.name === 'table')(editor.state.selection);
  const dom = table ? (editor.view.nodeDOM(table.pos) as HTMLElement | null) : null;
  return dom?.getBoundingClientRect() ?? null;
}

export function TableMenu({ editor }: { editor: Editor }) {
  const cells = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ merge: e.can().mergeCells(), split: e.can().splitCell() }),
  });
  return (
    <PageBar
      editor={editor}
      pluginKey="tableMenu"
      options={TABLE_OPTIONS}
      around={tableAround}
      shouldShow={showTable}
    >
      <div className="toolbar popover table-toolbar" role="toolbar" aria-label={t('slash.items.table.title')}>
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().addRowAfter().run()}
        >
          {t('editor.addRow')}
        </button>
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().addColumnAfter().run()}
        >
          {t('editor.addColumn')}
        </button>
        <span className="toolbar-divider" />
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().deleteRow().run()}
        >
          {t('editor.deleteRow')}
        </button>
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().deleteColumn().run()}
        >
          {t('editor.deleteColumn')}
        </button>
        <span className="toolbar-divider" />
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeaderRow().run()}
        >
          {t('editor.headerRow')}
        </button>
        <button
          type="button"
          className="text-tool"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
        >
          {t('editor.headerColumn')}
        </button>
        {(cells.merge || cells.split) && <span className="toolbar-divider" />}
        {cells.merge && (
          <button
            type="button"
            className="text-tool"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().mergeCells().run()}
          >
            {t('editor.mergeCells')}
          </button>
        )}
        {cells.split && (
          <button
            type="button"
            className="text-tool"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().splitCell().run()}
          >
            {t('editor.splitCell')}
          </button>
        )}
        <button
          type="button"
          className="text-tool is-danger"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().deleteTable().run()}
        >
          {t('editor.deleteTable')}
        </button>
      </div>
    </PageBar>
  );
}

// ids given to blocks this session by copying a link to them. they stay while the link is on its way to
// being pasted, ids nothing links to are dropped as the page is saved
const copiedBlockIds = new Set<string>();
export const isCopiedBlockId = (id: string) => copiedBlockIds.has(id);

// a block without its ^id, for a copy of it
export function withoutBlockIds(node: PmNode): PmNode {
  const strip = (current: PmNode): PmNode => {
    const children: PmNode[] = [];
    current.forEach((child) => children.push(strip(child)));
    const attrs = current.attrs.blockId ? { ...current.attrs, blockId: null } : current.attrs;
    return current.isText ? current : current.type.create(attrs, children, current.marks);
  };
  return strip(node);
}

// a short id for a block, only needs to be unique within its page
function newBlockId(): string {
  return Math.random().toString(36).slice(2, 8);
}

// copies a [[link]] to one block: a heading by its text, anything else by a ^id written after it,
// the same way obsidian links blocks, so the link works in both apps
function copyBlockLink(editor: Editor, pos: number, pageTitle: string, synced = false): void {
  const block = editor.state.doc.nodeAt(pos);
  if (!block) return;
  let anchor: string;
  if (block.type.name === 'heading') anchor = block.textContent.trim();
  else {
    // a list item's id belongs to its first paragraph
    const at = block.type.name === 'listItem' || block.type.name === 'taskItem' ? pos + 1 : pos;
    const target = editor.state.doc.nodeAt(at);
    if (!target || !holdsId(target)) return;
    let id = typeof target.attrs.blockId === 'string' ? target.attrs.blockId : '';
    if (!id) {
      id = newBlockId();
      copiedBlockIds.add(id);
      editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...target.attrs, blockId: id }));
    }
    anchor = `^${id}`;
  }
  // a synced block is the same link shown in full, ![[Page#^id]], which obsidian also shows
  const link = `${synced ? '!' : ''}[[${pageTitle.replace(/[[\]|#^]/g, ' ').trim()}#${anchor}]]`;
  void copyText(link).then((copied) =>
    copied
      ? toast(synced ? t('editor.synced.copied') : t('editor.blockLinkCopied'))
      : toast(t('editor.couldNotCopy'), { tone: 'error' }),
  );
}

// what a ^id can be written after: a line with words in it, a picture or a file
function holdsId(node: PmNode): boolean {
  if (node.type.name === 'image') return !!(node.attrs.fileId || node.attrs.src);
  if (node.type.name === 'fileAttachment') return !!node.attrs.fileId;
  return node.type.name === 'paragraph' && node.textContent.trim() !== '';
}

// blocks that can be linked to on their own
function linkable(editor: Editor, pos: number): boolean {
  const block = editor.state.doc.nodeAt(pos);
  if (!block) return false;
  if (block.type.name === 'heading') return block.textContent.trim() !== '';
  if (block.type.name === 'listItem' || block.type.name === 'taskItem')
    return !!block.firstChild && holdsId(block.firstChild);
  return holdsId(block);
}

// blocks the handle menu can turn into something else: lines of text, single list items, quotes and toggles
const TURNABLE = new Set(['listItem', 'taskItem', 'blockquote', 'callout', 'details']);
function turnable(editor: Editor, pos: number): boolean {
  const node = editor.state.doc.nodeAt(pos);
  return !!node && (node.isTextblock || TURNABLE.has(node.type.name));
}

// the first place to type inside the block at pos
function firstTextPosition(editor: Editor, pos: number): number | null {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return null;
  if (node.isTextblock) return pos + 1;
  let found: number | null = null;
  node.descendants((child, offset) => {
    if (found !== null) return false;
    if (child.isTextblock) found = pos + 1 + offset + 1;
    return found === null;
  });
  return found;
}

// turns one block into another the way notion does: the block is first taken out of its list or quote, so a
// single list item changes on its own and a line inside a toggle stays in the toggle. a toggle takes in the
// blocks under it no further than the next one that turned along with it
export function turnInto(editor: Editor, pos: number, target: TurnTarget, next?: PmNode | null): void {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return;
  // a whole block goes into the first column as it is, whatever it was
  if (target.kind === 'columns') {
    intoColumns(editor, [{ from: pos, to: pos + node.nodeSize }], target.count);
    return;
  }
  if (turnListItem(editor, pos, target) || turnWrapped(editor, pos, target)) return;
  if (node.type.name === 'details' && target.kind === 'toggle') {
    // a toggle stays a toggle with what it folds inside it, only its title's level changes
    const summary = node.firstChild;
    if (summary?.type.name !== 'detailsSummary') return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(pos + 1, undefined, { ...summary.attrs, level: target.level ?? null }),
    );
    editor.commands.focus();
    return;
  }
  if (node.type.name === 'details') {
    // a toggle opens up into its title as a line followed by what was folded inside it
    const summary = firstTextPosition(editor, pos);
    if (summary === null) return;
    const folded = node.lastChild;
    const empty =
      folded?.childCount === 1 && folded.firstChild!.isTextblock && !folded.firstChild!.content.size;
    editor.chain().setTextSelection(summary).unsetDetails().run();
    // nothing was folded inside, so its empty line goes with it
    const title = editor.state.doc.nodeAt(pos);
    if (empty && title) {
      const after = pos + title.nodeSize;
      const line = editor.state.doc.nodeAt(after);
      if (line) editor.commands.deleteRange({ from: after, to: after + line.nodeSize });
    }
  }
  const at = firstTextPosition(editor, pos);
  if (at === null) return;
  const chain = editor.chain().focus().setTextSelection(at).clearNodes();
  switch (target.kind) {
    case 'paragraph':
      chain.run();
      return;
    case 'heading':
      chain.setHeading({ level: target.level }).run();
      return;
    case 'bulletList':
      chain.toggleBulletList().run();
      return;
    case 'orderedList':
      chain.toggleOrderedList().run();
      return;
    case 'letteredList':
      chain.toggleOrderedList().updateAttributes('orderedList', { type: 'a' }).run();
      return;
    case 'callout':
      chain.setCallout().run();
      return;
    case 'equation': {
      // the line's words become the equation's latex, then it opens for editing
      chain
        .command(({ tr, state }) => {
          const { $from } = tr.selection;
          const math = state.schema.nodes.blockMath;
          if (!math || !$from.parent.isTextblock) return false;
          const latex = $from.parent.textContent.trim();
          tr.replaceWith($from.before(), $from.after(), math.create({ latex }));
          return true;
        })
        .run();
      editMathNear(editor, pos);
      return;
    }
    case 'taskList':
      chain.toggleTaskList().run();
      return;
    case 'blockquote':
      chain.setBlockquote().run();
      return;
    case 'codeBlock':
      chain.setCodeBlock().run();
      return;
    case 'toggle':
      // the line becomes the toggle's title, with an empty line folded under it
      chain
        .command(({ tr, state }) => {
          const { $from } = tr.selection;
          const line = $from.parent;
          if (!line.isTextblock || line.type.name === 'codeBlock') return false;
          const { details, detailsSummary, detailsContent, paragraph } = state.schema.nodes;
          if (!details || !detailsSummary || !detailsContent || !paragraph) return false;
          const start = $from.before();
          const toggle = details.create({ open: true }, [
            detailsSummary.create(target.level ? { level: target.level } : null, line.content),
            detailsContent.create(null, paragraph.create()),
          ]);
          tr.replaceWith(start, start + line.nodeSize, toggle);
          tr.setSelection(TextSelection.create(tr.doc, start + 2 + line.content.size));
          foldSection(tr, next);
          return true;
        })
        .run();
      return;
  }
}

// blocks laid out side by side. one block goes in the first column with the rest left empty to write in,
// several are shared out in order, as evenly as they go
function intoColumns(editor: Editor, ranges: BlockRange[], count: number): void {
  const { schema, doc } = editor.state;
  const { columns, column, paragraph } = schema.nodes;
  if (!columns || !column || !paragraph) return;
  const blocks = ranges.flatMap((range) => blocksOf(doc, range));
  const each = Math.max(1, Math.ceil(blocks.length / count));
  const filled = Array.from({ length: count }, (_, index) => {
    const part = standalone(blocks.slice(index * each, (index + 1) * each));
    return column.create(null, part.length ? part : paragraph.create());
  });
  putInPlace(editor, ranges, columns.create(null, filled));
}

// one block in the place of others, or of the first ones when they are in several places, the cursor in its
// first line. it can't stand among the columns of a layout
function putInPlace(editor: Editor, ranges: BlockRange[], block: PmNode): void {
  const { tr, doc } = editor.state;
  const [first, ...others] = ranges;
  if (!first || doc.resolve(first.from).parent.type.name === 'columns') return;
  removeAll(tr, others);
  const place = { from: tr.mapping.map(first.from, 1), to: tr.mapping.map(first.to, -1) };
  const at = replaceBlocks(tr, place, [block]);
  const selection = TextSelection.findFrom(tr.doc.resolve(at + 1), 1);
  if (selection) tr.setSelection(selection);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

// the lines and headings in these places take the same alignment, the cursor's own line when nothing is
// picked. a list's items, a quote's lines and the like each take it
export function setTextAlign(editor: Editor, align: TextAlign, ranges?: BlockRange[]): void {
  const { tr, doc, selection } = editor.state;
  for (const { from, to } of ranges ?? [selection])
    doc.nodesBetween(from, Math.max(from + 1, to), (node, pos) => {
      if (node.type.name !== 'paragraph' && node.type.name !== 'heading') return true;
      const value = align === 'left' ? null : align;
      if ((node.attrs.align ?? null) !== value)
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, align: value });
      return false;
    });
  if (tr.docChanged) editor.view.dispatch(tr);
  editor.commands.focus();
}

// where the words of the cursor's line sit, left when it says nothing
function textAlignAt(editor: Editor, pos?: number): TextAlign | null {
  const $pos = editor.state.doc.resolve(pos ?? editor.state.selection.from);
  for (let depth = $pos.depth; depth >= 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'paragraph' || node.type.name === 'heading')
      return (TEXT_ALIGNS as readonly string[]).includes(String(node.attrs.align))
        ? (node.attrs.align as TextAlign)
        : 'left';
  }
  const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
  if (node && (node.type.name === 'paragraph' || node.type.name === 'heading'))
    return (TEXT_ALIGNS as readonly string[]).includes(String(node.attrs.align))
      ? (node.attrs.align as TextAlign)
      : 'left';
  return null;
}

const ALIGN_ICONS: Record<TextAlign, LucideIcon> = {
  left: AlignLeft,
  center: AlignCenter,
  right: AlignRight,
  justify: AlignJustify,
};

// the four ways to set a line's words, from the bar over picked words
export function AlignPanel({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const current = useEditorState({ editor, selector: ({ editor: e }) => textAlignAt(e) });
  return (
    <div className="heading-panel" onKeyDown={(event) => escapeTo(event, onDone)}>
      {TEXT_ALIGNS.map((align) => (
        <ToolButton
          key={align}
          label={t(`editor.align.${align}`)}
          icon={ALIGN_ICONS[align]}
          active={current === align}
          onClick={() => {
            setTextAlign(editor, align);
            onDone();
          }}
        />
      ))}
    </div>
  );
}

// a background on the whole block, not only its words. an item of a list gets one of its own, the list
// around it keeps what it had. a whole list coloured takes the colour off its items so it shows evenly
export function setBlockBackground(editor: Editor, positions: number[], color: ColorName | null): void {
  const { tr, doc } = editor.state;
  const done = new Set<number>();
  for (const pos of positions) {
    const node = doc.nodeAt(pos);
    if (!node || done.has(pos) || !('backgroundColor' in node.attrs)) continue;
    done.add(pos);
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, backgroundColor: color });
    if (['bulletList', 'orderedList', 'taskList'].includes(node.type.name))
      node.forEach((item, offset) => {
        if (item.attrs.backgroundColor)
          tr.setNodeMarkup(pos + 1 + offset, undefined, { ...item.attrs, backgroundColor: null });
      });
  }
  if (tr.docChanged) editor.view.dispatch(tr);
  clearBlockSelection(editor);
  editor.commands.focus();
}

// changes made one after another that one undo takes back together, wherever on the page they are. the history
// otherwise joins only those next to each other
function asOneChange(editor: Editor, work: () => void): void {
  const { view } = editor;
  const { dispatchTransaction } = view.props;
  let first: Transaction | null = null;
  view.setProps({
    dispatchTransaction(tr) {
      if (first) tr.setMeta('appendedTransaction', first);
      else if (tr.docChanged) first = tr;
      dispatchTransaction?.call(view, tr);
    },
  });
  try {
    work();
  } finally {
    view.setProps({ dispatchTransaction });
  }
}

// picked blocks turn one by one from the last, so the ones before keep their place. for columns they come
// together where the first of them is
export function turnBlocks(editor: Editor, ranges: BlockRange[], target: TurnTarget): void {
  if (target.kind === 'columns') intoColumns(editor, ranges, target.count);
  else
    asOneChange(editor, () => {
      let next: PmNode | null = null;
      for (const range of [...ranges].reverse()) next = turnRange(editor, range, target, next);
    });
}

// a list stands for its items, each of them turns the way one item on its own would. given the block that
// turned before, further down the page, it says which one it turned last
function turnRange(
  editor: Editor,
  range: BlockRange,
  target: TurnTarget,
  next: PmNode | null,
): PmNode | null {
  const { doc, schema } = editor.state;
  if (target.kind === 'callout' && schema.nodes.callout) {
    // blocks next to each other go into one callout together
    putInPlace(
      editor,
      [range],
      schema.nodes.callout.create({ icon: getPreferences().calloutIcon }, standalone(blocksOf(doc, range))),
    );
    return null;
  }
  // the blocks side by side in the range, wherever they sit: on the page, in a toggle, in a column or
  // items of one list. a whole list in it stands for its items
  const positions: number[] = [];
  const $start = doc.resolve(range.from);
  const parent = $start.parent;
  let pos = range.from;
  for (let index = $start.index(); index < parent.childCount && pos < range.to; index++) {
    const node = parent.child(index);
    if (['bulletList', 'orderedList', 'taskList'].includes(node.type.name))
      node.forEach((_item, offset) => positions.push(pos + 1 + offset));
    else positions.push(pos);
    pos += node.nodeSize;
  }
  let turned = next;
  for (const at of positions.reverse()) {
    turnInto(editor, at, target, turned);
    turned = editor.state.doc.nodeAt(at);
  }
  // lines and items becoming a list join into one list rather than a list each
  const list = ['bulletList', 'orderedList', 'taskList', 'letteredList'].includes(target.kind);
  if (!list) return turned;
  // items of one list end up as lists beside each other where that list was
  const depth = ['bulletList', 'orderedList', 'taskList'].includes(parent.type.name)
    ? $start.depth - 1
    : $start.depth;
  const { state } = editor;
  const $parentAt = state.doc.resolve(Math.min(range.from, state.doc.content.size));
  if ($parentAt.depth < depth) return null;
  const container = $parentAt.node(depth);
  const start = depth === 0 ? 0 : $parentAt.start(depth);
  const tr = state.tr;
  const joins: number[] = [];
  let offset = start;
  for (let index = 0; index < container.childCount - 1; index++) {
    const here = container.child(index);
    const next = container.child(index + 1);
    offset += here.nodeSize;
    const sameKind =
      here.type === next.type &&
      ['bulletList', 'orderedList', 'taskList'].includes(here.type.name) &&
      (here.attrs.type ?? null) === (next.attrs.type ?? null);
    if (sameKind) joins.push(offset);
  }
  for (const at of joins.reverse()) tr.join(at);
  if (tr.docChanged) editor.view.dispatch(tr);
  return null;
}

// what a block is now, so the menu can tick it. a list item counts as its list
export function currentKind(editor: Editor, pos: number): { kind: string; level: number | null } | null {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return null;
  const name = node.type.name;
  if (name === 'heading') return { kind: 'heading', level: Number(node.attrs.level) || 1 };
  if (name === 'details') {
    const level = Number(node.firstChild?.attrs.level);
    return { kind: 'toggle', level: level >= 1 && level <= 6 ? level : null };
  }
  if (name === 'listItem' || name === 'taskItem') {
    const list = editor.state.doc.resolve(pos).parent;
    const lettered = list.type.name === 'orderedList' && list.attrs.type === 'a';
    return { kind: lettered ? 'letteredList' : list.type.name, level: null };
  }
  if (name === 'orderedList' && node.attrs.type === 'a') return { kind: 'letteredList', level: null };
  return { kind: name, level: null };
}

const HEADING_ICONS: LucideIcon[] = [Heading1, Heading2, Heading3, Heading4, Heading5, Heading6];

// what can be done with a block or several: what it can turn into, and everything else
export function blockMenuEntries(
  editor: Editor,
  request: BlockMenuRequest,
  pageTitle: string,
): { turnInto: MenuEntry[]; rest: MenuEntry[]; all: MenuEntry[] } {
  const picked = request.range ? [request.range] : selectedBlocks(editor.state);
  // opened on one of several picked blocks it is for all of them
  const ranges = picked.some(({ from, to }) => request.pos >= from && request.pos < to) ? picked : null;
  const turn = (target: TurnTarget) => () =>
    ranges ? turnBlocks(editor, ranges, target) : turnInto(editor, request.pos, target);
  const current = ranges ? null : currentKind(editor, request.pos);
  const is = (kind: string, level: number | null = null) =>
    current !== null && current.kind === kind && current.level === level;
  const block = editor.state.doc.nodeAt(request.pos);
  // pictures, dividers and other blocks without words have no colour to change
  const colourable = ranges !== null || (block !== null && block.textContent.trim() !== '');
  // words in lines and headings can be set left, in the middle, right or across the line, also in a list
  let alignable = ranges !== null;
  if (block && !ranges)
    block.descendants((node) => {
      if (node.type.name === 'paragraph' || node.type.name === 'heading') alignable = true;
      return !alignable;
    });
  if (block && (block.type.name === 'paragraph' || block.type.name === 'heading')) alignable = true;
  const alignment = ranges ? null : textAlignAt(editor, request.pos);
  const blockPositions = () =>
    ranges ? ranges.flatMap((range) => blockStarts(editor.state.doc, range)) : [request.pos];
  const background = ranges
    ? null
    : ((editor.state.doc.nodeAt(request.pos)?.attrs.backgroundColor as ColorName | null | undefined) ?? null);
  const columnEntries = (): MenuEntry[] => {
    const column = ranges ? null : columnAt(editor.state, request.pos);
    if (!column) return [];
    return [
      ...(column.index > 0
        ? [
            {
              label: t('editor.moveColumnLeft'),
              icon: ArrowLeft,
              onSelect: () => moveColumn(editor.state, editor.view.dispatch, request.pos, column.index - 1),
            },
          ]
        : []),
      ...(column.index < column.columns.childCount - 1
        ? [
            {
              label: t('editor.moveColumnRight'),
              icon: ArrowRight,
              onSelect: () => moveColumn(editor.state, editor.view.dispatch, request.pos, column.index + 1),
            },
          ]
        : []),
      // columns dragged wider or narrower can share their row evenly again
      ...(columnShares(column.columns).some((share) => share !== 1)
        ? [
            {
              label: t('editor.evenColumns'),
              icon: Columns3,
              onSelect: () => editor.view.dispatch(setColumnShares(editor.state.tr, column.at, null)),
            },
          ]
        : []),
    ];
  };
  const entries: MenuEntry[] = [
    { heading: t('editor.turnInto') },
    {
      label: t('slash.items.text.title'),
      icon: Pilcrow,
      checked: is('paragraph'),
      onSelect: turn({ kind: 'paragraph' }),
    },
    // what a block can turn into is grouped by kind, the kind it is now has the tick
    ...menuGroup(
      t('editor.groups.headings'),
      (current?.kind === 'heading' && HEADING_ICONS[(current.level ?? 1) - 1]) || Heading1,
      HEADING_ICONS.map((icon, index) => {
        const level = (index + 1) as 1 | 2 | 3 | 4 | 5 | 6;
        return {
          label: t(`slash.items.h${level}.title`),
          icon,
          checked: is('heading', level),
          onSelect: turn({ kind: 'heading', level }),
        };
      }),
      true,
    ),
    ...menuGroup(
      t('editor.groups.lists'),
      List,
      [
        {
          label: t('slash.items.bullet.title'),
          icon: List,
          checked: is('bulletList'),
          onSelect: turn({ kind: 'bulletList' }),
        },
        {
          label: t('slash.items.ordered.title'),
          icon: ListOrdered,
          checked: is('orderedList'),
          onSelect: turn({ kind: 'orderedList' }),
        },
        {
          label: t('slash.items.lettered.title'),
          icon: ListLettered,
          checked: is('letteredList'),
          onSelect: turn({ kind: 'letteredList' }),
        },
        {
          label: t('slash.items.task.title'),
          icon: ListChecks,
          checked: is('taskList'),
          onSelect: turn({ kind: 'taskList' }),
        },
      ],
      true,
    ),
    ...menuGroup(
      t('editor.groups.toggles'),
      ChevronRight,
      [
        {
          label: t('slash.items.toggle.title'),
          icon: ChevronRight,
          checked: is('toggle'),
          onSelect: turn({ kind: 'toggle' }),
        },
        ...([1, 2, 3, 4, 5, 6] as const).map((level) => ({
          label: t(`slash.items.toggleH${level}.title`),
          icon: HEADING_ICONS[level - 1]!,
          checked: is('toggle', level),
          onSelect: turn({ kind: 'toggle', level }),
        })),
      ],
      true,
    ),
    ...menuGroup(
      t('editor.groups.blocks'),
      Code2,
      [
        {
          label: t('slash.items.quote.title'),
          icon: Quote,
          checked: is('blockquote'),
          onSelect: turn({ kind: 'blockquote' }),
        },
        {
          label: t('editor.callout'),
          icon: Info,
          checked: is('callout'),
          onSelect: turn({ kind: 'callout' }),
        },
        {
          label: t('slash.items.code.title'),
          icon: Code2,
          checked: is('codeBlock'),
          onSelect: turn({ kind: 'codeBlock' }),
        },
        {
          label: t('slash.items.math.title'),
          icon: Sigma,
          checked: is('blockMath'),
          onSelect: turn({ kind: 'equation' }),
        },
      ],
      true,
    ),
    {
      label: t('editor.columns'),
      icon: Columns3,
      submenu: ([2, 3, 4, 5] as const).map((count) => ({
        label: t(`slash.items.columns${count}.title`),
        icon: Columns3,
        onSelect: turn({ kind: 'columns', count }),
      })),
    },
    { separator: true },
    // a quote at the size of the page's words, or large as a pull quote
    ...(block?.type.name === 'blockquote' && !ranges
      ? [
          {
            label: t('editor.quoteSize'),
            icon: Quote,
            submenu: (['default', 'large'] as const).map((size) => ({
              label: t(`editor.quoteSizes.${size}`),
              checked: (block.attrs.size === 'large' ? 'large' : 'default') === size,
              onSelect: () => {
                editor.view.dispatch(
                  editor.state.tr.setNodeAttribute(request.pos, 'size', size === 'large' ? 'large' : null),
                );
              },
            })),
          },
        ]
      : []),
    ...(alignable
      ? [
          {
            label: t('editor.alignText'),
            icon: ALIGN_ICONS[alignment ?? 'left'],
            submenu: TEXT_ALIGNS.map((align) => ({
              label: t(`editor.align.${align}`),
              icon: ALIGN_ICONS[align],
              checked: alignment === align,
              onSelect: () =>
                setTextAlign(
                  editor,
                  align,
                  ranges ?? [{ from: request.pos, to: request.pos + (block?.nodeSize ?? 1) }],
                ),
            })),
          },
        ]
      : []),
    ...(colourable
      ? [
          {
            label: t('editor.colour'),
            icon: Palette,
            // the whole block takes the colour as its background, the words keep theirs
            submenu: [
              {
                label: t('editor.defaultBackground'),
                checked: !ranges && background === null,
                onSelect: () => setBlockBackground(editor, blockPositions(), null),
              },
              ...COLORS.map((color) => ({
                label: t('editor.colourBackground', { colour: colorLabel(color) }),
                icon: colourSwatch(color),
                checked: background === color,
                onSelect: () => setBlockBackground(editor, blockPositions(), color),
              })),
            ],
          },
          { separator: true as const },
        ]
      : []),
    ...menuGroup(t('editor.groups.move'), ArrowUp, [
      {
        label: t('editor.moveUp'),
        icon: ArrowUp,
        shortcut: shortcutOf('write.moveUp'),
        onSelect: () => moveBlock(editor.state, editor.view.dispatch, -1),
      },
      {
        label: t('editor.moveDown'),
        icon: ArrowDown,
        shortcut: shortcutOf('write.moveDown'),
        onSelect: () => moveBlock(editor.state, editor.view.dispatch, 1),
      },
      // a block inside columns can move its whole column left or right among the others
      ...columnEntries(),
    ]),
    ...menuGroup(t('editor.groups.copy'), Copy, [
      ...(linkable(editor, request.pos)
        ? [
            {
              label: t('editor.copyLinkToBlock'),
              icon: Link2,
              onSelect: () => copyBlockLink(editor, request.pos, pageTitle),
            },
            {
              label: t('editor.synced.copy'),
              icon: RefreshCw,
              onSelect: () => copyBlockLink(editor, request.pos, pageTitle, true),
            },
          ]
        : []),
      {
        label: t('editor.duplicate'),
        icon: Copy,
        onSelect: () => {
          // the copy has no ^id, links to the block keep going to the original
          if (ranges) {
            const { tr, doc } = editor.state;
            for (const range of [...ranges].reverse())
              tr.insert(
                range.to,
                blocksOf(doc, range).map(({ node }) => withoutBlockIds(node)),
              );
            editor.view.dispatch(tr);
            clearBlockSelection(editor);
            return;
          }
          const node = editor.state.doc.nodeAt(request.pos);
          if (node)
            editor
              .chain()
              .focus()
              .insertContentAt(request.pos + node.nodeSize, withoutBlockIds(node).toJSON())
              .run();
        },
      },
    ]),
    { separator: true },
    {
      label: t('editor.delete'),
      icon: Trash2,
      danger: true,
      onSelect: () => {
        const node = editor.state.doc.nodeAt(request.pos);
        const gone = ranges ?? (node ? [{ from: request.pos, to: request.pos + node.nodeSize }] : []);
        // the last block of a column takes the column with it
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            removeAll(tr, gone);
            return true;
          })
          .run();
      },
    },
  ];
  const blockType = editor.state.doc.nodeAt(request.pos)?.type.name;
  const fileId = editor.state.doc.nodeAt(request.pos)?.attrs.fileId as string | null | undefined;
  const vault = desktop?.vault;
  // a line showing another page can leave out that page's title
  const line = editor.state.doc.nodeAt(request.pos);
  let embedsPage = false;
  if (line?.type.name === 'paragraph')
    line.forEach((child) => {
      if (child.type.name === 'pageLink' && child.attrs.embed === true) embedsPage = true;
    });
  if (line && embedsPage) {
    entries.unshift(
      {
        label: t('editor.showEmbedTitle'),
        icon: Heading,
        checked: line.attrs.embedTitle !== false,
        onSelect: () =>
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(request.pos, undefined, {
              ...line.attrs,
              embedTitle: line.attrs.embedTitle === false ? null : false,
            }),
          ),
      },
      { separator: true },
    );
  }
  // a website or a widget can be shown on its own, without the bar that says where it is from
  if (line?.type.name === 'webEmbed')
    entries.unshift(
      {
        label: t('editor.web.bar'),
        icon: PanelTop,
        checked: line.attrs.clean !== true,
        onSelect: () =>
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(request.pos, undefined, {
              ...line.attrs,
              clean: line.attrs.clean !== true,
            }),
          ),
      },
      {
        label: t('editor.web.openInBrowser'),
        icon: ExternalLink,
        onSelect: () => openExternal(String(line.attrs.src)),
      },
      { separator: true },
    );
  if (line?.type.name === 'codeBlock' && editor.isEditable && line.attrs.language !== 'button')
    entries.unshift(
      {
        label: line.attrs.caption ? t('editor.editCaption') : t('editor.addCaption'),
        icon: Type,
        onSelect: () =>
          editor.view.dom.dispatchEvent(
            new CustomEvent('morrow:caption', { detail: request.pos, bubbles: true }),
          ),
      },
      { separator: true },
    );
  // an html block can draw what it makes, beside or in place of its code
  if (line?.type.name === 'codeBlock' && line.attrs.language === 'html') {
    entries.unshift(
      {
        label: t('editor.showPreview'),
        icon: Eye,
        checked: line.attrs.preview === true,
        onSelect: () =>
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(request.pos, undefined, {
              ...line.attrs,
              preview: line.attrs.preview === true ? null : true,
            }),
          ),
      },
      { separator: true },
    );
  }
  if (blockType === 'image') {
    // a picture narrower than the page can sit at either side or in the middle
    const current = editor.state.doc.nodeAt(request.pos)?.attrs.align ?? null;
    const align = (value: 'left' | 'right' | null, label: string, icon: LucideIcon): MenuEntry => ({
      label,
      icon,
      checked: current === value,
      onSelect: () => {
        const node = editor.state.doc.nodeAt(request.pos);
        if (node)
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(request.pos, undefined, { ...node.attrs, align: value }),
          );
      },
    });
    const picture = editor.state.doc.nodeAt(request.pos);
    entries.unshift(
      ...(editor.isEditable
        ? [
            {
              label: t('editor.replacePicture'),
              icon: ImageUp,
              onSelect: () =>
                void pickFiles('image/*', false).then(
                  ([file]) => file && replacePicture(editor, request.pos, file),
                ),
            },
            {
              label: picture?.attrs.caption ? t('editor.editCaption') : t('editor.addCaption'),
              icon: Type,
              // the picture's own view shows the caption and puts the cursor in it
              onSelect: () =>
                editor.view.dom.dispatchEvent(
                  new CustomEvent('morrow:caption', { detail: request.pos, bubbles: true }),
                ),
            },
            {
              label:
                picture && writtenAlt(picture.attrs.alt, picture.attrs.fileId)
                  ? t('editor.altEdit')
                  : t('editor.altAdd'),
              icon: Accessibility,
              onSelect: () =>
                editor.view.dom.dispatchEvent(
                  new CustomEvent('morrow:alt', { detail: request.pos, bubbles: true }),
                ),
            },
            {
              label: picture?.attrs.link ? t('editor.editLink') : t('editor.addLink'),
              icon: Link2,
              onSelect: () =>
                editor.view.dom.dispatchEvent(
                  new CustomEvent('morrow:picture-link', {
                    detail: { pos: request.pos, rect: request.rect },
                  }),
                ),
            },
            ...(picture?.attrs.link
              ? [
                  {
                    label: t('editor.removeLink'),
                    icon: Link2Off,
                    onSelect: () => {
                      const node = editor.state.doc.nodeAt(request.pos);
                      if (node)
                        editor.view.dispatch(
                          editor.state.tr.setNodeMarkup(request.pos, undefined, {
                            ...node.attrs,
                            link: null,
                          }),
                        );
                    },
                  },
                ]
              : []),
            { separator: true as const },
          ]
        : []),
      { heading: t('editor.alignPicture') },
      align('left', t('editor.alignLeft'), AlignLeft),
      align(null, t('editor.alignCentre'), AlignCenter),
      align('right', t('editor.alignRight'), AlignRight),
      { separator: true },
    );
  }
  if (blockType === 'image' && fileId) {
    entries.unshift(
      { heading: t('slash.items.image.title') },
      ...(editor.isEditable
        ? [
            {
              label: t('editor.crop.title'),
              icon: Crop,
              // the page's editor shows the cropping over the page
              onSelect: () =>
                editor.view.dom.dispatchEvent(new CustomEvent('morrow:crop', { detail: request.pos })),
            },
          ]
        : []),
      { label: t('editor.copyImage'), icon: ImageIcon, onSelect: () => void copyImageFile(fileId) },
      { label: t('editor.saveACopy'), icon: Download, onSelect: () => void downloadFile(fileId) },
      ...(vault
        ? [
            {
              label: t('editor.openInDefaultApp'),
              icon: ExternalLink,
              onSelect: () => void vault.openFile(fileId),
            },
            {
              label: t('pageMenu.showInFolder'),
              icon: FolderOpen,
              onSelect: () => void vault.reveal(fileId),
            },
          ]
        : []),
      { separator: true },
    );
  }
  if (blockType === 'callout') {
    const tone = (value: string, label: string): MenuEntry => ({
      label,
      icon: Info,
      checked: editor.state.doc.nodeAt(request.pos)?.attrs.tone === value,
      onSelect: () => {
        // the obsidian type follows the colour, so the icon and the file agree with what is shown
        editor
          .chain()
          .focus()
          .setNodeSelection(request.pos)
          .updateAttributes('callout', { tone: value, kind: value })
          .run();
      },
    });
    const callout = editor.state.doc.nodeAt(request.pos);
    // the next callout starts with the icon this one gets
    const setIcon = (icon: string | null) => {
      setPreferences({ calloutIcon: icon });
      editor.chain().focus().setNodeSelection(request.pos).updateAttributes('callout', { icon }).run();
    };
    const bordered = callout?.attrs.border === true && !callout.attrs.backgroundColor;
    const hidden = callout?.attrs.icon === 'none';
    entries.unshift(
      { heading: t('editor.callout') },
      tone('note', t('editor.note')),
      tone('tip', t('editor.tip')),
      tone('warning', t('editor.warning')),
      tone('danger', t('editor.danger')),
      {
        label: t('editor.borderOnly'),
        icon: Square,
        checked: bordered,
        onSelect: () =>
          editor
            .chain()
            .focus()
            .setNodeSelection(request.pos)
            .updateAttributes('callout', { border: !bordered, backgroundColor: null })
            .run(),
      },
      { separator: true },
      {
        label: t('editor.changeIcon'),
        icon: Smile,
        onSelect: () =>
          openDialog({
            kind: 'emoji',
            title: t('editor.calloutIcon'),
            current: hidden ? null : ((callout?.attrs.icon as string | null) ?? null),
            onPick: (icon) => setIcon(icon ?? 'none'),
          }),
      },
      hidden
        ? { label: t('editor.showIcon'), icon: Eye, onSelect: () => setIcon(null) }
        : { label: t('editor.removeIcon'), icon: EyeOff, onSelect: () => setIcon('none') },
      ...(callout?.attrs.title
        ? []
        : [
            {
              label: t('editor.addATitle'),
              icon: Type,
              onSelect: () => {
                editor.chain().setNodeSelection(request.pos).updateAttributes('callout', { title: '' }).run();
                // the menu hands focus back to the editor as it closes, the new title row takes it after
                setTimeout(() => {
                  const dom = editor.view.nodeDOM(request.pos);
                  if (dom instanceof HTMLElement)
                    dom.querySelector<HTMLInputElement>('.callout-title')?.focus();
                }, 50);
              },
            },
          ]),
      {
        separator: true,
      },
    );
  }
  const textual = turnable(editor, request.pos);
  const firstTurnInto = entries.findIndex(
    (entry) => 'heading' in entry && entry.heading === t('editor.turnInto'),
  );
  const afterTurnInto = entries.findIndex((entry, index) => index > firstTurnInto && 'separator' in entry);
  const rest = entries.filter((_entry, index) => index < firstTurnInto || index > afterTurnInto);
  return {
    turnInto: textual ? entries.slice(firstTurnInto + 1, afterTurnInto) : [],
    rest,
    all: textual ? entries : rest,
  };
}

export function BlockMenu({
  editor,
  request,
  pageTitle,
  onClose,
}: {
  editor: Editor;
  request: BlockMenuRequest;
  pageTitle: string;
  onClose: () => void;
}) {
  const entries = blockMenuEntries(editor, request, pageTitle).all;
  return (
    <Menu
      anchor={request.rect}
      entries={[
        ...(editor.isEditable
          ? [
              {
                label: t('editor.insertTable'),
                icon: Table,
                onSelect: () => insertTable(editor, request.pos),
              },
              { separator: true as const },
            ]
          : []),
        ...entries,
      ]}
      onClose={onClose}
      // beside the handle, or right at the pointer
      placement={request.rect.width === 0 ? 'bottom-start' : 'left-start'}
      takesFocus={false}
      label={t('editor.blockOptions')}
    />
  );
}
