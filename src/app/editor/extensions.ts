import { Extension, InputRule, Node, wrappingInputRule } from '@tiptap/core';
import type { AnyExtension } from '@tiptap/core';
import { Blockquote } from '@tiptap/extension-blockquote';
import { Code } from '@tiptap/extension-code';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { t } from '../i18n';
import { BlockHandle } from './BlockHandle';
import { BlockSelect } from './BlockSelect';
import { Callout, FindReplace } from './Blocks';
import { PasteMenu } from './PasteMenu';
import { ClickBelow } from './ClickBelow';
import { EmojiSuggest } from './EmojiSuggest';
import { CodeBlock, Highlight, mathExtensions, MathViewTracker, RawBlock, Tags, TextColor } from './Extras';
import { FileAttachment, FileDrop, Image } from './Media';
import type { BlockMenuRequest } from './BlockHandle';
import { CopyFromInside, MarkdownPaste, PasteOnEmptyLine } from './MarkdownPaste';
import { MultiSelect } from './MultiSelect';
import { ColumnGrip, ColumnKeys } from './ColumnGrip';
import { ColumnResize } from './ColumnResize';
import { CustomEmojiText } from './CustomEmojiText';
import { PageLink } from './PageLink';
import type { PageLinkOptions } from './PageLink';
import { CommentMark } from './Comments';
import { SlashCommand } from './SlashCommand';
import type { SlashOptions } from './SlashCommand';
import { Spelling } from './Spelling';
import { TextDirection } from './TextDirection';
import { Bookmark, LinkMention, WebEmbed } from './WebBlocks';
import { foldSection, lineToToggle } from './foldSection';
import { DividerKeys, IndentedLines, KeepTab, LineEdges } from './turnInto';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Fragment, Slice } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Column, Columns, DateMention, RepeatingTasks, TableOfContents } from './Structure';
import { Tab, Tabs } from './Tabs';

export interface ExtensionOptions extends PageLinkOptions {
  onBlockMenu: (request: BlockMenuRequest) => void;
  resolvePage: (title: string) => string | null;
  openTag: (tag: string) => void;
  createChild: SlashOptions['createChild'];
  // opens a page made with /page, once its link is in this page
  openChild?: (id: string) => void;
  openDate: (date: Date) => void;
  dateMenu?: (date: Date, anchor: HTMLElement, time: string | null) => void;
  // what an empty editor says, when it is not a page
  placeholder?: () => string;
}

// a single newline in markdown, written without a backslash or two trailing spaces. it shows as a line break
// like a hard break but goes back to the file as one newline, so opening and editing a note in Morrow does
// not turn the line breaks someone wrote in another editor into "\\" marks or join their lines
const SoftBreak = Node.create({
  name: 'softBreak',
  inline: true,
  group: 'inline',
  selectable: false,
  atom: true,
  parseHTML() {
    return [{ tag: 'br[data-soft-break]' }];
  },
  renderHTML() {
    return ['br', { 'data-soft-break': '' }];
  },
  renderText() {
    return '\n';
  },
});

// obsidian block ids live on paragraphs and are written back as " ^id". pressing enter at the end of one
// never hands its id to the new paragraph
const BlockIds = Extension.create({
  name: 'blockIds',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockIdsPaste'),
        props: {
          transformPasted: (slice, view) => {
            const taken = new Set<string>();
            view.state.doc.descendants((node) => {
              if (typeof node.attrs.blockId === 'string' && node.attrs.blockId) taken.add(node.attrs.blockId);
            });
            if (!taken.size) return slice;
            const strip = (fragment: Fragment): Fragment => {
              const children: PMNode[] = [];
              fragment.forEach((child) => {
                const id = child.attrs.blockId;
                const attrs =
                  typeof id === 'string' && taken.has(id) ? { ...child.attrs, blockId: null } : child.attrs;
                children.push(
                  child.isText ? child : child.type.create(attrs, strip(child.content), child.marks),
                );
              });
              return Fragment.from(children);
            };
            return new Slice(strip(slice.content), slice.openStart, slice.openEnd);
          },
        },
      }),
    ];
  },
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'image', 'fileAttachment'],
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            // a pasted copy of a block on the same page leaves its ^id behind, links go to the original
            parseHTML: (element) => element.getAttribute('data-block-id'),
            renderHTML: (attrs) => (attrs.blockId ? { 'data-block-id': attrs.blockId } : {}),
          },
        },
      },
    ];
  },
});

export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

// lines and headings can put their words in the middle, to the right or spread across the line. left is
// how every line starts, so it is kept as nothing. words pasted from other apps keep how they were set
const TextAlignment = Extension.create({
  name: 'textAlignment',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          align: {
            default: null,
            parseHTML: (element) => {
              const value = (element.style.textAlign || element.getAttribute('align') || '').toLowerCase();
              return value === 'center' || value === 'right' || value === 'justify' ? value : null;
            },
            renderHTML: (attrs) =>
              attrs.align === 'center' || attrs.align === 'right' || attrs.align === 'justify'
                ? { style: `text-align: ${attrs.align}` }
                : {},
          },
        },
      },
    ];
  },
});

// a line with another page shown in it can leave out that page's title, just its words show
const EmbedTitle = Extension.create({
  name: 'embedTitle',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          embedTitle: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => (element.getAttribute('data-embed-title') === 'hidden' ? false : null),
            renderHTML: (attrs) => (attrs.embedTitle === false ? { 'data-embed-title': 'hidden' } : {}),
          },
        },
      },
    ];
  },
});

// an html code block can be drawn as a page beside its code, see the code block in Extras.ts
const CodePreview = Extension.create({
  name: 'codePreview',
  addGlobalAttributes() {
    return [
      {
        types: ['codeBlock'],
        attributes: {
          caption: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) =>
              element.getAttribute('data-caption') ??
              element.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ??
              null,
            renderHTML: (attrs) => (attrs.caption ? { 'data-caption': attrs.caption } : {}),
          },
          preview: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => (element.getAttribute('data-preview') === 'true' ? true : null),
            renderHTML: (attrs) => (attrs.preview === true ? { 'data-preview': 'true' } : {}),
          },
        },
      },
    ];
  },
});

// a block's own background colour, from the colour in its Turn into menu
const BlockBackground = Extension.create({
  name: 'blockBackground',
  addGlobalAttributes() {
    return [
      {
        types: [
          'paragraph',
          'heading',
          'blockquote',
          'bulletList',
          'orderedList',
          'taskList',
          'listItem',
          'taskItem',
          'details',
          'callout',
        ],
        attributes: {
          backgroundColor: {
            default: null,
            keepOnSplit: true,
            parseHTML: (element) => element.getAttribute('data-background'),
            renderHTML: (attrs) =>
              attrs.backgroundColor
                ? {
                    'data-background': attrs.backgroundColor,
                    class: `block-bg block-bg-${attrs.backgroundColor}`,
                  }
                : {},
          },
        },
      },
    ];
  },
});

// a toggle's title can be a heading, the way notion's toggle headings fold a whole section away. the level
// lives on the title, so opening and closing the toggle never touches it. it is a heading to a screen reader too,
// and to the bookmarks of a page saved as a pdf
const ToggleSummary = DetailsSummary.extend({
  addAttributes() {
    return {
      level: {
        default: null,
        parseHTML: (element) => {
          const level = Number(element.getAttribute('data-level'));
          return level >= 1 && level <= 6 ? level : null;
        },
        renderHTML: ({ level }) =>
          level ? { 'data-level': String(level), role: 'heading', 'aria-level': String(level) } : {},
      },
    };
  },
});

// typing " and a space starts a quote and > and a space starts a toggle, the way notion does
const Quote = Blockquote.extend({
  // a quote is shown at the size of the words around it, or large as a pull quote
  addAttributes() {
    return {
      ...this.parent?.(),
      size: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-size') === 'large' || element.classList.contains('quote-large')
            ? 'large'
            : null,
        renderHTML: (attrs) => (attrs.size === 'large' ? { 'data-size': 'large', class: 'quote-large' } : {}),
      },
    };
  },
  addInputRules() {
    return [wrappingInputRule({ find: /^\s*["“]\s$/, type: this.type })];
  },
  // tiptap's own backspace takes a line out of the quote, splitting it, and joins the line under a quote
  // with the cursor at its end. left to the editor's usual backspace, a line joins the one above it in
  // the quote and the cursor stays where the two meet
  addKeyboardShortcuts() {
    return { 'Mod-Shift-b': () => this.editor.commands.toggleBlockquote() };
  },
});

// a. and a space at the start of a line starts a list counted in letters
const LetteredShortcut = Extension.create({
  name: 'letteredShortcut',
  addInputRules() {
    const type = this.editor.schema.nodes.orderedList;
    return type ? [wrappingInputRule({ find: /^\s*a\.\s$/, type, getAttributes: { type: 'a' } })] : [];
  },
});

// > and a space at the start of a line turns that line into a toggle's title, a heading keeping its level,
// with the blocks under it folded inside, or an empty line to write in. # to ###### and a space at the start of a toggle's title make it a
// toggle heading
const ToggleShortcut = Extension.create({
  name: 'toggleShortcut',
  priority: 1000,
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*>\s$/,
        handler: ({ state, range, chain }) => {
          const line = state.doc.resolve(range.from).parent;
          const { tr } = state;
          tr.delete(range.from, range.to);
          if (!lineToToggle(tr, line.type.name === 'heading' ? (line.attrs.level as number) : null)) {
            chain().setDetails().run();
            return;
          }
          foldSection(tr);
        },
      }),
      new InputRule({
        find: /^(#{1,6})\s$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== 'detailsSummary') return null;
          const { tr } = state;
          tr.delete(range.from, range.to);
          tr.setNodeMarkup($from.before(), undefined, { ...$from.parent.attrs, level: match[1]!.length });
        },
      }),
    ];
  },
});

// inline code can be bold, italic, struck through or coloured like any other text, as it can in notion and
// in markdown. tiptap's own code shuts every other mark out
const InlineCode = Code.extend({ excludes: '' });

export function createExtensions(options: ExtensionOptions): AnyExtension[] {
  return [
    BlockIds,
    BlockBackground,
    TextAlignment,
    TextDirection,
    Spelling,
    RepeatingTasks,
    EmbedTitle,
    CodePreview,
    SoftBreak,
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        protocols: ['http', 'https', 'mailto', 'file'],
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
      },
      dropcursor: { color: 'var(--accent)', width: 2 },
      // no empty line is kept at the end of every page, ClickBelow adds one when the space under it is clicked
      trailingNode: false,
      codeBlock: false,
      code: false,
      blockquote: false,
    }),
    Quote,
    LetteredShortcut,
    ToggleShortcut,
    InlineCode,
    CodeBlock,
    Highlight,
    TextColor,
    CommentMark,
    RawBlock,
    ...mathExtensions(),
    MathViewTracker,
    Tags(options.openTag),
    TaskList,
    TaskItem.configure({ nested: true }),
    IndentedLines,
    DividerKeys,
    LineEdges,
    KeepTab,
    // columns are dragged wider or narrower at their edges, the widths are kept in the file
    Table.configure({ resizable: true, cellMinWidth: 60, lastColumnResizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    Placeholder.configure({
      showOnlyCurrent: true,
      includeChildren: false,
      placeholder: ({ node, editor }) => {
        if (node.type.name === 'heading') return t('editor.headingPlaceholder', { level: node.attrs.level });
        if (node.type.name === 'detailsSummary')
          return node.attrs.level
            ? t('editor.headingPlaceholder', { level: node.attrs.level })
            : t('editor.toggleTitlePlaceholder');
        if (options.placeholder) return editor.isEmpty ? options.placeholder() : '';
        if (editor.isEmpty) return t('editor.placeholderEmpty');
        return t('editor.placeholder');
      },
    }),
    PageLink.configure({
      getTitle: options.getTitle,
      ...(options.getIcon ? { getIcon: options.getIcon } : {}),
      ...(options.getBlockText ? { getBlockText: options.getBlockText } : {}),
      subscribe: options.subscribe,
      open: options.open,
      findPages: options.findPages,
      createPage: options.createPage,
      ...(options.createsSubpage ? { createsSubpage: options.createsSubpage } : {}),
      resolveTarget: options.resolveTarget,
      createFromTarget: options.createFromTarget,
      renderEmbed: options.renderEmbed,
      ...(options.mountEmbed ? { mountEmbed: options.mountEmbed } : {}),
      ...(options.drawBases ? { drawBases: options.drawBases } : {}),
    }),
    SlashCommand.configure({ createChild: options.createChild, openChild: options.openChild }),
    EmojiSuggest,
    CustomEmojiText,
    Image,
    FileAttachment,
    FileDrop,
    WebEmbed,
    Bookmark,
    LinkMention,
    Callout,
    Columns,
    Column,
    ColumnGrip,
    ColumnKeys,
    ColumnResize,
    Tabs,
    Tab,
    TableOfContents,
    DateMention.configure({
      openDate: options.openDate,
      findPages: options.findPages,
      ...(options.dateMenu ? { dateMenu: options.dateMenu } : {}),
    }),
    Details.configure({ persist: true, HTMLAttributes: { class: 'toggle' } }),
    ToggleSummary,
    DetailsContent,
    FindReplace,
    CopyFromInside,
    PasteOnEmptyLine,
    PasteMenu,
    ClickBelow,
    BlockHandle.configure({ onMenu: options.onBlockMenu }),
    BlockSelect,
    MultiSelect,
    MarkdownPaste.configure({ resolvePage: options.resolvePage }),
  ];
}
