import { formatRepeat, parseRepeat, REPEAT_MARK } from '../repeat';
import MarkdownIt from 'markdown-it';
import type { StateBlock, StateInline, Token } from 'markdown-it';
import { commentMark, readCommentTag } from '../comments';
import { pageHref } from '../links';
import { BACKGROUND_HEX, calloutTone, COLORS, emptyDoc, nearestColor, TEXT_HEX } from '../model';
import type { DocMark, DocNode, PageId } from '../model';
import { inlineText } from '../doc';
import {
  ALIGN_PATTERN,
  BOOKMARK_PATTERN,
  MENTION_TITLE,
  BACKGROUND_PATTERN,
  CAPTION_PATTERN,
  EMBED_TITLE_COMMENT,
  PREVIEW_COMMENT,
  calloutIcon,
  columnWidth,
  LETTERS_COMMENT,
  LARGE_QUOTE_COMMENT,
  HEADER_COLUMN,
  imageWidth,
  toggleLevel,
} from './serialize';
import { blockBackground, COLUMN_WIDTHS_PATTERN, MERGED_CELLS_PATTERN } from './serialize';
import type { CellSpan } from './serialize';

export interface ParseOptions {
  // resolves a [[wiki link]] target, a title or a path inside the vault, to a page id
  resolvePage?: (target: string) => PageId | null;
  // resolves relative links such as notion exports use between pages
  resolveLink?: (href: string) => PageId | null;
  // resolves image and file paths, and ![[embeds]], to stored files
  resolveFile?: (href: string) => { fileId: string; name: string; image: boolean } | null;
  // links to pages that do not exist yet stay live and create the page when followed, on by default
  keepUnresolved?: boolean;
}

export interface WikiLink {
  target: string;
  anchor: string | null;
  alias: string | null;
  embed: boolean;
}

const md = new MarkdownIt('commonmark', { html: true }).enable(['table', 'strikethrough']);
md.inline.ruler.before('link', 'wikilink', wikiLinkRule);
md.inline.ruler.after('backticks', 'math_inline', mathInlineRule);
md.inline.ruler.after('strikethrough', 'highlight', highlightRule);
md.block.ruler.before('fence', 'math_block', mathBlockRule, {
  alt: ['paragraph', 'reference', 'blockquote', 'list'],
});

const MAX_INPUT = 5_000_000;
// a checkbox is [ ] or [x], and notion's exports also write an empty box as [] or with a non-breaking space
const TASK_PREFIX = /^\[([ \u00a0xX]?)\](?:\s+|$)/;
// obsidian callouts and github alerts: > [!type]+ optional title
const CALLOUT = /^\[!([A-Za-z][\w-]{0,30})(?:\|([^\]\n]{0,200}))?\]([+-]?)[ \t]*/;
const WIKI = /^(!?)\[\[([^[\]\n]{0,400}?)\]\]/;

// [[target#anchor|alias]] and ![[embed]], before markdown links so the brackets are not read as one
function wikiLinkRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  const first = state.src.charCodeAt(start);
  if (first !== 0x21 && first !== 0x5b) return false;
  const match = WIKI.exec(state.src.slice(start, Math.min(state.posMax, start + 810)));
  if (!match) return false;
  if (!silent) {
    const token = state.push('wikilink', '', 0);
    token.meta = { ...parseWikiLink(match[2]!, match[1] === '!') };
    token.markup = match[0];
  }
  state.pos += match[0].length;
  return true;
}

export function parseWikiLink(inner: string, embed: boolean): WikiLink {
  // tables escape the alias bar as \|
  const bar = inner.search(/\\?\|/);
  const head = bar === -1 ? inner : inner.slice(0, bar);
  const alias = bar === -1 ? null : inner.slice(bar).replace(/^\\?\|/, '');
  const hash = head.indexOf('#');
  return {
    target: (hash === -1 ? head : head.slice(0, hash)).trim(),
    anchor: hash === -1 ? null : head.slice(hash + 1).trim(),
    alias: alias === null ? null : alias.trim(),
    embed,
  };
}

// $inline$ with the usual rules that keep prices like $5 and $10 as text
function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const { src } = state;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x24) return false;
  const display = src.charCodeAt(start + 1) === 0x24;
  const open = display ? 2 : 1;
  const next = src[start + open];
  if (!next || /\s/.test(next) || next === '$') return false;
  const closer = display ? '$$' : '$';
  let end = src.indexOf(closer, start + open);
  while (end !== -1 && src[end - 1] === '\\') end = src.indexOf(closer, end + 1);
  if (end === -1 || end + open > state.posMax) return false;
  const content = src.slice(start + open, end);
  if (/\s$/.test(content) || content.includes('\n\n')) return false;
  if (!display && /\d/.test(src[end + 1] ?? '')) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = content;
    token.markup = closer;
  }
  state.pos = end + open;
  return true;
}

// ==highlighted text== as obsidian writes it
function highlightRule(state: StateInline, silent: boolean): boolean {
  const { src } = state;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
  if (src.charCodeAt(start + 2) === 0x3d) return false;
  const end = src.indexOf('==', start + 2);
  if (end === -1 || end + 2 > state.posMax || end === start + 2) return false;
  const inner = src.slice(start + 2, end);
  if (/^\s|\s$/.test(inner) || inner.includes('\n\n')) return false;
  if (!silent) {
    state.push('mark_open', 'mark', 1);
    const max = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push('mark_close', 'mark', -1);
  }
  state.pos = end + 2;
  return true;
}

// $$ on its own line opens a display formula that runs until a line ending in $$
function mathBlockRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  const max = state.eMarks[startLine]!;
  if (!state.src.startsWith('$$', start)) return false;
  const firstRest = state.src.slice(start + 2, max).trim();
  let line = startLine;
  const parts: string[] = [];
  if (firstRest.endsWith('$$') && firstRest.length >= 2) {
    parts.push(firstRest.slice(0, -2));
  } else {
    if (firstRest) parts.push(firstRest);
    let closed = false;
    while (++line < endLine) {
      const from = state.bMarks[line]! + state.tShift[line]!;
      const to = state.eMarks[line]!;
      if (from < to && state.sCount[line]! < state.blkIndent) break;
      const text = state.src.slice(from, to);
      if (text.trimEnd().endsWith('$$')) {
        const before = text.trimEnd().slice(0, -2);
        if (before.trim()) parts.push(before);
        closed = true;
        break;
      }
      parts.push(state.src.slice(state.bMarks[line]!, to));
    }
    if (!closed) return false;
  }
  if (silent) return true;
  state.line = line + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = parts.join('\n').trim();
  token.map = [startLine, state.line];
  return true;
}

// obsidian's block id: " ^id" at the end of a paragraph, kept on the paragraph rather than in its text
const BLOCK_ID = /[ \t]\^([A-Za-z0-9-]{1,64})[ \t]*$/;

// a paragraph of nothing but <br> is an empty line someone left on purpose, the way morrow writes one
function emptyLine(paragraph: DocNode): void {
  if (paragraph.content?.length === 1 && paragraph.content[0]!.type === 'hardBreak') paragraph.content = [];
}

function takeBlockId(paragraph: DocNode): void {
  const last = paragraph.content?.[paragraph.content.length - 1];
  if (paragraph.type !== 'paragraph' || last?.type !== 'text' || !last.text) return;
  const match = BLOCK_ID.exec(last.text);
  // a paragraph that is only an id belongs to the block before it in obsidian, so it stays as text
  if (!match || (!last.text.slice(0, match.index).trim() && paragraph.content!.length === 1)) return;
  const rest = last.text.slice(0, match.index);
  if (rest) last.text = rest;
  else paragraph.content!.pop();
  paragraph.attrs = { ...paragraph.attrs, blockId: match[1] };
}

export function markdownToDoc(source: string, options: ParseOptions = {}): DocNode {
  const text = source.length > MAX_INPUT ? source.slice(0, MAX_INPUT) : source;
  const tokens = md.parse(text.replace(/\r\n?/g, '\n'), {});
  const root: DocNode = { type: 'doc', content: [] };
  const stack: DocNode[] = [root];
  const top = () => stack[stack.length - 1]!;
  // what a comment morrow writes above a block says about it: its background colour, or a list counted in
  // letters. it goes on the next block at the same level
  let pending: { attrs: Record<string, unknown>; parent: DocNode } | null = null;
  const note = (attrs: Record<string, unknown>) => {
    pending = { attrs: { ...(pending?.parent === top() ? pending.attrs : {}), ...attrs }, parent: top() };
  };
  const push = (node: DocNode) => {
    if (pending?.parent === top()) {
      const { type, ...rest } = pending.attrs;
      node.attrs = { ...node.attrs, ...rest, ...(type && node.type === 'orderedList' ? { type } : {}) };
    }
    pending = null;
    (top().content ??= []).push(node);
  };
  const open = (node: DocNode) => {
    push(node);
    stack.push(node);
  };
  const close = () => {
    if (stack.length > 1) stack.pop();
  };
  // set by the comment morrow writes above a table whose first column is a header
  let headerColumn = false;
  let tableHasHeaderColumn = false;
  // the widths from a comment above a table, for its cells
  let columnWidths: number[] = [];
  let tableWidths: number[] = [];
  // cells merged in the next table, from the comment above it
  let mergedCells: CellSpan[] = [];
  let tableMerges: CellSpan[] = [];

  for (const token of tokens) {
    if (token.type !== 'table_open' && token.type !== 'html_block') {
      headerColumn = false;
      columnWidths = [];
      mergedCells = [];
    }
    switch (token.type) {
      case 'paragraph_open':
        open({ type: 'paragraph', content: [] });
        break;
      case 'heading_open':
        open({ type: 'heading', attrs: { level: Number(token.tag.slice(1)) || 1 }, content: [] });
        break;
      case 'blockquote_open':
        open({ type: 'blockquote', content: [] });
        break;
      case 'bullet_list_open':
        open({ type: 'bulletList', content: [] });
        break;
      case 'ordered_list_open': {
        const start = Number(token.attrGet('start') ?? 1);
        open({ type: 'orderedList', attrs: { start: Number.isFinite(start) ? start : 1 }, content: [] });
        break;
      }
      case 'list_item_open':
        open({ type: 'listItem', content: [] });
        break;
      case 'table_open':
        tableHasHeaderColumn = headerColumn;
        headerColumn = false;
        tableWidths = columnWidths;
        columnWidths = [];
        tableMerges = mergedCells;
        mergedCells = [];
        open({ type: 'table', content: [] });
        break;
      case 'tr_open':
        open({ type: 'tableRow', content: [] });
        break;
      case 'th_open':
      case 'td_open': {
        const index = (top().content ?? []).length;
        const header = token.type === 'th_open' || (tableHasHeaderColumn && index === 0);
        const width = tableWidths[index] ?? 0;
        open({
          type: header ? 'tableHeader' : 'tableCell',
          ...(width > 0 ? { attrs: { colwidth: [width] } } : {}),
          content: [],
        });
        open({ type: 'paragraph', content: [] });
        break;
      }
      case 'th_close':
      case 'td_close':
        close();
        close();
        break;
      case 'paragraph_close':
        emptyLine(top());
        takeBlockId(top());
        close();
        break;
      case 'heading_close':
      case 'blockquote_close':
      case 'bullet_list_close':
      case 'ordered_list_close':
      case 'list_item_close':
      case 'tr_close':
        close();
        break;
      case 'table_close':
        if (top().type === 'table') mergeCells(top(), tableMerges, tableWidths);
        tableMerges = [];
        close();
        break;
      case 'inline': {
        const cell = stack[stack.length - 2];
        // a list item with a background of its own ends its first line with the comment for it
        if (cell?.type === 'listItem' && (cell.content ?? []).length === 1) {
          const children = token.children ?? [];
          const last = children[children.length - 1];
          const color =
            last?.type === 'html_inline' ? BACKGROUND_PATTERN.exec(last.content.trim())?.[1] : null;
          if (color && (COLORS as readonly string[]).includes(color)) {
            cell.attrs = { ...cell.attrs, backgroundColor: color };
            children.pop();
            const before = children[children.length - 1];
            if (before?.type === 'text') before.content = before.content.replace(/\s+$/, '');
          }
        }
        if (cell && (cell.type === 'tableCell' || cell.type === 'tableHeader'))
          cellInline(token.children ?? [], options, cell, top());
        else (top().content ??= []).push(...inlineNodes(token.children ?? [], options));
        break;
      }
      case 'fence':
      case 'code_block': {
        const code = token.content.replace(/\n$/, '');
        const language = token.info.trim().split(/\s+/)[0] ?? '';
        push({
          type: 'codeBlock',
          attrs: { language: language || null },
          content: code ? [{ type: 'text', text: code }] : [],
        });
        break;
      }
      case 'math_block':
        push({ type: 'blockMath', attrs: { latex: token.content } });
        break;
      case 'hr':
        push({ type: 'horizontalRule' });
        break;
      case 'html_block':
        if (token.content.trim() === HEADER_COLUMN) {
          headerColumn = true;
          break;
        }
        {
          const widths = COLUMN_WIDTHS_PATTERN.exec(token.content.trim())?.[1];
          if (widths) {
            columnWidths = widths.split(/\s+/).map((width) => Math.min(2000, Number(width) || 0));
            break;
          }
          const merged = MERGED_CELLS_PATTERN.exec(token.content.trim())?.[1];
          if (merged) {
            mergedCells = merged
              .split(',')
              .map((part) => part.trim().split(/\s+/).map(Number))
              .filter((n) => n.length === 4 && n.every((v) => Number.isInteger(v) && v >= 0))
              .map(([row, column, rows, columns]) => ({
                row: row!,
                column: column!,
                rows: rows!,
                columns: columns!,
              }));
            break;
          }
        }
        {
          const color = BACKGROUND_PATTERN.exec(token.content.trim())?.[1];
          if (color && (COLORS as readonly string[]).includes(color)) {
            note({ backgroundColor: color });
            break;
          }
          const side = ALIGN_PATTERN.exec(token.content.trim())?.[1];
          if (side) {
            note({ align: side });
            break;
          }
          const bookmark = BOOKMARK_PATTERN.exec(token.content.trim());
          if (bookmark) {
            note({ bookmark: (bookmark[1] ?? '').trim() });
            break;
          }
          if (token.content.trim() === EMBED_TITLE_COMMENT) {
            note({ embedTitle: false });
            break;
          }
          if (token.content.trim() === PREVIEW_COMMENT) {
            note({ preview: true });
            break;
          }
          const caption = CAPTION_PATTERN.exec(token.content.trim())?.[1];
          if (caption) {
            note({ caption });
            break;
          }
          if (token.content.trim() === LETTERS_COMMENT) {
            note({ type: 'a' });
            break;
          }
          if (token.content.trim() === LARGE_QUOTE_COMMENT) {
            note({ size: 'large' });
            break;
          }
        }
        htmlBlock(token.content, options, { push, top, close, stack });
        break;
      default:
        break;
    }
  }

  const doc = normalize(bookmarks(root));
  return (doc.content ?? []).length > 0 ? doc : emptyDoc();
}

const CELL_LIST_OPEN = /^<(ul|ol)\b([^>]*)>$/i;
const CELL_LIST_CLOSE = /^<\/(ul|ol)\s*>$/i;
const CELL_ITEM_OPEN = /^<li\b([^>]*)>$/i;
const CELL_ITEM_CLOSE = /^<\/li\s*>$/i;

// a table cell is one line of markdown, lists in it are written as html tags, the way obsidian reads them
// a table read from markdown has every cell of its grid, the comment above it says which ones were one
// merged cell: the first takes the span and the ones it covers go
function mergeCells(table: DocNode, spans: CellSpan[], widths: number[]): void {
  const rows = table.content ?? [];
  const covered = new Set<DocNode>();
  for (const { row, column, rows: down, columns: across } of spans) {
    if (down * across < 2) continue;
    const anchor = rows[row]?.content?.[column];
    if (!anchor || covered.has(anchor)) continue;
    const cells: DocNode[] = [];
    for (let r = row; r < row + down; r++)
      for (let c = column; c < column + across; c++) {
        const cell = rows[r]?.content?.[c];
        if (cell && cell !== anchor) cells.push(cell);
      }
    // a span that runs off the table or over another merged cell is left as plain cells
    if (cells.length !== down * across - 1 || cells.some((cell) => covered.has(cell))) continue;
    for (const cell of cells) covered.add(cell);
    const own = widths.slice(column, column + across);
    anchor.attrs = {
      ...anchor.attrs,
      colspan: across,
      rowspan: down,
      ...(own.some((width) => width > 0) ? { colwidth: own.map((width) => width || 0) } : {}),
    };
  }
  if (covered.size === 0) return;
  for (const row of rows) row.content = (row.content ?? []).filter((cell) => !covered.has(cell));
}

function cellInline(children: Token[], options: ParseOptions, cell: DocNode, first: DocNode): void {
  const containers: DocNode[] = [cell];
  let paragraph: DocNode | null = first;
  let run: Token[] = [];
  const container = () => containers[containers.length - 1]!;
  const flush = () => {
    if (!run.length) return;
    if (!paragraph) {
      paragraph = { type: 'paragraph', content: [] };
      (container().content ??= []).push(paragraph);
    }
    (paragraph.content ??= []).push(...inlineNodes(run, options));
    run = [];
  };
  const tag = (token: Token) => (token.type === 'html_inline' ? token.content.trim() : '');
  for (const token of children) {
    const html = tag(token);
    const list = CELL_LIST_OPEN.exec(html);
    const item = CELL_ITEM_OPEN.exec(html);
    if (list) {
      flush();
      const task = /data-type\s*=\s*["']taskList["']/i.test(list[2] ?? '');
      const start = Number(/start\s*=\s*["']?(\d+)/i.exec(list[2] ?? '')?.[1] ?? 1);
      const node: DocNode =
        list[1]!.toLowerCase() === 'ol'
          ? { type: 'orderedList', attrs: { start }, content: [] }
          : { type: task ? 'taskList' : 'bulletList', content: [] };
      (container().content ??= []).push(node);
      containers.push(node);
      paragraph = null;
    } else if (item && containers.length > 1) {
      flush();
      const parent = container();
      const node: DocNode =
        parent.type === 'taskList'
          ? {
              type: 'taskItem',
              attrs: { checked: /data-checked\s*=\s*["']true["']/i.test(item[1] ?? '') },
              content: [],
            }
          : { type: 'listItem', content: [] };
      (parent.content ??= []).push(node);
      containers.push(node);
      paragraph = null;
    } else if (CELL_ITEM_CLOSE.test(html) && containers.length > 1) {
      flush();
      while (containers.length > 1 && !/Item$/.test(container().type)) containers.pop();
      if (containers.length > 1) containers.pop();
      paragraph = null;
    } else if (CELL_LIST_CLOSE.test(html) && containers.length > 1) {
      flush();
      while (containers.length > 1 && !/List$/.test(container().type)) containers.pop();
      if (containers.length > 1) containers.pop();
      paragraph = null;
    } else if (/^<br\s*\/?>$/i.test(html) && !paragraph && !run.length) {
      // the line break written between a list and the text after it
    } else run.push(token);
  }
  flush();
  // the paragraph every cell starts with goes when the cell begins with a list instead
  if (!first.content?.length && (cell.content?.length ?? 0) > 1)
    cell.content = cell.content!.filter((node) => node !== first);
}

interface Builder {
  push: (node: DocNode) => void;
  top: () => DocNode;
  close: () => void;
  stack: DocNode[];
}

// the icon notion writes at the start of a callout: a custom emoji or one of its own icon pictures
const NOTION_ICON = /^<img\s[^>]*src=["'](?:notion:\/\/custom_emoji\/|\/icons\/)[^>]*>\s*/i;

// toggles and notion asides become blocks, any other html is kept exactly as written
// a line marked as a bookmark that holds one link becomes the bookmark's card. anything else stays the
// line it is, only losing the mark
function bookmarks(node: DocNode): DocNode {
  if (!node.content) return node;
  node.content = node.content.map((child) => {
    if (child.type !== 'paragraph' || typeof child.attrs?.bookmark !== 'string') return bookmarks(child);
    const { bookmark: description, ...attrs } = child.attrs;
    const parts = (child.content ?? []).filter((part) => !(part.type === 'text' && !part.text?.trim()));
    const href = parts[0]?.marks?.find((mark) => mark.type === 'link')?.attrs?.href;
    if (parts.length !== 1 || typeof href !== 'string' || !/^https?:\/\//i.test(href))
      return { ...child, attrs };
    return {
      type: 'bookmark',
      attrs: { href, title: parts[0]!.text ?? href, description: description as string },
    };
  });
  return node;
}

function htmlBlock(source: string, options: ParseOptions, b: Builder): void {
  const html = source.trim();
  // a website shown in the page, the way obsidian writes one
  const frame = /^<iframe\b([^>]*)>\s*<\/iframe>$/i.exec(html);
  const frameSrc = frame ? /\ssrc\s*=\s*["']([^"']+)["']/i.exec(frame[1]!)?.[1] : null;
  if (frameSrc && /^https:\/\//i.test(frameSrc)) {
    // a share of the page, such as 100%, is as wide as it gets, which needs no width
    const size = (name: string) =>
      Number(new RegExp(`\\s${name}\\s*=\\s*["']?(\\d+)(?![\\d.%])`, 'i').exec(frame![1]!)?.[1]) || null;
    const width = size('width');
    b.push({
      type: 'webEmbed',
      attrs: {
        src: decodeEntities(frameSrc),
        height: size('height'),
        ...(width ? { width } : {}),
        ...(/\sdata-clean\b/i.test(frame![1]!) ? { clean: true } : {}),
      },
    });
    return;
  }
  if (NOTION_ICON.test(html) && !html.replace(NOTION_ICON, '').trim()) return;
  // an empty line kept on purpose, the way morrow writes one
  if (/^<br\s*\/?>$/i.test(html)) {
    b.push({ type: 'paragraph', content: [] });
    return;
  }
  if (/^<!--\s*toc\s*-->$/i.test(html)) {
    b.push({ type: 'tableOfContents' });
    return;
  }
  // column and tab wrappers come as runs of bare tags, each one opens or closes a level
  const LAYOUT =
    /<div data-columns>|<div data-column(?: data-width="[^"]*")?>|<div data-tabs>|<div data-tab="[^"]*">|<\/div>/gi;
  const layoutTags = html.match(LAYOUT);
  if (layoutTags && html.replace(LAYOUT, '').trim() === '') {
    const inLayout = b.stack.some((node) => node.type === 'columns' || node.type === 'tabs');
    if (inLayout || /<div data-(columns|tabs)>/i.test(html)) {
      for (const tag of layoutTags) {
        const tab = /data-tab="([^"]*)"/i.exec(tag);
        if (/data-columns|data-tabs/i.test(tag)) {
          const node: DocNode = { type: /data-tabs/i.test(tag) ? 'tabs' : 'columns', content: [] };
          b.push(node);
          b.stack.push(node);
        } else if (tab) {
          if (b.top().type !== 'tabs') continue;
          const node: DocNode = { type: 'tab', attrs: { title: decodeEntities(tab[1]!) }, content: [] };
          b.push(node);
          b.stack.push(node);
        } else if (/data-column/i.test(tag)) {
          if (b.top().type !== 'columns') continue;
          // a width that makes no sense is dropped, the column keeps an even share
          const width = columnWidth(/data-width="([^"]*)"/i.exec(tag)?.[1]);
          const node: DocNode =
            width === null
              ? { type: 'column', content: [] }
              : { type: 'column', attrs: { width }, content: [] };
          b.push(node);
          b.stack.push(node);
        } else if (['column', 'columns', 'tab', 'tabs'].includes(b.top().type)) {
          // an empty column or tab still has a line to write on
          const top = b.top();
          if ((top.type === 'column' || top.type === 'tab') && !top.content?.length)
            b.push({ type: 'paragraph', content: [] });
          b.close();
        }
      }
      return;
    }
  }
  const details = /^<details[^>]*>/i.exec(html);
  const aside = /^<aside[^>]*>/i.exec(html);
  if (details) {
    const summary = /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(html);
    const title = decodeEntities((summary?.[1] ?? '').replace(/<[^>]+>/g, '')).trim();
    // <summary><h2>…</h2></summary> is a toggle heading
    const level = toggleLevel(Number(/^\s*<h([1-6])\b/i.exec(summary?.[1] ?? '')?.[1]));
    const body: DocNode = { type: 'detailsContent', content: [] };
    const node: DocNode = {
      type: 'details',
      attrs: { open: /^<details\b[^>]*\sopen\b/i.test(details[0]) },
      content: [
        {
          type: 'detailsSummary',
          ...(level ? { attrs: { level } } : {}),
          content: summaryContent(title, options),
        },
        body,
      ],
    };
    b.push(node);
    const after = html.slice(summary ? summary.index + summary[0].length : details[0].length);
    const closed = /<\/details>\s*$/i.test(after);
    const inner = after.replace(/<\/details>\s*$/i, '').trim();
    if (inner) body.content!.push(...(markdownToDoc(inner, options).content ?? []));
    if (!closed) b.stack.push(node, body);
  } else if (/^<\/details>/i.test(html)) {
    if (b.top().type === 'detailsContent') {
      b.close();
      b.close();
    }
  } else if (aside) {
    const closed = /<\/aside>\s*$/i.test(html);
    let inner = html
      .slice(aside[0].length)
      .replace(/<\/aside>\s*$/i, '')
      .trim()
      .replace(NOTION_ICON, '');
    // notion writes the callout's emoji as the first thing in it
    const emoji =
      /^(\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*)\s+/u.exec(
        inner,
      );
    const node: DocNode = {
      type: 'callout',
      attrs: { tone: 'note', kind: 'note', ...(emoji ? { icon: emoji[1] } : {}) },
      content: [],
    };
    if (emoji) inner = inner.slice(emoji[0].length);
    if (inner) node.content!.push(...(markdownToDoc(inner, options).content ?? []));
    b.push(node);
    if (!closed) b.stack.push(node);
  } else if (/^<\/aside>/i.test(html)) {
    if (b.top().type === 'callout') b.close();
  } else if (html) b.push({ type: 'rawBlock', attrs: { text: source.replace(/\n+$/, '') } });
}

// a toggle's title is written as markdown, so links and bold in it come back as they were. it only holds
// text, anything else in it, like a [[link]], is kept as its words
function summaryContent(title: string, options: ParseOptions): DocNode[] {
  if (!title) return [];
  const tokens = md.parseInline(title, {})[0]?.children ?? [];
  const nodes = inlineNodes(tokens, options).map((child): DocNode => {
    if (child.type === 'text') return child;
    const text = child.type === 'hardBreak' || child.type === 'softBreak' ? ' ' : inlineText(child);
    return { type: 'text', text, ...(child.marks?.length ? { marks: child.marks } : {}) };
  });
  return mergeText(nodes.filter((child) => child.text));
}

// first level one heading becomes the page title
export function markdownToPage(
  source: string,
  fallbackTitle: string,
  options: ParseOptions = {},
): { title: string; doc: DocNode } {
  const doc = markdownToDoc(source, options);
  const first = doc.content?.[0];
  if (first?.type === 'heading' && first.attrs?.level === 1) {
    const rest = doc.content!.slice(1);
    return {
      title: inlineText(first).trim() || fallbackTitle,
      doc: rest.length ? { type: 'doc', content: rest } : emptyDoc(),
    };
  }
  return { title: fallbackTitle, doc };
}

// what is written just after a date belongs to it: a time, [[2026-11-10]] 17:05, the date it runs to,
// → [[2026-11-12]] 18:00, and how it repeats, 🔁 every week
function dateTimes(nodes: DocNode[]): DocNode[] {
  // takes words from the start of the text after the date, the text going when nothing is left of it
  const take = (index: number, pattern: RegExp): RegExpExecArray | null => {
    const next = nodes[index + 1];
    if (next?.type !== 'text' || next.marks?.length) return null;
    const match = pattern.exec(next.text ?? '');
    if (!match) return null;
    const rest = next.text!.slice(match[0].length);
    if (rest) next.text = rest;
    else nodes.splice(index + 1, 1);
    return match;
  };
  const TIME = /^ (([01]\d|2[0-3]):[0-5]\d)(?![\d:])/;
  for (let index = 0; index < nodes.length - 1; index++) {
    const date = nodes[index]!;
    if (date.type !== 'dateMention') continue;
    const time = take(index, TIME);
    if (time) date.attrs = { ...date.attrs, time: time[1] };
    // a range: the arrow, then a second date, perhaps with its own time
    const arrow = nodes[index + 1];
    const end = nodes[index + 2];
    if (
      arrow?.type === 'text' &&
      !arrow.marks?.length &&
      arrow.text === ' → ' &&
      end?.type === 'dateMention'
    ) {
      nodes.splice(index + 1, 2);
      date.attrs = { ...date.attrs, end: end.attrs?.date ?? null };
      if (end.attrs?.time) date.attrs.endTime = end.attrs.time;
      else {
        const endTime = take(index, TIME);
        if (endTime) date.attrs.endTime = endTime[1];
      }
    }
    const next = nodes[index + 1];
    if (next?.type === 'text' && !next.marks?.length && next.text?.startsWith(` ${REPEAT_MARK} `)) {
      const found = parseRepeat(next.text.slice(REPEAT_MARK.length + 2));
      if (found) {
        date.attrs = { ...date.attrs, repeat: formatRepeat(found.rule) };
        const rest = next.text.slice(REPEAT_MARK.length + 2 + found.length);
        if (rest) next.text = rest;
        else nodes.splice(index + 1, 1);
      }
    }
  }
  return nodes;
}

function inlineNodes(tokens: Token[], options: ParseOptions): DocNode[] {
  const out: DocNode[] = [];
  const marks: DocMark[] = [];
  const add = (text: string, extra: DocMark[] = []) => {
    if (!text) return;
    const all = [...marks, ...extra];
    out.push(all.length ? { type: 'text', text, marks: all } : { type: 'text', text });
  };
  // a comment is on what is between its tags, a link or a date as much as words
  const put = (node: DocNode) => {
    const comments = marks.filter((mark) => mark.type === 'comment');
    out.push(comments.length ? { ...node, marks: comments } : node);
  };
  const remove = (type: string) => {
    const index = marks.map((mark) => mark.type).lastIndexOf(type);
    if (index !== -1) marks.splice(index, 1);
  };
  let pageTarget: { id: PageId; label: string } | null = null;
  let mention: { href: string; title: string } | null = null;

  // where the picture about to be read leads when it is clicked
  let pictureLink: string | null = null;

  for (const [index, token] of tokens.entries()) {
    if (pictureLink && token.type === 'link_close') {
      pictureLink = null;
      continue;
    }
    if (pageTarget && token.type !== 'link_close') {
      pageTarget.label += token.content;
      continue;
    }
    if (mention && token.type !== 'link_close') {
      mention.title += token.content;
      continue;
    }
    switch (token.type) {
      case 'text':
        add(token.content);
        break;
      case 'softbreak':
        // a single newline stays a line break in the editor, as it does in Obsidian and in the file
        out.push({ type: 'softBreak' });
        break;
      case 'hardbreak':
        out.push({ type: 'hardBreak' });
        break;
      case 'strong_open':
        marks.push({ type: 'bold' });
        break;
      case 'em_open':
        marks.push({ type: 'italic' });
        break;
      case 's_open':
        marks.push({ type: 'strike' });
        break;
      case 'mark_open':
        marks.push({ type: 'highlight' });
        break;
      case 'link_open': {
        const href = String(token.attrGet('href') ?? '');
        if (token.attrGet('title') === MENTION_TITLE && /^https?:\/\//i.test(href)) {
          mention = { href, title: '' };
          break;
        }
        if (tokens[index + 1]?.type === 'image' && tokens[index + 2]?.type === 'link_close') {
          pictureLink = linkOfPicture(href, options);
          break;
        }
        const pageId = options.resolveLink?.(href) ?? null;
        const file = pageId ? null : (options.resolveFile?.(href) ?? null);
        if (pageId) pageTarget = { id: pageId, label: '' };
        else if (file) marks.push({ type: 'link', attrs: { href, fileRef: file } });
        else marks.push({ type: 'link', attrs: { href } });
        break;
      }
      case 'strong_close':
        remove('bold');
        break;
      case 'em_close':
        remove('italic');
        break;
      case 's_close':
        remove('strike');
        break;
      case 'mark_close':
        remove('highlight');
        break;
      case 'link_close':
        if (mention) {
          put({ type: 'linkMention', attrs: { href: mention.href, title: mention.title.trim() } });
          mention = null;
        } else if (pageTarget) {
          put({ type: 'pageLink', attrs: { id: pageTarget.id, label: pageTarget.label.trim() } });
          pageTarget = null;
        } else remove('link');
        break;
      case 'code_inline':
        add(token.content, [{ type: 'code' }]);
        break;
      case 'math_inline':
        put({ type: 'inlineMath', attrs: { latex: token.content } });
        break;
      case 'wikilink':
        for (const node of wikiNode(token.meta as unknown as WikiLink, token.markup, options, marks))
          if (node.type === 'pageLink' || node.type === 'dateMention') put(node);
          else out.push(node);
        break;
      case 'image': {
        const src = String(token.attrGet('src') ?? '');
        const { alt, width } = sizedAlt(token.content || String(token.attrGet('alt') ?? ''));
        const title = String(token.attrGet('title') ?? '').trim();
        const sized = {
          ...(width ? { width } : {}),
          ...(title ? { caption: title } : {}),
          ...(pictureLink ? { link: pictureLink } : {}),
        };
        const file = options.resolveFile?.(src) ?? null;
        if (file?.image) out.push({ type: 'image', attrs: { fileId: file.fileId, alt, ...sized } });
        else if (file) add(alt || file.name, [{ type: 'link', attrs: { href: src, fileRef: file } }]);
        else out.push({ type: 'image', attrs: { fileId: null, src, alt, ...sized } });
        break;
      }
      case 'html_inline': {
        const tag = token.content.trim().toLowerCase();
        const styled =
          /^<(span|mark)\s+style\s*=\s*["']\s*(color|background(?:-color)?)\s*:\s*(#[0-9a-f]{3,6})\s*;?\s*["']\s*>$/.exec(
            tag,
          );
        const color = styled
          ? nearestColor(styled[3]!, styled[2] === 'color' ? TEXT_HEX : BACKGROUND_HEX)
          : null;
        if (styled && color && styled[1] === 'span' && styled[2] === 'color')
          marks.push({ type: 'textColor', attrs: { color } });
        else if (styled && color && styled[1] === 'mark') marks.push({ type: 'highlight', attrs: { color } });
        else if (tag.startsWith('<span data-comment=')) {
          const comment = readCommentTag(token.content.trim());
          if (comment) {
            const { note, ...rest } = comment;
            marks.push(commentMark({ ...rest, body: markdownToDoc(note, options).content ?? [] }));
          } else add(token.content);
        } else if (tag === '</span>' && marks.some(isSpan)) remove(marks.filter(isSpan).at(-1)!.type);
        else if (tag === '<u>') marks.push({ type: 'underline' });
        else if (tag === '</u>') remove('underline');
        else if (tag === '<mark>') marks.push({ type: 'highlight' });
        else if (tag === '</mark>') remove('highlight');
        else if (/^<br\s*\/?>$/.test(tag)) out.push({ type: 'hardBreak' });
        else if (!NOTION_ICON.test(token.content.trim())) add(token.content);
        break;
      }
      default:
        if (token.content) add(token.content);
    }
  }
  return dateTimes(mergeText(out));
}

// the marks written as a span, which a </span> ends
const isSpan = (mark: DocMark) => mark.type === 'textColor' || mark.type === 'comment';

// a page is found the way a plain link finds it, or by its name alone, which is how morrow writes it
function linkOfPicture(href: string, options: ParseOptions): string {
  const name = /^[a-z][a-z0-9+.-]*:/i.test(href) ? null : /^([^#?]+)\.(?:md|(canvas))$/i.exec(decoded(href));
  const id =
    options.resolveLink?.(href) ??
    (name ? options.resolvePage?.(name[2] ? `${name[1]}.${name[2]}` : name[1]!) : null);
  return id ? pageHref(id) : href;
}

function decoded(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

// obsidian sizes a picture in its alt text: "a cat|300", "a cat|300x200", or just "300" in an embed
function sizedAlt(text: string): { alt: string; width: number | null } {
  const match = /^(?:(.*)\|)?(\d{2,4})(?:x\d{2,4})?$/.exec(text.trim());
  const width = match ? imageWidth(Number(match[2])) : null;
  return width ? { alt: (match![1] ?? '').trim(), width } : { alt: text, width: null };
}

function wikiNode(link: WikiLink, markup: string, options: ParseOptions, marks: DocMark[]): DocNode[] {
  if (link.embed) {
    const file = link.target ? (options.resolveFile?.(link.target) ?? null) : null;
    if (file?.image) {
      const { alt, width } = sizedAlt(link.alias ?? '');
      return [{ type: 'image', attrs: { fileId: file.fileId, alt, ...(width ? { width } : {}) } }];
    }
    if (file) {
      const fileMarks = [
        ...marks,
        { type: 'link', attrs: { href: link.target, fileRef: { ...file, embed: true } } },
      ];
      return [{ type: 'text', text: link.alias ?? file.name, marks: fileMarks }];
    }
  }
  // [[2026-10-16]] is a date, which opens that day's note. it stays a date once the note exists, rather
  // than becoming a link titled with the day written out, which lost its reminder and could not be edited
  if (!link.embed && link.alias === null && link.anchor === null && /^\d{4}-\d{2}-\d{2}$/.test(link.target))
    return [{ type: 'dateMention', attrs: { date: link.target } }];
  const id = link.target ? (options.resolvePage?.(link.target) ?? null) : null;
  if (!id && options.keepUnresolved === false) {
    return [
      marks.length ? { type: 'text', text: markup, marks: [...marks] } : { type: 'text', text: markup },
    ];
  }
  const label = link.alias ?? (link.target.split('/').pop() || link.target);
  // the written target is only needed while the page does not exist, resolved links follow the page
  const attrs: Record<string, unknown> = id ? { id, label } : { id, label, target: link.target };
  if (link.anchor !== null) attrs.anchor = link.anchor;
  if (link.alias !== null) attrs.alias = link.alias;
  if (link.embed) attrs.embed = true;
  return [{ type: 'pageLink', attrs }];
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function mergeText(nodes: DocNode[]): DocNode[] {
  const out: DocNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (last?.type === 'text' && node.type === 'text' && sameMarks(last.marks, node.marks)) {
      out[out.length - 1] = { ...last, text: (last.text ?? '') + (node.text ?? '') };
    } else out.push(node);
  }
  return out;
}

function sameMarks(a: DocMark[] = [], b: DocMark[] = []): boolean {
  return (
    a.length === b.length &&
    a.every(
      (mark, i) =>
        mark.type === b[i]!.type &&
        mark.attrs?.id === b[i]!.attrs?.id &&
        mark.attrs?.href === b[i]!.attrs?.href &&
        mark.attrs?.color === b[i]!.attrs?.color &&
        mark.attrs?.fileRef === b[i]!.attrs?.fileRef,
    )
  );
}

// shapes the tree so the editor schema accepts it
function normalize(input: DocNode): DocNode {
  // callouts read their title from the raw first line, before line breaks are read as breaks
  const node = input.type === 'blockquote' ? toCallout(input) : input;
  const content = node.content?.flatMap((child) => liftMedia(normalize(child)));
  let next: DocNode = content ? { ...node, content } : { ...node };
  if ((next.type === 'callout' || next.type === 'detailsContent') && (next.content ?? []).length === 0) {
    next = { ...next, content: [{ type: 'paragraph', content: [] }] };
  }

  if (
    next.type === 'listItem' ||
    next.type === 'tableCell' ||
    next.type === 'tableHeader' ||
    next.type === 'blockquote'
  ) {
    const children = next.content ?? [];
    if (children.length === 0 || (next.type === 'listItem' && children[0]!.type !== 'paragraph')) {
      next = { ...next, content: [{ type: 'paragraph', content: [] }, ...children] };
    }
  }
  if (next.type === 'bulletList') return next;
  if (next.content?.some((child) => child.type === 'bulletList')) {
    next = { ...next, content: next.content.flatMap(splitTaskLists) };
  }
  if (next.type === 'heading' || next.type === 'detailsSummary') {
    // a heading is one line in markdown, so a soft break there reads as a space
    const inline = mergeText(
      (next.content ?? []).map((child) =>
        child.type === 'softBreak' ? { type: 'text', text: ' ', ...marksOf(child) } : child,
      ),
    );
    next = { ...next, content: inline.filter((child) => child.type !== 'text' || child.text) };
  } else if (next.type === 'paragraph') {
    const inline = mergeText(next.content ?? []);
    next = { ...next, content: inline.filter((child) => child.type !== 'text' || child.text) };
  }
  return next;
}

function marksOf(node: DocNode): { marks?: DocMark[] } {
  return node.marks?.length ? { marks: node.marks } : {};
}

// images and embeds become blocks, a paragraph that mixes them with text is split around them,
// so nothing an image or embed points at is ever lost
function liftMedia(node: DocNode): DocNode[] {
  if (node.type !== 'paragraph' || !node.content) return [node];
  const children = node.content;
  // the line's ^id goes on the first block it becomes, a picture on a line of its own keeps it that way
  const id = node.attrs?.blockId;
  const placeId = (blocks: DocNode[]): DocNode[] =>
    id
      ? blocks.map((block, index) => ({
          ...block,
          attrs: { ...block.attrs, blockId: index === 0 ? id : null },
        }))
      : blocks;
  const blank = (child: DocNode) =>
    child.type === 'hardBreak' ||
    child.type === 'softBreak' ||
    (child.type === 'text' && !child.text?.trim());
  const meaningful = children.filter((child) => !blank(child));
  // a lone link to a stored file is shown as an attachment
  const refs = new Set(meaningful.map((child) => fileRefOf(child)));
  const ref = refs.size === 1 ? [...refs][0] : undefined;
  if (ref && meaningful.every((child) => fileRefOf(child) === ref)) return placeId([mediaBlock(ref)]);
  if (!meaningful.some((child) => child.type === 'image' || fileRefOf(child)?.embed)) {
    return [{ ...node, content: children.map(plainFileLink) }];
  }
  const out: DocNode[] = [];
  let run: DocNode[] = [];
  const flush = () => {
    while (run.length && blank(run[0]!)) run.shift();
    while (run.length && blank(run[run.length - 1]!)) run.pop();
    if (run.length) {
      const content = mergeText(run);
      const last = content[content.length - 1]!;
      if (last.type === 'text') content[content.length - 1] = { ...last, text: last.text!.trimEnd() };
      out.push({ ...node, content: content.filter((child) => child.type !== 'text' || child.text) });
    }
    run = [];
  };
  // a picture set to one side keeps that side once it leaves its paragraph
  const align = node.attrs?.align;
  for (const child of children) {
    const embed = fileRefOf(child);
    if (child.type === 'image') {
      flush();
      out.push(align ? { ...child, attrs: { ...child.attrs, align } } : child);
    } else if (embed?.embed) {
      flush();
      out.push(mediaBlock(embed));
    } else run.push(plainFileLink(child));
  }
  flush();
  return out.length ? placeId(out) : [{ ...node, content: [] }];
}

function mediaBlock(ref: { fileId: string; name: string; image: boolean }): DocNode {
  return ref.image
    ? { type: 'image', attrs: { fileId: ref.fileId, alt: '' } }
    : { type: 'fileAttachment', attrs: { fileId: ref.fileId, name: ref.name } };
}

// a link to a file inside a sentence stays an ordinary link to it
function plainFileLink(child: DocNode): DocNode {
  if (!fileRefOf(child)) return child;
  const marks = (child.marks ?? []).map((mark) =>
    mark.attrs?.fileRef ? { type: 'link', attrs: { href: mark.attrs.href } } : mark,
  );
  return { ...child, marks };
}

function fileRefOf(
  node: DocNode,
): { fileId: string; name: string; image: boolean; embed?: boolean } | undefined {
  const ref = node.marks?.find((mark) => mark.attrs?.fileRef)?.attrs?.fileRef;
  return ref as { fileId: string; name: string; image: boolean; embed?: boolean } | undefined;
}

// a quote that starts with [!type] is a callout, the rest of that first line is its title
function toCallout(quote: DocNode): DocNode {
  const [first, ...rest] = quote.content ?? [];
  const lead = first?.type === 'paragraph' ? first.content?.[0] : undefined;
  const match = lead?.type === 'text' && !lead.marks?.length ? CALLOUT.exec(lead.text ?? '') : null;
  if (!first || !lead || !match) return quote;
  const inline = [
    ...((lead.text ?? '').length > match[0].length
      ? [{ ...lead, text: lead.text!.slice(match[0].length) }]
      : []),
    ...(first.content ?? []).slice(1),
  ];
  const breakAt = inline.findIndex((node) => node.type === 'softBreak' || node.type === 'hardBreak');
  const titleNodes = breakAt === -1 ? inline : inline.slice(0, breakAt);
  const body = breakAt === -1 ? [] : inline.slice(breakAt + 1);
  const title = titleNodes
    .map((node) => inlineText(node))
    .join('')
    .trim();
  const kind = match[1]!.toLowerCase();
  const attrs: Record<string, unknown> = { tone: calloutTone(kind), kind };
  // a background from the comment above the quote stays with the callout it becomes
  if (blockBackground(quote)) attrs.backgroundColor = quote.attrs!.backgroundColor;
  if (title) attrs.title = title;
  if (match[3]) attrs.fold = match[3];
  // morrow keeps a callout's icon as icon:🔥 in the metadata, anything else there is kept as it was
  const meta = (match[2] ?? '').split('|').filter((part) => part.trim());
  const icon = meta.find((part) => part.startsWith('icon:'));
  if (icon && calloutIcon(icon.slice(5))) attrs.icon = calloutIcon(icon.slice(5));
  if (meta.includes('border')) attrs.border = true;
  const others = meta.filter((part) => part !== icon && part !== 'border');
  if (others.length) attrs.meta = others.join('|');
  const content = body.length ? [{ ...first, content: body }, ...rest] : rest;
  return {
    type: 'callout',
    attrs,
    content: content.length ? content : [{ type: 'paragraph', content: [] }],
  };
}

// a bullet list whose items start with [ ] or [x] becomes a checklist, mixed lists are split
function splitTaskLists(node: DocNode): DocNode[] {
  if (node.type !== 'bulletList') return [node];
  const groups: DocNode[] = [];
  for (const item of node.content ?? []) {
    const task = toTaskItem(item);
    const type = task ? 'taskList' : 'bulletList';
    const last = groups[groups.length - 1];
    if (last?.type === type) last.content!.push(task ?? item);
    else groups.push({ type, content: [task ?? item] });
  }
  return groups;
}

function toTaskItem(item: DocNode): DocNode | null {
  const first = item.content?.[0];
  const lead = first?.type === 'paragraph' ? first.content?.[0] : undefined;
  if (!first || lead?.type !== 'text' || lead.marks?.length) return null;
  const match = TASK_PREFIX.exec(lead.text ?? '');
  if (!match) return null;
  const rest = (lead.text ?? '').slice(match[0].length);
  const inline = [...(rest ? [{ ...lead, text: rest }] : []), ...(first.content ?? []).slice(1)];
  return {
    type: 'taskItem',
    attrs: {
      checked: /x/i.test(match[1]!),
      ...(item.attrs?.backgroundColor ? { backgroundColor: item.attrs.backgroundColor } : {}),
    },
    content: [{ ...first, content: inline }, ...(item.content ?? []).slice(1)],
  };
}
