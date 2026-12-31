import { Extension } from '@tiptap/core';
import type { Editor, Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import {
  CalendarDays,
  Columns2,
  PanelTop,
  Columns3,
  Columns4,
  ListTree,
  Workflow,
  ChevronRight,
  Highlighter,
  LayoutDashboard,
  PenLine,
  Waypoints,
  Sigma,
  Table2,
  Code2,
  ImageIcon,
  Info,
  Paperclip,
  Heading1,
  Heading2,
  Heading,
  Heading3,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Table,
  Clapperboard,
  FilePlus,
  MousePointerClick,
} from 'lucide-react';
import { ListLettered } from './icons';
import { newButtonSource, openNewButtonBlock } from './ButtonBlock';
import type { CanvasMode } from '../../core/canvas';
import { foldText } from '../../core/search';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n';
import { pickFiles } from '../platform/files';
import { openDialog } from '../ui';
import { promptEmbed } from './PasteMenu';
import { editMathNear } from './Extras';
import { foldSection, lineToToggle } from './foldSection';
import { insertFiles, insertStored } from './Media';
import type { MenuItem } from './SuggestionMenu';
import { renderSuggestion } from './SuggestionMenu';
import { addDivider, listItemAtCursor, turnListItem } from './turnInto';
import type { TurnTarget } from './turnInto';

interface BlockItem extends MenuItem {
  keywords: string;
  run: (editor: Editor, range: Range, options: SlashOptions) => void;
}

export interface SlashOptions {
  // makes a subpage of the open page and returns its id, used for subpages, databases and canvases
  createChild: (kind: 'page' | 'database' | 'canvas' | CanvasMode) => string | null;
  // opens the subpage /page made, to write its title, the way notion does
  openChild?: (id: string) => void;
}

// what the link says until the page has a title
const LINK_LABELS = {
  database: 'Database',
  canvas: 'Canvas',
  mindmap: 'Mind map',
  handwriting: 'Handwriting',
};

const linkChild = (
  editor: Editor,
  range: Range,
  options: SlashOptions,
  kind: 'database' | 'canvas' | CanvasMode,
  embed = false,
) => {
  const id = options.createChild(kind);
  if (!id) return;
  const label = LINK_LABELS[kind];
  chain(editor, range)
    .insertContent([
      { type: 'pageLink', attrs: embed ? { id, label, embed: true } : { id, label } },
      { type: 'text', text: ' ' },
    ])
    .run();
};

import { pluginBlocks } from '../plugins/registry';
import { SAMPLE_BASE } from './bases';
import { insertTable } from './inserts';

const SAMPLE_DIAGRAM = `flowchart LR
  Idea --> Draft --> Review
  Review -->|changes| Draft
  Review --> Done`;

const chain = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

// in the first line of a list item a block command changes only that item, the rest of the list stays.
// asking a list item for the list it is already in is left to the usual toggle, which takes it out
const turnItem = (editor: Editor, range: Range, target: TurnTarget): boolean => {
  const item = listItemAtCursor(editor);
  if (item === null) return false;
  const list = editor.state.doc.resolve(item).parent.type.name;
  const kind =
    list === 'orderedList' && editor.state.doc.resolve(item).parent.attrs.type === 'a'
      ? 'letteredList'
      : list;
  if (kind === target.kind) return false;
  chain(editor, range).run();
  turnListItem(editor, item, target);
  return true;
};

// a line with words becomes the title of a toggle that takes in what is under it. an empty one is a new toggle
const toggleLine = (editor: Editor, range: Range, level: number | null = null): boolean => {
  const line = editor.state.doc.resolve(range.from).parent;
  if (line.content.size <= range.to - range.from) return false;
  return chain(editor, range)
    .command(({ tr }) => {
      if (!lineToToggle(tr, level)) return false;
      foldSection(tr);
      return true;
    })
    .run();
};

export const BLOCK_ITEMS: BlockItem[] = [
  {
    id: 'text',
    title: 'Text',
    description: 'Plain paragraph',
    icon: Pilcrow,
    keywords: 'paragraph plain',
    run: (e, r) => turnItem(e, r, { kind: 'paragraph' }) || chain(e, r).setParagraph().run(),
  },
  {
    id: 'h1',
    title: 'Heading 1',
    description: 'Large section heading',
    icon: Heading1,
    hint: '#',
    keywords: 'title h1',
    run: (e, r) =>
      turnItem(e, r, { kind: 'heading', level: 1 }) || chain(e, r).setHeading({ level: 1 }).run(),
  },
  {
    id: 'h2',
    title: 'Heading 2',
    description: 'Medium heading',
    icon: Heading2,
    hint: '##',
    keywords: 'subtitle h2',
    run: (e, r) =>
      turnItem(e, r, { kind: 'heading', level: 2 }) || chain(e, r).setHeading({ level: 2 }).run(),
  },
  {
    id: 'h3',
    title: 'Heading 3',
    description: 'Small heading',
    icon: Heading3,
    hint: '###',
    keywords: 'h3',
    run: (e, r) =>
      turnItem(e, r, { kind: 'heading', level: 3 }) || chain(e, r).setHeading({ level: 3 }).run(),
  },
  ...([4, 5, 6] as const).map((level) => ({
    id: `h${level}`,
    title: `Heading ${level}`,
    description: 'A smaller heading, for deeper sections',
    icon: Heading,
    hint: '#'.repeat(level),
    keywords: `h${level} subheading`,
    run: (e: Editor, r: Range) =>
      turnItem(e, r, { kind: 'heading', level }) || chain(e, r).setHeading({ level }).run(),
  })),
  {
    id: 'bullet',
    title: 'Bulleted list',
    description: 'Simple list',
    icon: List,
    hint: '-',
    keywords: 'unordered ul bullet',
    run: (e, r) => turnItem(e, r, { kind: 'bulletList' }) || chain(e, r).toggleBulletList().run(),
  },
  {
    id: 'ordered',
    title: 'Numbered list',
    description: 'List with numbers',
    icon: ListOrdered,
    hint: '1.',
    keywords: 'ordered ol',
    run: (e, r) => turnItem(e, r, { kind: 'orderedList' }) || chain(e, r).toggleOrderedList().run(),
  },
  {
    id: 'lettered',
    title: 'Lettered list',
    description: 'List counted a, b, c',
    icon: ListLettered,
    hint: 'a.',
    keywords: 'alphabetical letters outline abc',
    run: (e, r) =>
      turnItem(e, r, { kind: 'letteredList' }) ||
      chain(e, r).toggleOrderedList().updateAttributes('orderedList', { type: 'a' }).run(),
  },
  {
    id: 'task',
    title: 'Checklist',
    description: 'Track tasks',
    icon: ListChecks,
    hint: '[ ]',
    keywords: 'todo task checkbox',
    run: (e, r) => turnItem(e, r, { kind: 'taskList' }) || chain(e, r).toggleTaskList().run(),
  },
  {
    id: 'quote',
    title: 'Quote',
    description: 'Quotation or callout',
    icon: Quote,
    hint: '"',
    keywords: 'blockquote citation',
    run: (e, r) => turnItem(e, r, { kind: 'blockquote' }) || chain(e, r).setBlockquote().run(),
  },
  {
    id: 'code',
    title: 'Code block',
    description: 'Monospaced code',
    icon: Code2,
    hint: '```',
    keywords: 'snippet pre',
    run: (e, r) => turnItem(e, r, { kind: 'codeBlock' }) || chain(e, r).setCodeBlock().run(),
  },
  {
    id: 'divider',
    title: 'Divider',
    description: 'Horizontal line',
    icon: Minus,
    hint: '---',
    keywords: 'hr rule separator line',
    run: (e, r) => chain(e, r).command(addDivider).run(),
  },
  {
    id: 'callout',
    title: 'Callout',
    description: 'Highlighted note',
    icon: Info,
    keywords: 'note tip warning aside alert',
    run: (e, r) => chain(e, r).setCallout().run(),
  },
  {
    id: 'toggle',
    title: 'Toggle',
    description: 'Content that folds away',
    icon: ChevronRight,
    hint: '>',
    keywords: 'details collapse fold accordion',
    run: (e, r) => turnItem(e, r, { kind: 'toggle' }) || toggleLine(e, r) || chain(e, r).setDetails().run(),
  },
  ...([1, 2, 3, 4, 5, 6] as const).map((level) => ({
    id: `toggleH${level}`,
    title: `Toggle heading ${level}`,
    description: 'A heading that folds its section away',
    icon: ChevronRight,
    keywords: `toggle heading h${level} collapse fold section`,
    run: (e: Editor, r: Range) => {
      if (turnItem(e, r, { kind: 'toggle', level }) || toggleLine(e, r, level)) return;
      chain(e, r)
        .setDetails()
        .command(({ tr }) => {
          // the title is the line the cursor is now on
          const { $from } = tr.selection;
          if ($from.parent.type.name !== 'detailsSummary') return false;
          tr.setNodeMarkup($from.before(), undefined, { ...$from.parent.attrs, level });
          // open, so enter after the title goes into the section
          const details = $from.node(-1);
          tr.setNodeMarkup($from.before(-1), undefined, { ...details.attrs, open: true });
          return true;
        })
        .run();
    },
  })),
  {
    id: 'image',
    title: 'Image',
    description: 'Picture from your computer',
    icon: ImageIcon,
    keywords: 'picture photo upload',
    run: (e, r) => {
      chain(e, r).run();
      void pickFiles('image/*', true).then((files) => insertFiles(e, files));
    },
  },
  {
    id: 'file',
    title: 'File',
    description: 'One from this vault or a new one',
    icon: Paperclip,
    keywords: 'files attachment upload pdf document',
    run: (e, r) => {
      chain(e, r).run();
      openDialog({ kind: 'files', many: true, onPick: (files) => insertStored(e, files) });
    },
  },
  {
    id: 'table',
    title: 'Table',
    description: 'Rows and columns',
    icon: Table,
    keywords: 'grid spreadsheet',
    run: (e, r) => {
      chain(e, r).run();
      insertTable(e);
    },
  },
  {
    id: 'math',
    title: 'Equation block',
    description: 'Display maths in LaTeX',
    icon: Sigma,
    hint: '$$',
    keywords: 'math equation latex katex tex formula',
    run: (e, r) => {
      chain(e, r)
        .insertContent({ type: 'blockMath', attrs: { latex: '' } })
        .run();
      // the formula opens for typing straight away
      editMathNear(e, r.from);
    },
  },
  {
    id: 'inlineMath',
    title: 'Equation inline',
    description: 'Maths inside a sentence',
    icon: Sigma,
    hint: '$…$',
    keywords: 'math equation latex inline',
    // inserted at the slash itself, then opened for typing like a block formula
    run: (e, r) => {
      chain(e, r)
        .insertContent({ type: 'inlineMath', attrs: { latex: '' } })
        .run();
      editMathNear(e, r.from);
    },
  },
  {
    id: 'highlight',
    title: 'Highlight',
    description: 'Mark text to find it again',
    icon: Highlighter,
    hint: '==',
    keywords: 'mark marker yellow',
    run: (e, r) => chain(e, r).toggleHighlight().run(),
  },
  {
    id: 'page',
    title: 'Page',
    description: 'A new page inside this one',
    icon: FilePlus,
    keywords: 'subpage new child note document',
    run: (e, r, options) => {
      const id = options.createChild('page');
      if (!id) return;
      // a line of its own linking to the new page, which then opens to be written in
      chain(e, r)
        .insertContent({ type: 'pageLink', attrs: { id, label: '' } })
        .run();
      options.openChild?.(id);
    },
  },
  {
    id: 'database',
    title: 'Database',
    description: 'Table, board and calendar of pages',
    icon: Table2,
    keywords: 'collection kanban board calendar gallery table',
    run: (e, r, options) => linkChild(e, r, options, 'database'),
  },
  {
    id: 'canvas',
    title: 'Canvas',
    description: 'Cards and arrows on a whiteboard',
    icon: LayoutDashboard,
    keywords: 'whiteboard board diagram',
    run: (e, r, options) => linkChild(e, r, options, 'canvas'),
  },
  {
    id: 'mindMap',
    title: 'Mind map',
    description: 'Topics branching out from the middle',
    icon: Waypoints,
    keywords: 'mind map tree brainstorm topics branches',
    run: (e, r, options) => linkChild(e, r, options, 'mindmap'),
  },
  {
    id: 'handwriting',
    title: 'Handwriting',
    description: 'Paper to write and sketch on with a pen',
    icon: PenLine,
    keywords: 'handwriting pen stylus ink sketch draw notebook paper',
    run: (e, r, options) => linkChild(e, r, options, 'handwriting'),
  },
  {
    id: 'inlineDatabase',
    title: 'Inline database',
    description: 'A database shown right on this page',
    icon: Table2,
    keywords: 'inline table board embedded view',
    run: (e, r, options) => linkChild(e, r, options, 'database', true),
  },
  {
    id: 'linkedView',
    title: 'Linked view of database',
    description: 'A view of a database from elsewhere, set out its own way',
    icon: Table2,
    keywords: 'linked view database filtered gallery board table embed existing',
    // the page asks which database, then makes a view of it for this page
    run: (e, r) => {
      chain(e, r).run();
      const pos = e.state.selection.from;
      const at = e.view.coordsAtPos(pos);
      e.view.dom.dispatchEvent(
        new CustomEvent('morrow:linked-view', {
          detail: { pos, rect: new DOMRect(at.left, at.top, 1, at.bottom - at.top) },
        }),
      );
    },
  },
  {
    id: 'inlineCanvas',
    title: 'Inline canvas',
    description: 'A whiteboard shown right on this page',
    icon: LayoutDashboard,
    keywords: 'inline whiteboard drawing sketch embedded board',
    run: (e, r, options) => linkChild(e, r, options, 'canvas', true),
  },
  {
    id: 'columns2',
    title: '2 columns',
    description: 'Put blocks side by side',
    icon: Columns2,
    keywords: 'columns layout side by side split',
    run: (e, r) => chain(e, r).setColumns(2).run(),
  },
  {
    id: 'columns3',
    title: '3 columns',
    description: 'Three blocks side by side',
    icon: Columns3,
    keywords: 'columns layout side by side split',
    run: (e, r) => chain(e, r).setColumns(3).run(),
  },
  {
    id: 'columns4',
    title: '4 columns',
    description: 'Four blocks side by side',
    icon: Columns4,
    keywords: 'columns layout side by side split wide',
    run: (e, r) => chain(e, r).setColumns(4).run(),
  },
  {
    id: 'columns5',
    title: '5 columns',
    description: 'Five blocks side by side',
    icon: Columns4,
    keywords: 'columns layout side by side split wide',
    run: (e, r) => chain(e, r).setColumns(5).run(),
  },
  {
    id: 'tabs',
    title: 'Tabs',
    description: 'Sections shown one at a time, under tabs',
    icon: PanelTop,
    keywords: 'tabs layout sections switch',
    run: (e, r) => chain(e, r).setTabs().run(),
  },
  {
    id: 'toc',
    title: 'Table of contents',
    description: 'Every heading on this page',
    icon: ListTree,
    keywords: 'toc outline contents headings index',
    run: (e, r) => chain(e, r).insertContent({ type: 'tableOfContents' }).run(),
  },
  {
    id: 'button',
    title: 'Button',
    description: 'Runs steps when clicked, like Notion buttons',
    icon: MousePointerClick,
    keywords: 'button action automation click insert template webhook',
    run: (e, r) => {
      chain(e, r)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'button' },
          content: [{ type: 'text', text: newButtonSource() }],
        })
        .run();
      openNewButtonBlock(e);
    },
  },
  {
    id: 'base',
    title: 'Base',
    description: 'A live table of pages, like Obsidian Bases',
    icon: Table2,
    keywords: 'base bases obsidian query dataview view filter pages table cards',
    run: (e, r) =>
      chain(e, r)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'base' },
          content: [{ type: 'text', text: SAMPLE_BASE }],
        })
        .run(),
  },
  {
    id: 'diagram',
    title: 'Diagram',
    description: 'Flowcharts and more with Mermaid',
    icon: Workflow,
    keywords: 'mermaid flowchart sequence gantt chart graph uml',
    run: (e, r) =>
      chain(e, r)
        .insertContent({
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [{ type: 'text', text: SAMPLE_DIAGRAM }],
        })
        .run(),
  },
  {
    id: 'date',
    title: 'Date',
    description: 'Mention a day, like @tomorrow',
    icon: CalendarDays,
    hint: '@',
    keywords: 'date day today tomorrow reminder mention due',
    run: (e, r) => chain(e, r).insertContent('@').run(),
  },
  {
    id: 'embedMedia',
    title: 'Embed',
    description: 'A website, a YouTube video, or a picture, sound, video or folder on this computer',
    icon: Clapperboard,
    keywords: 'youtube video audio sound music picture folder path local file embed website iframe web',
    run: (e, r) => {
      chain(e, r).run();
      promptEmbed(e);
    },
  },
  {
    id: 'embed',
    title: 'Embed a page',
    description: 'Show another page inside this one',
    icon: Link2,
    hint: '![[',
    keywords: 'transclude include synced block mirror',
    run: (e, r) => chain(e, r).insertContent('![[').run(),
  },
  {
    id: 'link',
    title: 'Link to page',
    description: 'Mention another page',
    icon: Link2,
    hint: '[[',
    keywords: 'mention reference wiki',
    run: (e, r) => chain(e, r).insertContent('[[').run(),
  },
];

export function getLocalizedBlocks(): BlockItem[] {
  return [...BLOCK_ITEMS.map(localized), ...pluginBlocks()];
}

function localized(item: BlockItem): BlockItem {
  const titleKey = `slash.items.${item.id}.title` as TranslationKey;
  const descKey = `slash.items.${item.id}.description` as TranslationKey;
  const kwKey = `slash.items.${item.id}.keywords` as TranslationKey;
  const title = t(titleKey);
  const description = t(descKey);
  const localizedKw = t(kwKey);
  const keywords =
    localizedKw && localizedKw !== kwKey ? `${item.keywords ?? ''} ${localizedKw}` : item.keywords;
  return {
    ...item,
    title: title && title !== titleKey ? title : item.title,
    description: description && description !== descKey ? description : item.description,
    keywords,
  };
}

// the groups the menu shows before you type, in this order
const SECTIONS: Array<[string, string[], TranslationKey]> = [
  [
    'basic',
    [
      'text',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'bullet',
      'ordered',
      'lettered',
      'task',
      'toggle',
      'toggleH1',
      'toggleH2',
      'toggleH3',
      'toggleH4',
      'toggleH5',
      'toggleH6',
      'quote',
      'callout',
      'divider',
      'code',
    ],
    'slash.sections.basic',
  ],
  ['media', ['image', 'file', 'embedMedia'], 'slash.sections.media'],
  [
    'layout',
    ['columns2', 'columns3', 'columns4', 'columns5', 'tabs', 'table', 'toc'],
    'slash.sections.layout',
  ],
  [
    'pagesAndData',
    [
      'link',
      'embed',
      'date',
      'database',
      'inlineDatabase',
      'linkedView',
      'canvas',
      'inlineCanvas',
      'mindMap',
      'handwriting',
    ],
    'slash.sections.pagesAndData',
  ],
  [
    'mathsAndDiagrams',
    ['math', 'inlineMath', 'diagram', 'base', 'highlight'],
    'slash.sections.mathsAndDiagrams',
  ],
];

function grouped(): BlockItem[] {
  const items = getLocalizedBlocks();
  const placed = new Set<string>();
  const out: BlockItem[] = [];
  for (const [, ids, sectionKey] of SECTIONS) {
    const sectionName = t(sectionKey);
    for (const id of ids) {
      const item = items.find((candidate) => candidate.id === id);
      if (item) {
        out.push({ ...item, section: sectionName });
        placed.add(id);
      }
    }
  }
  // anything not given a group still shows, at the end
  const moreName = t('slash.sections.more');
  for (const item of items) if (!placed.has(item.id)) out.push({ ...item, section: moreName });
  return out;
}

// blocks whose name matches come before blocks that only match a keyword, so /diagram finds the diagram
export function filterBlocks(query: string): BlockItem[] {
  const folded = foldText(query.trim());
  if (!folded) return grouped();
  const words = folded.split(/\s+/);
  const items = getLocalizedBlocks();
  const rank = (item: BlockItem): number => {
    const title = foldText(item.title);
    if (title.startsWith(folded)) return 0;
    if (title.includes(folded)) return 1;
    const haystack = `${title} ${foldText(item.keywords ?? '')}`;
    return words.every((word) => haystack.includes(word)) ? 2 : -1;
  };
  return items
    .map((item) => ({ item, score: rank(item) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.item);
}

// runs what was picked in the menu. plugin items are listed next to the built-in ones, so they are looked
// up there too, or picking one would leave the typed slash and do nothing
export function runSlashItem(editor: Editor, range: Range, id: string, options: SlashOptions): void {
  const item =
    BLOCK_ITEMS.find((candidate) => candidate.id === id) ??
    pluginBlocks().find((candidate) => candidate.id === id);
  item?.run(editor, range, options);
}

const slashItems = (query: string): MenuItem[] =>
  query.length > 40 || /^\s|\s{2}/.test(query) ? [] : filterBlocks(query).slice(0, 40);

export const SlashCommand = Extension.create<SlashOptions>({
  name: 'slashCommand',
  addOptions() {
    return { createChild: () => null };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      Suggestion<MenuItem, MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey('slashCommand'),
        char: '/',
        startOfLine: false,
        // names like "2 columns" have spaces, a sentence typed after a slash simply finds nothing
        allowSpaces: true,
        // a slash followed by a space or by words no block is called is just a slash in a sentence, so the
        // menu goes away and doesn't come back when the cursor returns there
        allow: ({ state, range }) => {
          const parent = state.selection.$from.parent;
          if (parent.type.name === 'codeBlock') return false;
          return slashItems(state.doc.textBetween(range.from + 1, range.to, ' ')).length > 0;
        },
        items: ({ query }) => slashItems(query),
        command: ({ editor, range, props }) => runSlashItem(editor, range, String(props.id), options),
        render: renderSuggestion(
          () => t('slash.menu.insertBlock'),
          () => t('slash.menu.noMatchingBlocks'),
          'insert',
        ),
      }),
    ];
  },
});
