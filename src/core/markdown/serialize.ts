import { commentOf, commentTag } from '../comments';
import { pageIdFromHref } from '../links';
import { REPEAT_MARK } from '../repeat';
import { BACKGROUND_HEX, COLORS, TEXT_HEX } from '../model';
import type { ColorName, DocMark, DocNode, PageId } from '../model';

export interface SerializeOptions {
  // current title for a linked page, null keeps the stored label
  titleOf?: (id: PageId) => string | null;
  // how a wiki link names its page, a file name or a vault path, defaults to the title
  linkTarget?: (id: PageId) => string | null;
  // relative path an exported file is written to, null when it is not exported
  filePath?: (fileId: string) => string | null;
  // words copied for other apps to paste. lines break where they break and nothing is written as html or in
  // comments, which a file keeps so the page comes back the same, but would show as they are elsewhere
  plain?: boolean;
}

const MARK_ORDER = ['comment', 'link', 'bold', 'italic', 'strike', 'underline', 'highlight', 'textColor'];
// marks markdown has nothing for, written as html tags
const HTML_MARKS = new Set(['comment', 'underline', 'highlight', 'textColor']);
const hexOf = (palette: Record<ColorName, string>, mark: DocMark) =>
  typeof mark.attrs?.color === 'string' ? (palette[mark.attrs.color as ColorName] ?? null) : null;
const MARK_OPEN: Record<string, (mark: DocMark) => string> = {
  link: () => '[',
  bold: () => '**',
  italic: () => '*',
  strike: () => '~~',
  underline: () => '<u>',
  highlight: (mark) => {
    const hex = hexOf(BACKGROUND_HEX, mark);
    return hex ? `<mark style="background: ${hex}">` : '==';
  },
  textColor: (mark) => `<span style="color: ${hexOf(TEXT_HEX, mark) ?? TEXT_HEX.gray}">`,
};
const MARK_CLOSE: Record<string, (mark: DocMark) => string> = {
  link: (mark) => `](${formatHref(String(mark.attrs?.href ?? ''))})`,
  bold: () => '**',
  italic: () => '*',
  strike: () => '~~',
  underline: () => '</u>',
  highlight: (mark) => (hexOf(BACKGROUND_HEX, mark) ? '</mark>' : '=='),
  textColor: () => '</span>',
  comment: () => '</span>',
};

export function docToMarkdown(doc: DocNode, options: SerializeOptions = {}): string {
  const out = blocks(doc.content ?? [], options).trim();
  return out.length > 0 ? `${out}\n` : '';
}

// title becomes a leading heading so the file is readable on its own
export function pageToMarkdown(title: string, doc: DocNode, options: SerializeOptions = {}): string {
  const body = docToMarkdown(doc, options);
  const heading = `# ${escapeText(title.trim() || 'Untitled')}\n`;
  return body ? `${heading}\n${body}` : heading;
}

const isEmptyParagraph = (node: DocNode | undefined) =>
  node?.type === 'paragraph' && !(node.content ?? []).length;

// an empty line someone left between paragraphs is written as <br>, which markdown keeps, where plain
// blank lines would all fold into one. empty lines at the very end are left out
function blocks(nodes: DocNode[], options: SerializeOptions): string {
  let last = nodes.length - 1;
  while (last >= 0 && isEmptyParagraph(nodes[last])) last--;
  const parts: string[] = [];
  const turned = otherMarkers(nodes);
  let gap = '';
  for (const node of nodes.slice(0, last + 1)) {
    if (options.plain && isEmptyParagraph(node)) {
      gap += '\n';
      continue;
    }
    const text = isEmptyParagraph(node) ? '<br>' : block(node, options, turned.has(node));
    if (text === null) continue;
    if (options.plain) {
      parts.push(gap + text);
      gap = '';
      continue;
    }
    const background = blockBackground(node);
    const notes = [
      ...(background ? [BACKGROUND_COMMENT(background)] : []),
      ...(node.type === 'orderedList' && node.attrs?.type === 'a' ? [LETTERS_COMMENT] : []),
      ...(node.type === 'paragraph' && node.attrs?.embedTitle === false ? [EMBED_TITLE_COMMENT] : []),
      ...(node.type === 'codeBlock' && node.attrs?.preview === true ? [PREVIEW_COMMENT] : []),
      ...(node.type === 'codeBlock' && String(node.attrs?.caption ?? '').trim()
        ? [CAPTION_COMMENT(String(node.attrs!.caption))]
        : []),
      ...(node.type === 'blockquote' && node.attrs?.size === 'large' ? [LARGE_QUOTE_COMMENT] : []),
      ...(node.type === 'image' && (node.attrs?.align === 'left' || node.attrs?.align === 'right')
        ? [ALIGN_COMMENT(String(node.attrs.align))]
        : []),
      // words put in the middle, to the right or spread across the line, which markdown has no way to say
      ...((node.type === 'paragraph' || node.type === 'heading') &&
      (node.attrs?.align === 'center' || node.attrs?.align === 'right' || node.attrs?.align === 'justify')
        ? [ALIGN_COMMENT(String(node.attrs.align))]
        : []),
    ];
    parts.push([...notes, text].join('\n'));
  }
  return parts.join('\n\n');
}

// a block something links to has its ^id after it, on the same line
function withBlockId(text: string, node: DocNode, options: SerializeOptions): string {
  const id = options.plain ? null : node.attrs?.blockId;
  return typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id) && text ? `${text} ^${id}` : text;
}

// a picture that opens a page or a website when clicked is written inside a link, [![alt](picture)](link)
function pictureLink(picture: string, node: DocNode, options: SerializeOptions): string {
  const link = typeof node.attrs?.link === 'string' ? node.attrs.link : '';
  if (!link) return picture;
  const page = pageIdFromHref(link);
  if (!page) return `[${picture}](${formatHref(link)})`;
  const name = options.linkTarget?.(page) ?? options.titleOf?.(page);
  return name ? `[${picture}](${formatHref(/\.(canvas|base)$/i.test(name) ? name : `${name}.md`)})` : picture;
}

function block(node: DocNode, options: SerializeOptions, turned = false): string | null {
  switch (node.type) {
    case 'paragraph':
      return withBlockId(escapeLineStart(inline(node.content ?? [], options)), node, options);
    case 'heading': {
      const level = clampLevel(node.attrs?.level);
      return `${'#'.repeat(level)} ${inline(node.content ?? [], options)}`;
    }
    case 'blockquote':
      return prefixLines(blocks(node.content ?? [], options), '> ', '>');
    case 'bulletList':
      return listItems(node, () => (turned ? '* ' : '- '), options);
    case 'orderedList': {
      const start = typeof node.attrs?.start === 'number' ? Math.max(0, Math.floor(node.attrs.start)) : 1;
      return listItems(node, (index) => `${start + index}${turned ? ')' : '.'} `, options);
    }
    case 'taskList':
      return listItems(
        node,
        (_index, item) => `${turned ? '*' : '-'} ${item.attrs?.checked === true ? '[x]' : '[ ]'} `,
        options,
      );
    case 'codeBlock': {
      const code = (node.content ?? []).map((child) => child.text ?? '').join('');
      const fence = '`'.repeat(Math.max(3, longestRun(code, '`') + 1));
      const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
      return `${fence}${language}\n${code}\n${fence}`;
    }
    case 'blockMath':
      return `$$\n${String(node.attrs?.latex ?? '').trim()}\n$$`;
    case 'rawBlock':
      return String(node.attrs?.text ?? '');
    case 'horizontalRule':
      return '---';
    case 'webEmbed': {
      // the way obsidian shows a website in a note
      const src = String(node.attrs?.src ?? '').replace(/"/g, '%22');
      if (options.plain) return src;
      const size = (name: 'width' | 'height') => {
        const value = Number(node.attrs?.[name]);
        return Number.isFinite(value) && value > 0 ? ` ${name}="${Math.round(value)}"` : '';
      };
      return `<iframe src="${src}"${size('width')}${size('height')}${node.attrs?.clean === true ? ' data-clean' : ''}></iframe>`;
    }
    case 'bookmark': {
      // a link on a line of its own, its description kept in the comment above so it shows without going
      // online. a comment can't hold --, so dashes in it are written single
      const description = String(node.attrs?.description ?? '')
        .replace(/\s+/g, ' ')
        .replace(/-{2,}/g, '-')
        .trim();
      const title =
        escapeText(String(node.attrs?.title ?? '').replace(/[[\]]/g, '')) || String(node.attrs?.href ?? '');
      const link = `[${title}](${formatHref(String(node.attrs?.href ?? ''))})`;
      return options.plain ? link : `${BOOKMARK_COMMENT(description)}\n${link}`;
    }
    case 'table':
      return table(node, options);
    case 'image': {
      const alt = String(node.attrs?.alt ?? '').replace(/[[\]]/g, '');
      const target =
        typeof node.attrs?.fileId === 'string' ? options.filePath?.(node.attrs.fileId) : undefined;
      const src = target ?? (typeof node.attrs?.src === 'string' ? node.attrs.src : null);
      // a resized picture keeps its width the way obsidian writes it, ![alt|300](path)
      const width = imageWidth(node.attrs?.width);
      const label = width ? `${alt}|${width}` : alt;
      // the caption is the picture's title, which other markdown apps show too
      const caption = String(node.attrs?.caption ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/["\\]/g, '\\$&');
      const picture = src
        ? `![${label}](${formatHref(src)}${caption ? ` "${caption}"` : ''})`
        : `*[image${alt ? `: ${alt}` : ''}]*`;
      return withBlockId(pictureLink(picture, node, options), node, options);
    }
    case 'fileAttachment': {
      const name = escapeText(String(node.attrs?.name ?? 'file'));
      const target = options.filePath?.(String(node.attrs?.fileId ?? ''));
      const file = target ? `[${name}](${formatHref(target)})` : `*[attachment: ${name}]*`;
      return withBlockId(file, node, options);
    }
    case 'callout': {
      const kind =
        typeof node.attrs?.kind === 'string' && node.attrs.kind
          ? node.attrs.kind
          : String(node.attrs?.tone ?? 'note');
      const fold = node.attrs?.fold === '+' || node.attrs?.fold === '-' ? node.attrs.fold : '';
      // a picked icon, or none, goes in obsidian's metadata after the type, [!note|icon:🔥]
      const icon = calloutIcon(node.attrs?.icon);
      const meta = [
        ...(typeof node.attrs?.meta === 'string' && node.attrs.meta ? [node.attrs.meta] : []),
        ...(node.attrs?.border === true ? ['border'] : []),
        ...(icon ? [`icon:${icon}`] : []),
      ];
      const metadata = meta.length ? `|${meta.join('|')}` : '';
      const title = typeof node.attrs?.title === 'string' && node.attrs.title ? ` ${node.attrs.title}` : '';
      const body = blocks(node.content ?? [], options);
      return prefixLines(`[!${kind}${metadata}]${fold}${title}\n${body}`, '> ', '>');
    }
    case 'tableOfContents':
      return options.plain ? null : '<!-- toc -->';
    case 'columns': {
      if (options.plain)
        return blocks(
          (node.content ?? []).flatMap((column) => column.content ?? []),
          options,
        );
      // plain html wrappers, other markdown apps show the columns one after another
      const columns = (node.content ?? []).map((column) => {
        // a column dragged to a width of its own, the others left as they were keep the file the same
        const width = columnWidth(column.attrs?.width);
        const open = width === null ? '<div data-column>' : `<div data-column data-width="${width}">`;
        return `${open}\n\n${blocks(column.content ?? [], options)}\n\n</div>`;
      });
      return `<div data-columns>\n${columns.join('\n')}\n</div>`;
    }
    case 'tabs': {
      if (options.plain)
        return (node.content ?? [])
          .map((tab) => [String(tab.attrs?.title ?? ''), blocks(tab.content ?? [], options)])
          .flat()
          .filter(Boolean)
          .join('\n\n');
      // the same wrappers as columns, each tab's title on its own. other apps show the tabs one after another
      const tabs = (node.content ?? []).map((tab) => {
        const title = String(tab.attrs?.title ?? '')
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        return `<div data-tab="${title}">\n\n${blocks(tab.content ?? [], options)}\n\n</div>`;
      });
      return `<div data-tabs>\n${tabs.join('\n')}\n</div>`;
    }
    case 'details': {
      const [summary, content] = node.content ?? [];
      const words = summary ? inline(summary.content ?? [], options) : '';
      const level = toggleLevel(summary?.attrs?.level);
      const body = content ? blocks(content.content ?? [], options) : '';
      if (options.plain)
        return [level ? `${'#'.repeat(level)} ${words}` : words, body].filter(Boolean).join('\n\n');
      // a toggle heading wraps its title in a heading tag, which browsers and other apps show as one
      const text = escapeHtml(words);
      const title = level ? `<h${level}>${text}</h${level}>` : text;
      // an open toggle is written open, so it is still open when the page comes back
      return `<details${node.attrs?.open === true ? ' open' : ''}>
<summary>${title}</summary>

${body}

</details>`;
    }
    default: {
      // unknown blocks keep their text so nothing silently disappears from an export
      if (node.content?.some((child) => child.type === 'text')) return inline(node.content, options);
      return node.content ? blocks(node.content, options) : null;
    }
  }
}

// two lists of a kind right after one another would be read back as one. markdown starts a new list where the
// marker changes, so the second has the other one
function otherMarkers(nodes: DocNode[]): Set<DocNode> {
  const turned = new Set<DocNode>();
  nodes.forEach((node, index) => {
    const before = nodes[index - 1];
    if (isList(node) && before?.type === node.type && !turned.has(before)) turned.add(node);
  });
  return turned;
}

function listItems(
  list: DocNode,
  marker: (index: number, item: DocNode) => string,
  options: SerializeOptions,
): string {
  return (list.content ?? [])
    .map((item, index) => {
      const bullet = marker(index, item);
      let children = item.content ?? [];
      const parts: string[] = [];
      // an item that starts empty never leaves a bare - on its line, under text that reads as a heading
      // underline. a picture moves up onto the line, anything else waits under a <br>
      if (isEmptyParagraph(children[0]) && /^[-*] $/.test(bullet)) {
        if (children[1]?.type === 'image') children = children.slice(1);
        else {
          parts.push(options.plain ? '' : '<br>');
          children = children.slice(1);
        }
      }
      // an item's own background is a comment at the end of its first line, other apps hide it
      const background = options.plain ? null : blockBackground(item);
      const turned = otherMarkers(children);
      children.forEach((child, childIndex) => {
        let text = block(child, options, turned.has(child)) ?? '';
        if (childIndex === 0 && background && !text.includes('\n'))
          text = `${text} ${BACKGROUND_COMMENT(background)}`;
        if (childIndex === 0 && parts.length === 0) parts.push(text);
        else parts.push((isList(child) ? '\n' : '\n\n') + text);
      });
      const body = parts.join('');
      const indent = ' '.repeat(/^[-*] \[/.test(bullet) ? 2 : bullet.length);
      return (
        bullet +
        body
          .split('\n')
          .map((line, i) => (i === 0 || line === '' ? line : indent + line))
          .join('\n')
      );
    })
    .join('\n');
}

function isList(node: DocNode): boolean {
  return node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList';
}

// a callout's own icon: an emoji, a flat icon such as icon:lightbulb:fill:orange, 'none' for no icon, or null for the one its type comes with
export function calloutIcon(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const icon = value.trim();
  return icon && icon.length <= 80 && !/[|\]\n]/.test(icon) ? icon : null;
}

export function imageWidth(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 40 && value <= 4000
    ? Math.round(value)
    : null;
}

// a column's share of its row, 1 being an even share, so a column with none keeps an even share beside
// columns that were dragged wider or narrower
export function columnWidth(value: unknown): number | null {
  const width = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return null;
  const rounded = Math.round(Math.min(20, Math.max(0.05, width)) * 1000) / 1000;
  return rounded === 1 ? null : rounded;
}

export function toggleLevel(value: unknown): 1 | 2 | 3 | 4 | 5 | 6 | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6
    ? (value as 1 | 2 | 3 | 4 | 5 | 6)
    : null;
}

export const HEADER_COLUMN = '<!-- header-column -->';
// a table's column widths in pixels, a comment above it like the header column, other apps leave it out
export const COLUMN_WIDTHS = (widths: number[]) => `<!-- column-widths: ${widths.join(' ')} -->`;
export const COLUMN_WIDTHS_PATTERN = /^<!--\s*column-widths:\s*([\d ]+?)\s*-->$/;
// cells merged across rows or columns, as row column rows columns of each, a comment above the table. the
// table itself keeps every cell, a merged one's text in its first, so other apps show the plain grid
export const MERGED_CELLS = (spans: CellSpan[]) =>
  `<!-- merged-cells: ${spans.map((span) => `${span.row} ${span.column} ${span.rows} ${span.columns}`).join(', ')} -->`;
export const MERGED_CELLS_PATTERN = /^<!--\s*merged-cells:\s*([\d ,]+?)\s*-->$/;
export type CellSpan = { row: number; column: number; rows: number; columns: number };

const span = (cell: DocNode, name: 'colspan' | 'rowspan') => {
  const value = Number(cell.attrs?.[name] ?? 1);
  return Number.isFinite(value) && value > 1 ? Math.min(100, Math.floor(value)) : 1;
};

// where each of a table's cells sits on its grid, a merged one in every place it covers, the way a
// browser lays out rowspan and colspan
export function tableGrid(node: DocNode): { grid: (DocNode | null)[][]; spans: CellSpan[] } {
  const grid: (DocNode | null)[][] = [];
  const spans: CellSpan[] = [];
  (node.content ?? []).forEach((row, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const cell of row.content ?? []) {
      while (grid[r]![c] !== undefined) c++;
      const rows = span(cell, 'rowspan');
      const columns = span(cell, 'colspan');
      if (rows > 1 || columns > 1) spans.push({ row: r, column: c, rows, columns });
      for (let dr = 0; dr < rows; dr++)
        for (let dc = 0; dc < columns; dc++)
          (grid[r + dr] ??= [])[c + dc] = dr === 0 && dc === 0 ? cell : null;
      c += columns;
    }
  });
  // a span past the last row has no line of its own to sit on
  grid.length = (node.content ?? []).length;
  return { grid, spans };
}

// a block's background colour is a comment on the line above it, other apps hide it and show the block as is
export const BACKGROUND_COMMENT = (color: ColorName) => `<!-- background: ${color} -->`;
export const BACKGROUND_PATTERN = /^<!--\s*background:\s*([a-z]+)\s*-->$/;
// a picture set to one side of the page, a comment above it like the background
export const ALIGN_COMMENT = (side: string) => `<!-- align: ${side} -->`;
export const ALIGN_PATTERN = /^<!--\s*align:\s*(left|right|center|justify)\s*-->$/;
// a link on a line of its own shown as a card with its title and description
export const BOOKMARK_COMMENT = (description: string) =>
  description ? `<!-- bookmark: ${description} -->` : '<!-- bookmark -->';
export const BOOKMARK_PATTERN = /^<!--\s*bookmark(?::\s*([\s\S]*?))?\s*-->$/;
// a link written with this title is shown as a mention, a chip with the linked page's title
export const MENTION_TITLE = 'mention';
// a line showing another page without that page's title
export const EMBED_TITLE_COMMENT = '<!-- embed: no title -->';
// an html code block drawn as a page under its code
export const PREVIEW_COMMENT = '<!-- preview -->';
// the words under a block of code. a comment can't hold --, so dashes in it are written single
export const CAPTION_COMMENT = (caption: string) =>
  `<!-- caption: ${caption.replace(/\s+/g, ' ').replace(/-{2,}/g, '-').trim()} -->`;
export const CAPTION_PATTERN = /^<!--\s*caption:\s*([\s\S]*?)\s*-->$/;
// a numbered list counted a, b, c. markdown only has numbers, so other apps show it numbered
export const LETTERS_COMMENT = '<!-- letters -->';
// a quote shown large, as a pull quote
export const LARGE_QUOTE_COMMENT = '<!-- quote: large -->';

export function blockBackground(node: DocNode): ColorName | null {
  const color = node.attrs?.backgroundColor;
  return typeof color === 'string' && (COLORS as readonly string[]).includes(color)
    ? (color as ColorName)
    : null;
}

// a table row is one line of markdown, so what sits in a cell is written on that line: text, pictures as
// ![](path), and lists as the html obsidian also reads inside a cell
function cellBlocks(nodes: DocNode[], options: SerializeOptions): string {
  let out = '';
  let previous: DocNode | null = null;
  for (const node of nodes) {
    const text = cellBlock(node, options);
    // lines between paragraphs are <br>, a list's own tags already start and end a line
    if (previous && options.plain) out += ' ';
    else if (previous && !isList(previous) && !isList(node)) out += '<br>';
    out += text;
    previous = node;
  }
  return out;
}

function cellBlock(node: DocNode, options: SerializeOptions): string {
  if (isList(node)) return listHtml(node, options);
  if (node.type === 'image' || node.type === 'fileAttachment') return block(node, options) ?? '';
  if (node.content?.some((child) => !isList(child) && child.type !== 'text' && child.content))
    return cellBlocks(node.content, options);
  return inline(node.content ?? [], options, true);
}

function listHtml(list: DocNode, options: SerializeOptions): string {
  if (options.plain)
    return (list.content ?? []).map((item) => cellBlocks(item.content ?? [], options)).join(', ');
  const ordered = list.type === 'orderedList';
  const task = list.type === 'taskList';
  const start = typeof list.attrs?.start === 'number' ? Math.max(0, Math.floor(list.attrs.start)) : 1;
  const open = ordered
    ? `<ol${start !== 1 ? ` start="${start}"` : ''}>`
    : `<ul${task ? ' data-type="taskList"' : ''}>`;
  const items = (list.content ?? []).map((item) => {
    const checked = task ? ` data-checked="${item.attrs?.checked === true}"` : '';
    return `<li${checked}>${cellBlocks(item.content ?? [], options)}</li>`;
  });
  return `${open}${items.join('')}</${ordered ? 'ol' : 'ul'}>`;
}

function table(node: DocNode, options: SerializeOptions): string {
  const { grid, spans } = tableGrid(node);
  const rows = grid.map((row) =>
    Array.from(row, (cell) =>
      cell
        ? cellBlocks(cell.content ?? [], options)
            .replace(/(?<!\\)\|/g, '\\|')
            .trim()
        : '',
    ),
  );
  if (rows.length === 0) return '';
  const width = Math.max(1, ...rows.map((row) => row.length));
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => row[i] ?? '');
  const line = (row: string[]) => `| ${pad(row).join(' | ')} |`;
  const [header, ...body] = rows;
  const lines = [line(header!), line(Array.from({ length: width }, () => '---')), ...body.map(line)];
  if (options.plain) return lines.join('\n');
  // markdown has no header column, a comment above the table keeps it. every row past the first starts
  // with a header cell when it is on
  const later = grid.slice(1).filter((row) => row[0]);
  const headerColumn = later.length > 0 && later.every((row) => row[0]?.type === 'tableHeader');
  // the widths columns were dragged to, by the first row's cells, 0 for one left to fit. a merged cell
  // holds one width for each column it covers
  const widths: number[] = [];
  for (const cell of node.content?.[0]?.content ?? []) {
    const own = Array.isArray(cell.attrs?.colwidth) ? (cell.attrs.colwidth as unknown[]) : [];
    for (let i = 0; i < span(cell, 'colspan'); i++) {
      const width = Number(own[i] ?? 0);
      widths.push(Number.isFinite(width) && width > 0 ? Math.round(width) : 0);
    }
  }
  const sized = widths.some((width) => width > 0) ? [COLUMN_WIDTHS(widths)] : [];
  const merged = spans.length > 0 ? [MERGED_CELLS(spans)] : [];
  return [...(headerColumn ? [HEADER_COLUMN] : []), ...sized, ...merged, ...lines].join('\n');
}

export function wikiLink(node: DocNode, options: SerializeOptions, inTable = false): string {
  const id = typeof node.attrs?.id === 'string' ? node.attrs.id : null;
  const stored = typeof node.attrs?.target === 'string' ? node.attrs.target : null;
  const target =
    (id ? (options.linkTarget?.(id) ?? options.titleOf?.(id)) : null) ??
    stored ??
    String(node.attrs?.label ?? '');
  const anchor = typeof node.attrs?.anchor === 'string' ? `#${node.attrs.anchor}` : '';
  const alias = typeof node.attrs?.alias === 'string' ? `${inTable ? '\\|' : '|'}${node.attrs.alias}` : '';
  const embed = node.attrs?.embed === true ? '!' : '';
  return `${embed}[[${target.replace(/[[\]|]/g, '')}${anchor}${alias.replace(/[[\]]/g, '')}]]`;
}

function inline(nodes: DocNode[], options: SerializeOptions, inTable = false): string {
  let out = '';
  const open: DocMark[] = [];
  let pendingSpace = '';

  const closeTo = (keep: number) => {
    while (open.length > keep) {
      const mark = open.pop()!;
      out += MARK_CLOSE[mark.type]!(mark);
    }
  };

  const openMark = (mark: DocMark) => {
    const comment = commentOf(mark);
    out += comment
      ? commentTag(comment, docToMarkdown({ type: 'doc', content: comment.body }, options).trim(), inTable)
      : MARK_OPEN[mark.type]!(mark);
    open.push(mark);
  };
  const keepOpen = (marks: DocMark[]) => {
    let keep = 0;
    while (keep < open.length && keep < marks.length && sameMark(open[keep]!, marks[keep]!)) keep++;
    closeTo(keep);
    return keep;
  };
  // a link to a page, a date or a formula, which can be commented on but has no other marks
  const piece = (node: DocNode, text: string) => {
    const comments = options.plain ? [] : (node.marks ?? []).filter((mark) => commentOf(mark));
    const keep = keepOpen(comments);
    out += pendingSpace;
    pendingSpace = '';
    comments.slice(keep).forEach(openMark);
    out += text;
  };

  for (const [index, node] of nodes.entries()) {
    if (node.type === 'softBreak') {
      if (options.plain || inTable) {
        closeTo(0);
        out += options.plain ? (inTable ? ' ' : '\n') : '<br>';
        pendingSpace = '';
        continue;
      }
      // marks that run on past the line break stay open, so bold across lines is written as it was
      const next = nodes[index + 1];
      const nextMarks =
        next?.type === 'text'
          ? sortMarks(next.marks ?? []).filter((mark) => mark.type !== 'code')
          : (next?.marks ?? []).filter((mark) => mark.type === 'comment');
      let keep = 0;
      while (keep < open.length && keep < nextMarks.length && sameMark(open[keep]!, nextMarks[keep]!)) keep++;
      closeTo(keep);
      out += '\n';
      pendingSpace = '';
      continue;
    }
    if (node.type === 'hardBreak') {
      closeTo(0);
      out += options.plain ? (inTable ? ' ' : '\n') : pendingSpace + (inTable ? '<br>' : '\\\n');
      pendingSpace = '';
      continue;
    }
    if (node.type === 'pageLink') {
      piece(node, wikiLink(node, options, inTable));
      continue;
    }
    if (node.type === 'linkMention') {
      // a link shown as a small chip with the page's title, an ordinary link with "mention" as its title
      const title = escapeText(String(node.attrs?.title ?? '').replace(/[[\]]/g, '')) || 'link';
      piece(node, `[${title}](${formatHref(String(node.attrs?.href ?? ''))} "${MENTION_TITLE}")`);
      continue;
    }
    if (node.type === 'dateMention') {
      // dates are written as links to that day's note, the way obsidian names daily notes
      const time = String(node.attrs?.time ?? '');
      const end = String(node.attrs?.end ?? '');
      const endTime = String(node.attrs?.endTime ?? '');
      const repeat = String(node.attrs?.repeat ?? '');
      piece(node, `[[${String(node.attrs?.date ?? '')}]]${/^\d{2}:\d{2}$/.test(time) ? ` ${time}` : ''}`);
      // runs until another day, and repeats, written the way obsidian's tasks plugin reads them
      if (/^\d{4}-\d{2}-\d{2}$/.test(end))
        out += ` → [[${end}]]${/^\d{2}:\d{2}$/.test(endTime) ? ` ${endTime}` : ''}`;
      if (repeat) out += ` ${REPEAT_MARK} ${repeat}`;
      continue;
    }
    if (node.type === 'inlineMath') {
      piece(node, `$${String(node.attrs?.latex ?? '').trim()}$`);
      continue;
    }
    if (node.type !== 'text' || !node.text) continue;

    const marks = sortMarks(node.marks ?? []).filter((mark) => !options.plain || !HTML_MARKS.has(mark.type));
    const isCode = marks.some((mark) => mark.type === 'code');
    const wrapping = marks.filter((mark) => mark.type !== 'code');
    const [, lead = '', core = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.text) ?? [];

    const keep = keepOpen(wrapping);
    out += pendingSpace + lead;
    if (core.length === 0) {
      pendingSpace = trail;
      continue;
    }
    wrapping.slice(keep).forEach(openMark);
    out += isCode ? codeSpan(core) : escapeText(core);
    pendingSpace = trail;
  }
  closeTo(0);
  return out + pendingSpace;
}

function sortMarks(marks: DocMark[]): DocMark[] {
  return marks
    .filter((mark) => mark.type === 'code' || MARK_ORDER.includes(mark.type))
    .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function sameMark(a: DocMark, b: DocMark): boolean {
  return (
    a.type === b.type &&
    a.attrs?.id === b.attrs?.id &&
    a.attrs?.href === b.attrs?.href &&
    (a.attrs?.color ?? null) === (b.attrs?.color ?? null)
  );
}

function codeSpan(text: string): string {
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  const padded = text.startsWith('`') || text.endsWith('`') ? ` ${text} ` : text;
  return `${fence}${padded}${fence}`;
}

function escapeHtml(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// escapes only what would turn into formatting, so files stay pleasant to read in other editors
export function escapeText(text: string): string {
  return escapeMath(
    text
      .replace(/[\\`*<]/g, (char) => `\\${char}`)
      // intraword underscores like snake_case never start emphasis
      .replace(/_/g, (char, index: number, all: string) =>
        /[\p{L}\p{N}]/u.test(all[index - 1] ?? '') && /[\p{L}\p{N}]/u.test(all[index + 1] ?? '')
          ? char
          : `\\${char}`,
      )
      .replace(/~~/g, '\\~\\~')
      .replace(/==/g, '\\=\\=')
      .replace(/\[(?=\[)/g, '\\[')
      .replace(/\](?=[([])/g, '\\]')
      .replace(/&(?=#?\w+;)/g, '\\&'),
  );
}

// escapes only the dollar signs the parser would read as the start of a formula
function escapeMath(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '\\') {
      out += char + (text[i + 1] ?? '');
      i++;
      continue;
    }
    out += char === '$' && opensMath(text, i) ? '\\$' : char;
  }
  return out;
}

function opensMath(text: string, start: number): boolean {
  const display = text[start + 1] === '$';
  const open = display ? 2 : 1;
  const next = text[start + open];
  if (!next || /\s/.test(next) || next === '$') return false;
  const closer = display ? '$$' : '$';
  let end = text.indexOf(closer, start + open);
  while (end !== -1 && text[end - 1] === '\\') end = text.indexOf(closer, end + 1);
  if (end === -1) return false;
  if (/\s$/.test(text.slice(start + open, end))) return false;
  return display || !/\d/.test(text[end + 1] ?? '');
}

function escapeLineStart(text: string): string {
  return text
    .replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+](?=\s)|={3,}|-{3,}|\$\$)/, '$1\\$2')
    .replace(/^(\s*)\[([^\]]*)\]:/, '$1\\[$2]:')
    .replace(/^(\s*\d+)([.)])(?=\s)/, '$1\\$2');
}

function formatHref(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
}

function prefixLines(text: string, prefix: string, emptyPrefix: string): string {
  return text
    .split('\n')
    .map((line) => (line.length === 0 ? emptyPrefix : prefix + line))
    .join('\n');
}

function longestRun(text: string, char: string): number {
  let longest = 0;
  let current = 0;
  for (const c of text) {
    current = c === char ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

function clampLevel(level: unknown): number {
  return typeof level === 'number' ? Math.min(6, Math.max(1, Math.floor(level))) : 1;
}
