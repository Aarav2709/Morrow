import { Extension, mergeAttributes, Node } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import Suggestion from '@tiptap/suggestion';
import { CalendarDays, FileText } from 'lucide-react';
import { dateKey, parseDateKey } from '../../core/daily';
import { columnWidth } from '../../core/markdown/serialize';
import type { DocNode } from '../../core/model';
import { REPEAT_MARK } from '../../core/repeat';
import { nextRepeat } from '../../core/tasks';
import type { MenuItem } from './SuggestionMenu';
import { renderSuggestion } from './SuggestionMenu';
import { dateLocale, t } from '../i18n';
import { getPreferences } from '../platform/preferences';
import type { DateFormat } from '../platform/preferences';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    columns: {
      setColumns: (count: number) => ReturnType;
    };
  }
}

// side by side blocks, each column holds any blocks
export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column{2,5}',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-columns]' }];
  },

  // the columns share the row through css alone. a count written on the row went stale, prosemirror keeps
  // the row's element when a column is taken away
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns': '', class: 'columns' }), 0];
  },

  addCommands() {
    return {
      setColumns:
        (count) =>
        ({ chain, state }) => {
          const start = state.selection.from;
          return (
            chain()
              .insertContent({
                type: 'columns',
                content: Array.from({ length: Math.min(5, Math.max(2, count)) }, () => ({
                  type: 'column',
                  content: [{ type: 'paragraph' }],
                })),
              })
              // typing carries on in the first column
              .command(({ tr }) => {
                let target: number | null = null;
                tr.doc.nodesBetween(Math.max(0, start - 2), tr.doc.content.size, (node, pos) => {
                  if (target !== null) return false;
                  if (node.type.name === 'column') {
                    target = pos + 2;
                    return false;
                  }
                  return true;
                });
                if (target !== null) tr.setSelection(TextSelection.near(tr.doc.resolve(target)));
                return true;
              })
              .run()
          );
        },
    };
  },
});

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,

  // the column's share of the row, 1 or none being an even share. kept on each column rather than on the
  // row, prosemirror draws a column again when its own attributes change but keeps the row's element
  addAttributes() {
    return {
      width: {
        default: null,
        parseHTML: (element) => columnWidth(element.getAttribute('data-width')),
        renderHTML: (attributes) => {
          const width = columnWidth(attributes.width);
          return width === null ? {} : { 'data-width': String(width), style: `--column-width: ${width}` };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-column]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-column': '', class: 'column' }), 0];
  },
});

// a live list of the page's headings, each one jumps to its section
// every heading gets an id, unique to its editor, so a table of contents can link to it. links inside the
// page are kept when it is saved as a pdf, there they jump to the heading
function headingIds(doc: PMNode, prefix: string): DecorationSet {
  const decorations: Decoration[] = [];
  let index = 0;
  doc.descendants((node, pos) => {
    // the words of a paragraph are never headings, so only blocks are looked through
    if (node.type.name !== 'heading') return !node.isTextblock;
    decorations.push(Decoration.node(pos, pos + node.nodeSize, { id: `${prefix}-${index++}` }));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

let editors = 0;

export const TableOfContents = Node.create<object, { prefix: string }>({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  parseHTML() {
    return [{ tag: 'nav[data-toc]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes(HTMLAttributes, { 'data-toc': '', class: 'toc' })];
  },

  addStorage() {
    return { prefix: `heading-${(editors++).toString(36)}` };
  },

  addProseMirrorPlugins() {
    const prefix = this.storage.prefix;
    return [
      new Plugin<DecorationSet>({
        key: new PluginKey('headingIds'),
        state: {
          init: (_config, state) => headingIds(state.doc, prefix),
          apply: (tr, value) => (tr.docChanged ? headingIds(tr.doc, prefix) : value),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },

  addNodeView() {
    return ({ editor }) => {
      const prefix = (editor.storage as unknown as Record<string, { prefix: string }>).tableOfContents!
        .prefix;
      const dom = document.createElement('nav');
      dom.className = 'toc';
      dom.contentEditable = 'false';
      dom.setAttribute('aria-label', t('slash.items.toc.title'));
      let last = '';
      const render = () => {
        const headings: Array<{ level: number; text: string; pos: number }> = [];
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'heading')
            headings.push({ level: Number(node.attrs.level), text: node.textContent, pos });
          return node.type.name !== 'heading';
        });
        const key = JSON.stringify(headings.map((heading) => [heading.level, heading.text]));
        if (key === last) return;
        last = key;
        dom.replaceChildren();
        if (!headings.length) {
          const empty = document.createElement('p');
          empty.className = 'toc-empty';
          empty.textContent = t('editor.tocEmpty');
          dom.append(empty);
          return;
        }
        headings.forEach((heading, index) => {
          const item = document.createElement('a');
          item.href = `#${prefix}-${index}`;
          item.className = `toc-item toc-${Math.min(3, heading.level)}`;
          item.textContent = heading.text || 'Untitled heading';
          item.addEventListener('click', (event) => {
            event.preventDefault();
            // positions move as the page changes, so the heading is found again by its place in the list
            let seen = 0;
            let target: number | null = null;
            editor.state.doc.descendants((node, pos) => {
              if (target !== null) return false;
              if (node.type.name === 'heading') {
                if (seen === index) target = pos;
                seen++;
                return false;
              }
              return true;
            });
            if (target === null) return;
            const element = editor.view.nodeDOM(target) as HTMLElement | null;
            element?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          dom.append(item);
        });
      };
      render();
      editor.on('update', render);
      return {
        dom,
        stopEvent: (event) => event.type === 'click' || event.type === 'mousedown',
        ignoreMutation: () => true,
        destroy: () => {
          editor.off('update', render);
        },
      };
    };
  },
});

export interface DateMentionOptions {
  openDate: (date: Date) => void;
  // a click on a date shows what can be done with it, its day's note or a reminder
  dateMenu?: (date: Date, anchor: HTMLElement, time: string | null) => void;
  findPages: (query: string) => Array<{ id: string; title: string; path: string }>;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// a date in the format picked in settings. relative reads today, tomorrow or a weekday when it's close
export function describeDate(
  key: string,
  today = new Date(),
  format: DateFormat = getPreferences().dateFormat,
): string {
  const date = parseDateKey(key);
  if (!date) return key;
  const pad = (value: number) => String(value).padStart(2, '0');
  const [year, month, day] = [String(date.getFullYear()), pad(date.getMonth() + 1), pad(date.getDate())];
  switch (format) {
    case 'full':
      return date.toLocaleDateString(dateLocale(), { dateStyle: 'full' });
    case 'short':
      return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
    case 'mdy':
      return `${month}/${day}/${year}`;
    case 'dmy':
      return `${day}/${month}/${year}`;
    case 'ymd':
      return `${year}/${month}/${day}`;
    default:
      break;
  }
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((date.getTime() - start.getTime()) / 86_400_000);
  if (days === 0) return t('daily.today');
  if (days === 1) return t('daily.tomorrow');
  if (days === -1) return t('daily.yesterday');
  const sameYear = date.getFullYear() === today.getFullYear();
  return date.toLocaleDateString(dateLocale(), {
    ...(days > 1 && days < 7 ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

// dates the @ menu offers for what was typed, like "fri", "next week" or "2026-12-01"
export function dateSuggestions(query: string, today = new Date()): Date[] {
  const at = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  const text = query.trim().toLowerCase();
  const all: Array<[string, Date]> = [
    ['today', at(0)],
    ['tomorrow', at(1)],
    ['yesterday', at(-1)],
    ['next week', at(7)],
  ];
  for (let offset = 1; offset <= 7; offset++) {
    const date = at(offset);
    all.push([WEEKDAYS[date.getDay()]!, date]);
  }
  const exact = parseDateKey(text);
  if (exact) return [exact];
  const typed = text ? new Date(`${text} ${today.getFullYear()}`) : null;
  const matches = all.filter(
    ([name]) => !text || name.startsWith(text) || name.split(' ').some((word) => word.startsWith(text)),
  );
  const dates = matches.map(([, date]) => date);
  if (typed && !Number.isNaN(typed.getTime()) && /\d/.test(text)) dates.unshift(typed);
  const seen = new Set<string>();
  return dates
    .filter((date) => {
      const key = dateKey(date);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, text ? 6 : 4);
}

// a time typed after a date, 17:05, 5:05pm or 5pm, as hh:mm. null when the words end in no time
export function typedTime(query: string): { rest: string; time: string } | null {
  const match = /\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(query);
  if (!match || (!match[2] && !match[3])) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (half && (hour < 1 || hour > 12)) return null;
  if (half === 'pm' && hour < 12) hour += 12;
  if (half === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return { rest: query.slice(0, match.index), time: `${pad(hour)}:${pad(minute)}` };
}

// a time as this computer writes it, 05:05 PM or 17:05
export function describeTime(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(2000, 0, 1, hour ?? 0, minute ?? 0).toLocaleTimeString(dateLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
}

const VALID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const describeMention = (date: string, time: unknown) =>
  typeof time === 'string' && VALID_TIME.test(time)
    ? `${describeDate(date)} ${describeTime(time)}`
    : describeDate(date);

// @today and friends, a date that opens that day's note
// a date as it reads in a page, with the day it runs to and a mark when it repeats
function describeRange(node: PMNode): string {
  const start = describeMention(String(node.attrs.date), node.attrs.time);
  const { date, end: last, endTime } = node.attrs;
  // one that ends the day it starts names the day once
  const end = !last
    ? ''
    : ` → ${last === date && endTime ? describeTime(String(endTime)) : describeMention(String(last), endTime)}`;
  return `${start}${end}${node.attrs.repeat ? ` ${REPEAT_MARK}` : ''}`;
}

// ticking off a repeating task in the page adds its next time just above it, as the tasks view does
export const RepeatingTasks = Extension.create({
  name: 'repeatingTasks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('repeatingTasks'),
        appendTransaction(transactions, oldState, newState) {
          if (
            !transactions.some((tr) => tr.docChanged) ||
            transactions.some((tr) => tr.getMeta('repeatingTasks'))
          )
            return null;
          const mapping = new Mapping();
          for (const tr of transactions) mapping.appendMapping(tr.mapping);
          const back = mapping.invert();
          const added: Array<{ pos: number; node: PMNode }> = [];
          newState.doc.descendants((node, pos) => {
            if (node.type.name !== 'taskItem') return true;
            if (node.attrs.checked !== true) return true;
            let repeats = false;
            node.firstChild?.forEach((child) => {
              if (child.type.name === 'dateMention' && child.attrs.repeat) repeats = true;
            });
            if (!repeats) return true;
            const before = oldState.doc.nodeAt(back.map(pos));
            if (before?.type.name !== 'taskItem' || before.attrs.checked === true) return true;
            const next = nextRepeat(node.toJSON() as DocNode, new Date());
            if (next) added.push({ pos, node: newState.schema.nodeFromJSON(next) });
            return true;
          });
          if (!added.length) return null;
          const tr = newState.tr.setMeta('repeatingTasks', true);
          for (const { pos, node } of added.reverse()) tr.insert(pos, node);
          return tr;
        },
      }),
    ];
  },
});

export const DateMention = Node.create<DateMentionOptions>({
  name: 'dateMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { openDate: () => {}, findPages: () => [] };
  },

  addAttributes() {
    return {
      date: {
        default: null,
        parseHTML: (element) => element.getAttribute('datetime')?.slice(0, 10) ?? null,
      },
      // a time of day written with the date, @today 17:05
      time: {
        default: null,
        parseHTML: (element) => {
          const time = element.getAttribute('datetime')?.slice(11, 16) ?? '';
          return VALID_TIME.test(time) ? time : null;
        },
      },
      // the day and time it runs until, and how it repeats, see core/repeat
      end: { default: null, parseHTML: (element) => element.getAttribute('data-end') },
      endTime: { default: null, parseHTML: (element) => element.getAttribute('data-end-time') },
      repeat: { default: null, parseHTML: (element) => element.getAttribute('data-repeat') },
    };
  },

  parseHTML() {
    return [{ tag: 'time[datetime]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'time',
      mergeAttributes(HTMLAttributes, {
        class: 'date-mention',
        datetime: node.attrs.time ? `${node.attrs.date}T${node.attrs.time}` : node.attrs.date,
        ...(node.attrs.end ? { 'data-end': node.attrs.end } : {}),
        ...(node.attrs.endTime ? { 'data-end-time': node.attrs.endTime } : {}),
        ...(node.attrs.repeat ? { 'data-repeat': node.attrs.repeat } : {}),
      }),
      describeRange(node),
    ];
  },

  renderText({ node }) {
    return describeRange(node);
  },

  addNodeView() {
    return ({ node }) => {
      let current = node;
      const dom = document.createElement('button');
      dom.type = 'button';
      dom.className = 'date-mention';
      dom.contentEditable = 'false';
      const paint = () => {
        const key = String(current.attrs.date ?? '');
        dom.textContent = `@${describeRange(current)}`;
        dom.title = [
          t('editor.openNoteFor', {
            date: parseDateKey(key)?.toLocaleDateString(dateLocale(), { dateStyle: 'full' }) ?? key,
          }),
          current.attrs.repeat ? `${REPEAT_MARK} ${String(current.attrs.repeat)}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        const date = parseDateKey(key);
        const today = dateKey(new Date());
        dom.classList.toggle('is-past', !!date && key < today);
        dom.classList.toggle('is-today', key === today);
      };
      paint();
      dom.addEventListener('click', (event) => {
        event.preventDefault();
        const date = parseDateKey(String(current.attrs.date ?? ''));
        if (!date) return;
        const time = typeof current.attrs.time === 'string' ? current.attrs.time : null;
        if (this.options.dateMenu) this.options.dateMenu(date, dom, time);
        else this.options.openDate(date);
      });
      return {
        dom,
        update(updated) {
          if (updated.type !== current.type) return false;
          current = updated;
          paint();
          return true;
        },
      };
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    const mentionItems = (query: string): MenuItem[] => {
      if (query.length > 30 || /^\s/.test(query)) return [];
      // @today 17:05 keeps the time with the date
      const timed = typedTime(query);
      const days = timed ? dateSuggestions(timed.rest) : dateSuggestions(query);
      const dates: MenuItem[] = days.map((date) => ({
        id: `date:${dateKey(date)}${timed ? `T${timed.time}` : ''}`,
        title: describeMention(dateKey(date), timed?.time),
        description: date.toLocaleDateString(dateLocale(), {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
        icon: CalendarDays,
      }));
      const pages: MenuItem[] = options
        .findPages(query.trim())
        .slice(0, 5)
        .map((page) => ({
          id: `page:${page.id}`,
          title: page.title,
          ...(page.path ? { description: page.path } : {}),
          icon: FileText,
        }));
      return [...dates, ...pages];
    };
    return [
      Suggestion<MenuItem, MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey('dateMentionSuggestion'),
        char: '@',
        allowSpaces: true,
        // an @ followed by a space or by words that match no date or page is just an @ in a sentence, so
        // the menu goes away and doesn't come back when the cursor returns there
        allow: ({ state, range }) =>
          state.selection.$from.parent.type.name !== 'codeBlock' &&
          mentionItems(state.doc.textBetween(range.from + 1, range.to, ' ')).length > 0,
        items: ({ query }) => mentionItems(query),
        command: ({ editor, range, props }) => insertMention(editor, range, props),
        render: renderSuggestion(
          () => t('editor.mentionDateOrPage'),
          () => t('editor.nothingMatches'),
        ),
      }),
    ];
  },
});

function insertMention(editor: Editor, range: { from: number; to: number }, item: MenuItem): void {
  const [date, time] = item.id.slice(5).split('T');
  const node = item.id.startsWith('date:')
    ? { type: 'dateMention', attrs: { date, time: time ?? null } }
    : { type: 'pageLink', attrs: { id: item.id.slice(5), label: item.title } };
  editor
    .chain()
    .focus()
    .insertContentAt(range, [node, { type: 'text', text: ' ' }])
    .run();
}
