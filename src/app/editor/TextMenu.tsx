import type { Editor } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import {
  Baseline,
  Bold,
  BookPlus,
  CaseLower,
  CaseUpper,
  ClipboardPaste,
  ClipboardType,
  Code,
  Copy,
  ExternalLink,
  Highlighter,
  Italic,
  Link2,
  Link2Off,
  MessageSquareText,
  Pencil,
  Plus,
  RemoveFormatting,
  Repeat2,
  Scissors,
  Sigma,
  SquareMenu,
  Sparkles,
  Strikethrough,
  Table,
  TextSelect,
  Type,
  Underline,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { COLORS } from '../../core/model';
import type { ColorName } from '../../core/model';
import { attachSelection } from '../assistant/selection';
import { Menu } from '../components/Menu';
import type { MenuEntry } from '../components/Menu';
import { menuGroup } from '../components/menuGroup';
import { colourSwatch } from '../components/TagColorMenu';
import { pointerPlace } from '../contextMenu';
import { t } from '../i18n';
import { colorLabel } from '../i18n/labels';
import { formatShortcut } from '../keys';
import { copyText, desktop, isMobile } from '../platform/desktop';
import { getPreferences, setPreferences } from '../platform/preferences';
import { shortcutOf } from '../shortcuts';
import { toast } from '../ui';
import type { BlockMenuRequest } from './BlockHandle';
import { copyPicked, pasteHere } from './clipboard';
import { askForComment } from './Comments';
import {
  blockMenuEntries,
  changeCase,
  clearFormatting,
  openHref,
  selectionBlocks,
  showFormattingFor,
  toEquation,
  wasRightClicked,
} from './EditorMenus';
import { forgetSpelling, misspelledAt, ownSpelling } from './Spelling';
import { insertTable } from './inserts';

export interface TextMenuRequest {
  rect: DOMRect;
  // the word marked as misspelled under the pointer
  word: { word: string; from: number; to: number } | null;
  // where the link under the pointer goes
  href: string | null;
}

export type RightClick = { block: BlockMenuRequest } | { text: TextMenuRequest };

const LIVE = 'input, textarea, select, [contenteditable="false"], [contenteditable="plaintext-only"]';

function hrefAt(doc: PmNode, pos: number): string | null {
  const $pos = doc.resolve(pos);
  for (const node of [$pos.nodeAfter, $pos.nodeBefore]) {
    const link = node?.marks.find((mark) => mark.type.name === 'link');
    if (link) return String(link.attrs.href ?? '') || null;
  }
  return null;
}

// what a right click in the page is on: a block that is one thing, such as a picture, which has the menu of its
// handle, or words. nothing for what has a menu of its own, a link to a page or a row of a database shown there
export function rightClickOn(editor: Editor, event: MouseEvent): RightClick | null {
  const { view } = editor;
  const target = event.target;
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!at || !(target instanceof Element)) return null;
  const rect = pointerPlace(event);
  const node = at.inside >= 0 ? view.state.doc.nodeAt(at.inside) : null;
  if (node?.type.name === 'image' && target.closest('.image-block'))
    return { block: { pos: at.inside, rect } };
  // a phone picks and copies words with the bar of its own, and so does a browser
  if (isMobile || !desktop) return null;
  const live = target.closest(LIVE);
  if (live && live !== view.dom && view.dom.contains(live)) return null;
  if (node?.isBlock && node.isAtom) return editor.isEditable ? { block: { pos: at.inside, rect } } : null;
  const { selection } = view.state;
  const onPicked = isPicked(editor, at.pos);
  // where the web view checks the spelling, only its own menu has the words it suggests
  if (!onPicked && !ownSpelling() && getPreferences().spellcheck && desktop.platform !== 'win32') return null;
  if (!onPicked && (selection.empty || wasRightClicked(editor)))
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
  return {
    text: {
      rect,
      word: editor.isEditable && ownSpelling() ? misspelledAt(view, event) : null,
      href: target.closest('a') ? hrefAt(view.state.doc, at.pos) : null,
    },
  };
}

export function isPicked(editor: Editor, pos: number): boolean {
  const { selection } = editor.state;
  return !selection.empty && selection.ranges.some(({ $from, $to }) => pos >= $from.pos && pos <= $to.pos);
}

// a right click on picked words or cells leaves them picked, the web view would put the cursor there instead
export function keepsPicked(editor: Editor, event: MouseEvent): boolean {
  if (event.button !== 2) return false;
  const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!at || !isPicked(editor, at.pos)) return false;
  event.preventDefault();
  return true;
}

// a new line under the one with the cursor, or that line when it is empty, with the list of blocks open on it
export function insertBlock(editor: Editor): void {
  const { $from } = editor.state.selection;
  const { paragraph } = editor.schema.nodes;
  if (!paragraph) return;
  if ($from.parent.type === paragraph && $from.parent.content.size === 0) {
    editor.chain().focus().insertContent('/').run();
    return;
  }
  for (let depth = $from.depth; depth > 0; depth--) {
    const index = $from.indexAfter(depth - 1);
    if (!$from.node(depth - 1).canReplaceWith(index, index, paragraph)) continue;
    const at = $from.after(depth);
    editor
      .chain()
      .focus()
      .insertContentAt(at, { type: 'paragraph' })
      .setTextSelection(at + 1)
      .run();
    editor.commands.insertContent('/');
    return;
  }
}

function clipboardEntries(editor: Editor): MenuEntry[] {
  const picked = !editor.state.selection.empty;
  const { isEditable } = editor;
  return [
    ...(picked && isEditable
      ? [
          {
            label: t('editor.cut'),
            icon: Scissors,
            shortcut: formatShortcut('Mod+X'),
            onSelect: () => copyPicked(editor, true),
          },
        ]
      : []),
    ...(picked
      ? [
          {
            label: t('editor.copy'),
            icon: Copy,
            shortcut: formatShortcut('Mod+C'),
            onSelect: () => copyPicked(editor),
          },
        ]
      : []),
    ...(isEditable
      ? [
          {
            label: t('editor.paste'),
            icon: ClipboardPaste,
            shortcut: formatShortcut('Mod+V'),
            onSelect: () => void pasteHere(editor),
          },
          {
            label: t('editor.pastePlain'),
            icon: ClipboardType,
            onSelect: () => void pasteHere(editor, true),
          },
        ]
      : []),
  ];
}

function linkEntries(editor: Editor, href: string): MenuEntry[] {
  return [
    { label: t('editor.openLink'), icon: ExternalLink, onSelect: () => void openHref(href) },
    {
      label: t('editor.copyLink'),
      icon: Link2,
      onSelect: () =>
        void copyText(href).then((copied) =>
          copied
            ? toast(t('editor.linkCopied'), { durationMs: 2000 })
            : toast(t('editor.couldNotCopy'), { tone: 'error' }),
        ),
    },
    ...(editor.isEditable
      ? [
          {
            label: t('editor.editLink'),
            icon: Pencil,
            onSelect: () => {
              editor.commands.extendMarkRange('link');
              showFormattingFor(editor, 'morrow:edit-link');
            },
          },
          {
            label: t('editor.removeLink'),
            icon: Link2Off,
            onSelect: () => editor.chain().focus().extendMarkRange('link').unsetLink().run(),
          },
        ]
      : []),
    { separator: true },
  ];
}

// how the picked words look, and what else can be done with them
function wordEntries(editor: Editor, pageId: string, onLink: boolean): MenuEntry[] {
  const mark = (
    name: string,
    label: string,
    icon: typeof Bold,
    command: string,
    run: () => void,
  ): MenuEntry => ({
    label,
    icon,
    shortcut: shortcutOf(command),
    checked: editor.isActive(name),
    onSelect: run,
  });
  const textColour = (editor.getAttributes('textColor').color as ColorName | undefined) ?? null;
  const highlight = editor.isActive('highlight')
    ? ((editor.getAttributes('highlight').color as ColorName | undefined) ?? 'yellow')
    : null;
  const colours = (
    now: ColorName | null,
    none: string,
    name: (colour: string) => string,
    set: (color: ColorName | null) => void,
  ): MenuEntry[] => [
    { label: none, checked: now === null, onSelect: () => set(null) },
    ...COLORS.map((color) => ({
      label: name(colorLabel(color)),
      icon: colourSwatch(color),
      checked: now === color,
      onSelect: () => set(color),
    })),
  ];
  const { assistant } = getPreferences();
  return [
    {
      label: t('editor.format'),
      icon: Type,
      submenu: [
        mark('bold', t('editor.bold'), Bold, 'write.bold', () => editor.chain().focus().toggleBold().run()),
        mark('italic', t('editor.italic'), Italic, 'write.italic', () =>
          editor.chain().focus().toggleItalic().run(),
        ),
        mark('underline', t('editor.underline'), Underline, 'write.underline', () =>
          editor.chain().focus().toggleUnderline().run(),
        ),
        mark('strike', t('editor.strikethrough'), Strikethrough, 'write.strike', () =>
          editor.chain().focus().toggleStrike().run(),
        ),
        mark('code', t('editor.code'), Code, 'write.code', () => editor.chain().focus().toggleCode().run()),
        { label: t('editor.equation'), icon: Sigma, onSelect: () => toEquation(editor) },
        { separator: true },
        {
          label: t('editor.uppercase'),
          icon: CaseUpper,
          onSelect: () => changeCase(editor, (text) => text.toLocaleUpperCase()),
        },
        {
          label: t('editor.lowercase'),
          icon: CaseLower,
          onSelect: () => changeCase(editor, (text) => text.toLocaleLowerCase()),
        },
        { separator: true },
        {
          label: t('editor.clearFormatting'),
          icon: RemoveFormatting,
          onSelect: () => clearFormatting(editor),
        },
      ],
    },
    {
      label: t('editor.textColour'),
      icon: Baseline,
      submenu: colours(
        textColour,
        t('editor.defaultTextColor'),
        (colour) => t('editor.colourText', { colour }),
        (color) => editor.chain().focus().setTextColor(color).run(),
      ),
    },
    {
      label: t('editor.highlight'),
      icon: Highlighter,
      submenu: colours(
        highlight,
        t('editor.noHighlight'),
        (colour) => t('editor.colourHighlight', { colour }),
        (color) => editor.chain().focus().setHighlightColor(color).run(),
      ),
    },
    // on a link its own rows change it
    ...(onLink
      ? []
      : [
          {
            label: t('editor.link'),
            icon: Link2,
            shortcut: shortcutOf('write.link'),
            onSelect: () => showFormattingFor(editor, 'morrow:edit-link'),
          },
        ]),
    {
      label: t('editor.comments.add'),
      icon: MessageSquareText,
      shortcut: shortcutOf('write.comment'),
      onSelect: () => {
        // the box for the comment takes the focus next, so the page has it now rather than a moment later
        editor.view.focus();
        askForComment(editor);
      },
    },
    ...(assistant && (desktop?.assistant || desktop?.acp)
      ? [
          {
            label: t('editor.askAssistant'),
            icon: Sparkles,
            onSelect: () => {
              if (attachSelection(editor, pageId)) setPreferences({ assistantOpen: true });
            },
          },
        ]
      : []),
    { separator: true },
  ];
}

function tableEntries(editor: Editor): MenuEntry[] {
  if (!editor.isActive('table')) return [];
  const can = editor.can();
  return [
    {
      label: t('slash.items.table.title'),
      icon: Table,
      submenu: [
        { label: t('editor.rowAbove'), onSelect: () => editor.chain().focus().addRowBefore().run() },
        { label: t('editor.rowBelow'), onSelect: () => editor.chain().focus().addRowAfter().run() },
        { label: t('editor.columnLeft'), onSelect: () => editor.chain().focus().addColumnBefore().run() },
        { label: t('editor.columnRight'), onSelect: () => editor.chain().focus().addColumnAfter().run() },
        { separator: true },
        { label: t('editor.headerRow'), onSelect: () => editor.chain().focus().toggleHeaderRow().run() },
        {
          label: t('editor.headerColumn'),
          onSelect: () => editor.chain().focus().toggleHeaderColumn().run(),
        },
        ...(can.mergeCells()
          ? [{ label: t('editor.mergeCells'), onSelect: () => editor.chain().focus().mergeCells().run() }]
          : []),
        ...(can.splitCell()
          ? [{ label: t('editor.splitCell'), onSelect: () => editor.chain().focus().splitCell().run() }]
          : []),
        { separator: true },
        { label: t('editor.deleteRow'), onSelect: () => editor.chain().focus().deleteRow().run() },
        { label: t('editor.deleteColumn'), onSelect: () => editor.chain().focus().deleteColumn().run() },
        {
          label: t('editor.deleteTable'),
          danger: true,
          onSelect: () => editor.chain().focus().deleteTable().run(),
        },
      ],
    },
  ];
}

// everything a right click on the words of a page offers, for what is picked and where the pointer is
export function textMenuEntries(
  editor: Editor,
  { pageId, pageTitle, href }: { pageId: string; pageTitle: string; href: string | null },
): MenuEntry[] {
  const { selection } = editor.state;
  const { isEditable } = editor;
  const inCode = editor.isActive('codeBlock');
  const blocks = isEditable ? selectionBlocks(editor) : null;
  const { turnInto, rest } = blocks
    ? blockMenuEntries(editor, { ...blocks, rect: new DOMRect() }, pageTitle)
    : { turnInto: [], rest: [] };
  const clipboard = clipboardEntries(editor);
  return [
    ...(href ? linkEntries(editor, href) : []),
    ...clipboard,
    ...(clipboard.length > 0 ? [{ separator: true as const }] : []),
    ...(isEditable && !selection.empty && !inCode ? wordEntries(editor, pageId, href !== null) : []),
    ...(isEditable && selection.empty && !inCode
      ? [
          {
            label: t('dialogs.keyInsertBlock'),
            icon: Plus,
            shortcut: '/',
            onSelect: () => insertBlock(editor),
          },
        ]
      : []),
    ...(isEditable && !inCode
      ? [
          {
            label: t('editor.insertTable'),
            icon: Table,
            onSelect: () => insertTable(editor),
          },
        ]
      : []),
    ...(isEditable ? tableEntries(editor) : []),
    ...menuGroup(t('editor.turnInto'), Repeat2, turnInto),
    ...menuGroup(t('editor.blockOptions'), SquareMenu, rest),
    ...(isEditable ? [{ separator: true as const }] : []),
    {
      label: t('editor.selectAll'),
      icon: TextSelect,
      onSelect: () => editor.chain().focus().selectAll().run(),
    },
  ];
}

export function TextMenu({
  editor,
  pageId,
  pageTitle,
  request,
  onClose,
}: {
  editor: Editor;
  pageId: string;
  pageTitle: string;
  request: TextMenuRequest;
  onClose: () => void;
}) {
  const { word } = request;
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  useEffect(() => {
    if (!word) return;
    let live = true;
    void Promise.resolve(desktop?.spellSuggest?.(word.word))
      .catch(() => [])
      .then((found) => live && setSuggestions((found ?? []).slice(0, 6)));
    return () => {
      live = false;
    };
  }, [word]);
  const waiting = (label: string): MenuEntry => ({ label, disabled: true, onSelect: () => {} });
  const spelling: MenuEntry[] = !word
    ? []
    : [
        ...(suggestions === null
          ? [waiting(t('editor.spelling.looking'))]
          : suggestions.length === 0
            ? [waiting(t('editor.spelling.none'))]
            : suggestions.map((suggestion) => ({
                label: suggestion,
                onSelect: () => {
                  const { from, to } = word;
                  if (editor.state.doc.textBetween(from, to) !== word.word) return;
                  editor.chain().focus().insertContentAt({ from, to }, suggestion).run();
                },
              }))),
        {
          label: t('editor.spelling.add', { word: word.word }),
          icon: BookPlus,
          onSelect: () => void desktop?.spellAdd?.(word.word).then(() => forgetSpelling(word.word)),
        },
        { separator: true },
      ];
  return (
    <Menu
      anchor={request.rect}
      label={t('editor.textOptions')}
      entries={[...spelling, ...textMenuEntries(editor, { pageId, pageTitle, href: request.href })]}
      onClose={onClose}
    />
  );
}
