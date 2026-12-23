// html pages brought into morrow, from a file or inside a zip such as notion's html export, turned into the
// markdown morrow keeps. pictures and links keep their addresses, a picture beside the page in the zip
// comes in with it the way it would from markdown
import { BACKGROUND_HEX, TEXT_HEX } from '../core/model';
import type { ColorName } from '../core/model';
import { commentTag } from '../core/comments';
import { newId } from './platform/files';
import {
  ALIGN_COMMENT,
  BACKGROUND_COMMENT,
  calloutIcon,
  CAPTION_COMMENT,
  LARGE_QUOTE_COMMENT,
} from '../core/markdown/serialize';

// notion's colour names as morrow's, its teal is morrow's green
const FROM_NOTION: Record<string, ColorName> = {
  gray: 'gray',
  brown: 'brown',
  orange: 'orange',
  yellow: 'yellow',
  teal: 'green',
  green: 'green',
  blue: 'blue',
  purple: 'purple',
  pink: 'pink',
  red: 'red',
};

// the colour notion gave something, from its highlight-red or block-color-red_background class, and
// whether it is a background
function notionColor(element: Element): { color: ColorName; background: boolean } | null {
  const named =
    element.getAttribute('data-notion-highlight') ??
    element.getAttribute('data-notion-callout-background') ??
    /(?:^|\s)(?:highlight|block-color)-([a-z]+(?:_background)?)(?:\s|$)/.exec(element.className)?.[1] ??
    null;
  if (!named) return null;
  const background = named.endsWith('_background');
  const color = FROM_NOTION[named.replace(/_background$/, '')];
  return color ? { color, background } : null;
}

// notion colours the words of a whole block with a class on the block, morrow colours the words themselves.
// words with a colour of their own keep it, a callout takes the colour as its tone
function colourWords(root: Element): void {
  for (const block of root.querySelectorAll('[class*="block-color-"]')) {
    const found = notionColor(block);
    if (!found || found.background || block.matches('aside, nav, [data-notion-callout]')) continue;
    const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const words: Text[] = [];
    while (walker.nextNode()) words.push(walker.currentNode as Text);
    for (const text of words) {
      if (!text.data.trim()) continue;
      let holder = text.parentElement!;
      while (holder !== block && (notionColor(holder)?.background ?? true)) holder = holder.parentElement!;
      if (holder !== block) continue;
      const mark = block.ownerDocument.createElement('mark');
      mark.className = `highlight-${found.color}`;
      text.replaceWith(mark);
      mark.append(text);
    }
  }
}

// the notes morrow keeps above a block for what markdown cannot say about it
function notesOf(element: Element): string[] {
  const found = notionColor(element);
  const side = /text-align:\s*(center|right|justify)/.exec(element.getAttribute('style') ?? '')?.[1];
  return [
    ...(found?.background ? [BACKGROUND_COMMENT(found.color)] : []),
    ...(side && element.matches('p, h1, h2, h3, h4, h5, h6') ? [ALIGN_COMMENT(side)] : []),
    ...(element.matches('blockquote.quote-large') ? [LARGE_QUOTE_COMMENT] : []),
  ];
}

const BLOCK = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'MAIN',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'FIGURE',
  'BODY',
  'NAV',
]);

function escapeText(text: string): string {
  return text.replace(/([\\`*_[\]<>#])/g, '\\$1');
}

// the formula katex drew, as it was written. notion's export and morrow's both keep it with what is drawn
function latexOf(element: Element): string | null {
  const latex =
    element.getAttribute('data-notion-inline-equation') ??
    element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ??
    null;
  return latex?.trim() ? latex.trim() : null;
}

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText((node.textContent ?? '').replace(/\s+/g, ' '));
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const element = node as Element;
  const inner = () => [...element.childNodes].map(inline).join('');
  if (element.matches('.notion-text-equation-token, .katex')) {
    const latex = latexOf(element);
    if (latex) return `$${latex.replace(/\s+/g, ' ')}$`;
  }
  switch (element.tagName) {
    case 'STRONG':
    case 'B': {
      const text = inner().trim();
      return text ? `**${text}**` : '';
    }
    case 'EM':
    case 'I': {
      const text = inner().trim();
      return text ? `*${text}*` : '';
    }
    case 'S':
    case 'DEL':
    case 'STRIKE': {
      const text = inner().trim();
      return text ? `~~${text}~~` : '';
    }
    case 'U':
      return `<u>${inner()}</u>`;
    case 'MARK':
    case 'SPAN': {
      const comment = element.getAttribute('data-morrow-comment');
      if (comment) {
        const time = element.getAttribute('data-time');
        const tag = { id: comment, time: time ? Number(time) : null };
        return `${commentTag(tag, element.getAttribute('data-note') ?? '')}${inner()}</span>`;
      }
      // notion's coloured words and highlights, in morrow's own colours
      const found = notionColor(element);
      if (found)
        return found.background
          ? `<mark style="background: ${BACKGROUND_HEX[found.color]}">${inner()}</mark>`
          : `<span style="color: ${TEXT_HEX[found.color]}">${inner()}</span>`;
      if (element.tagName === 'SPAN') {
        // notion's underline
        if (/border-bottom:\s*0?\.05em solid/.test(element.getAttribute('style') ?? ''))
          return `<u>${inner()}</u>`;
        return inner();
      }
      return `==${inner()}==`;
    }
    case 'CODE':
      return `\`${(element.textContent ?? '').replace(/`/g, "'")}\``;
    case 'BR':
      return '\\\n';
    case 'A': {
      const href = element.getAttribute('href') ?? '';
      // notion wraps a picture in a link to the picture itself, which is just the picture
      const only = element.children.length === 1 ? element.children[0] : null;
      if (only?.tagName === 'IMG' && only.getAttribute('src') === href && !element.textContent?.trim())
        return image(only);
      // notion's link to a subpage carries the subpage's icon, the page keeps its own
      const text =
        (element.closest('.link-to-page')
          ? [...element.childNodes]
              .filter((child) => !(child instanceof Element && child.classList.contains('icon')))
              .map(inline)
              .join('')
              .trim()
          : inner().trim()) || href;
      return href && !href.startsWith('javascript:') ? `[${text}](${formatHref(href)})` : text;
    }
    case 'IMG':
      return image(element);
    case 'SCRIPT':
    case 'STYLE':
    case 'NOSCRIPT':
    case 'TEMPLATE':
      return '';
    default:
      return inner();
  }
}

// notion lists the comments on a page's text at the end of its export, each with the line it is on. every
// one goes back on its words, and one whose words are not found stays in the list so nothing is lost
function attachComments(page: Document, main: Element): void {
  for (const list of page.querySelectorAll('details')) {
    const summary = list.querySelector(':scope > summary');
    if (summary?.textContent?.trim().toLowerCase() !== 'inline comments') continue;
    for (const line of [...list.querySelectorAll('p')]) {
      const notes = line.nextElementSibling;
      if (notes?.tagName !== 'UL') continue;
      const place = findWords(main, line, list);
      if (!place) continue;
      // two comments on the same words lie one in the other
      for (const item of notes.children) {
        const id = newId().slice(0, 8);
        wrapWords(main, place, () => commentHolder(page, item, id));
      }
      const entry = line.parentElement === list ? null : line.parentElement;
      line.remove();
      notes.remove();
      if (entry && !entry.textContent?.trim()) entry.remove();
    }
    const holder = list.parentElement?.matches('span') ? list.parentElement : list;
    if (![...list.children].some((child) => child !== summary && child.textContent?.trim())) holder.remove();
    else if (!main.contains(holder)) main.append(list);
  }
}

// where words start and end in the page, both letters among them
interface Words {
  first: { node: Text; offset: number };
  last: { node: Text; offset: number };
}

// the words a comment is on: the marked part of its line, or the whole line, which notion may cut short
function findWords(main: Element, line: Element, list: Element): Words | null {
  const copy = line.cloneNode(true) as Element;
  const label = copy.querySelector('b, strong');
  if (label && /^block text$/i.test(label.textContent?.trim() ?? '')) label.remove();
  const clean = (text: string) => text.replace(/\s+/g, ' ');
  const whole = clean(copy.textContent ?? '').replace(/^ ?: ?/, '');
  const marked = clean(
    [...copy.querySelectorAll('mark')].map((mark) => mark.textContent ?? '').join(''),
  ).trim();
  const context = whole.replace(/ ?(?:…|\.\.\.) ?$/, '').trim();
  const words = marked || context;
  if (!words) return null;

  // the text of the page with a space for every run of them, a line break between blocks, and where each
  // letter came from
  const from: Words['first'][] = [];
  let text = '';
  const walker = main.ownerDocument.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  let block: Element | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (list.contains(node) || node.parentElement?.closest('pre, script, style, .katex')) continue;
    const holder = node.parentElement!.closest(
      'p, li, h1, h2, h3, h4, h5, h6, td, th, summary, blockquote, div',
    );
    if (holder !== block && text) {
      text += '\n';
      from.push({ node, offset: 0 });
    }
    block = holder;
    for (let offset = 0; offset < node.data.length; offset++) {
      const char = /\s/.test(node.data[offset]!) ? ' ' : node.data[offset]!;
      if (char === ' ' && /[ \n]$/.test(text)) continue;
      text += char;
      from.push({ node, offset });
    }
  }
  const lineAt = context ? text.indexOf(context) : -1;
  const inLine = lineAt === -1 ? -1 : text.slice(lineAt, lineAt + context.length).indexOf(words);
  const start = inLine === -1 ? text.indexOf(words) : lineAt + inLine;
  if (start === -1) return null;
  return { first: from[start]!, last: from[start + words.length - 1]! };
}

function wrapWords(main: Element, words: Words, holder: () => Element | null): void {
  const { first, last } = words;
  const pieces: Text[] = [];
  const walker = main.ownerDocument.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (pieces.length || node === first.node) pieces.push(node);
    if (node === last.node) break;
  }
  for (const node of pieces) {
    const end = node === last.node ? last.offset + 1 : node.data.length;
    const start = node === first.node ? first.offset : 0;
    if (end < node.data.length) node.splitText(end);
    const piece = start > 0 ? node.splitText(start) : node;
    // the next comment on the same words goes right around them
    if (node === first.node) words.first = { node: piece, offset: 0 };
    if (node === last.node) words.last = { node: piece, offset: piece.data.length - 1 };
    if (!piece.data.trim()) continue;
    const span = holder();
    if (!span) return;
    piece.replaceWith(span);
    span.append(piece);
  }
}

function commentHolder(page: Document, item: Element, id: string): Element | null {
  const time = item.querySelector('time');
  const written = Date.parse(
    time?.getAttribute('datetime') ?? (time?.textContent ?? '').replace(/^@/, '').replace(/\s+/g, ' ').trim(),
  );
  const body = item.cloneNode(true) as Element;
  body.querySelector('time')?.remove();
  const note = blocks(body).join('\n\n').trim();
  if (!note) return null;
  const span = page.createElement('span');
  span.setAttribute('data-morrow-comment', id);
  span.setAttribute('data-note', note);
  if (!Number.isNaN(written)) span.setAttribute('data-time', String(written));
  return span;
}

function formatHref(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
}

function image(element: Element): string {
  const src = element.getAttribute('src') ?? '';
  // a picture held in the page itself would fill the markdown, it is left out
  if (!src || src.startsWith('data:')) return '';
  const alt = (element.getAttribute('alt') ?? '').replace(/[[\]]/g, '');
  // a caption under the picture, notion's figcaption, is its title
  const caption = (element.closest('figure')?.querySelector('figcaption')?.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/["\\]/g, '\\$&');
  return `![${alt}](${formatHref(decodeURI(src))}${caption ? ` "${caption}"` : ''})`;
}

function list(element: Element, depth: number): string {
  const ordered = element.tagName === 'OL';
  let index = Number(element.getAttribute('start')) || 1;
  return [...element.children]
    .filter((child) => child.tagName === 'LI')
    .map((item) => {
      const checkbox = item.querySelector(':scope > input[type="checkbox"]');
      const marker = ordered
        ? `${index++}. `
        : checkbox
          ? `- [${(checkbox as HTMLInputElement).checked || checkbox.hasAttribute('checked') ? 'x' : ' '}] `
          : '- ';
      const own = [...item.childNodes].filter(
        (child) => !(child instanceof Element && (child.tagName === 'UL' || child.tagName === 'OL')),
      );
      const text = own.map(inline).join('').replace(/\s+/g, ' ').trim();
      const nested = [...item.children]
        .filter((child) => child.tagName === 'UL' || child.tagName === 'OL')
        .map((child) => list(child, depth + 1))
        .join('\n');
      const pad = '  '.repeat(depth);
      return `${pad}${marker}${text}${nested ? `\n${nested}` : ''}`;
    })
    .join('\n');
}

function table(element: Element): string {
  const rows = [...element.querySelectorAll('tr')].map((row) =>
    [...row.children].map((cell) =>
      [...cell.childNodes].map(inline).join('').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim(),
    ),
  );
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  return [
    line(rows[0]!),
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...rows.slice(1).map(line),
  ].join('\n');
}

function blocks(parent: Element): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => {
    const text = run.replace(/[ \t]+/g, ' ').trim();
    if (text) out.push(text);
    run = '';
  };
  for (const node of parent.childNodes) {
    if (!(node instanceof Element)) {
      run += inline(node);
      continue;
    }
    const tag = node.tagName;
    const heading = /^H([1-6])$/.exec(tag);
    if (heading) {
      flush();
      const text = [...node.childNodes].map(inline).join('').replace(/\s+/g, ' ').trim();
      if (text) out.push([...notesOf(node), `${'#'.repeat(Number(heading[1]))} ${text}`].join('\n'));
    } else if (tag === 'UL' || tag === 'OL') {
      flush();
      const text = list(node, 0);
      if (text) out.push(text);
    } else if (tag === 'PRE') {
      flush();
      const code = node.textContent ?? '';
      const named = /(?:^|\s)language-(\S+)/.exec(node.querySelector('code')?.className ?? '')?.[1] ?? '';
      // notion's name for code in no language, and prism's
      const language = /^(plaintext|plain|none)$/i.test(named) ? '' : named.toLowerCase();
      const fence = code.includes('```') ? '~~~~' : '```';
      const words = node.closest('figure')?.querySelector('figcaption')?.textContent?.trim();
      out.push(
        `${words ? `${CAPTION_COMMENT(words)}\n` : ''}${fence}${language}\n${code.replace(/\n$/, '')}\n${fence}`,
      );
    } else if (tag === 'BLOCKQUOTE') {
      flush();
      const inner = blocks(node).join('\n\n');
      if (inner)
        out.push(
          [...notesOf(node), ...inner.split('\n').map((line) => (line ? `> ${line}` : '>'))].join('\n'),
        );
    } else if (tag === 'HR') {
      flush();
      out.push('---');
    } else if (node.matches('figure.equation, .katex-display')) {
      flush();
      const latex = latexOf(node);
      if (latex) out.push(`$$\n${latex}\n$$`);
    } else if (tag === 'TABLE') {
      flush();
      const text = table(node);
      if (text) out.push(text);
    } else if (tag === 'IMG') {
      flush();
      const text = image(node);
      if (text) out.push(text);
    } else if (node.matches('nav.table_of_contents, .table_of_contents')) {
      // notion's table of contents, a list of links to its headings, becomes morrow's own that keeps up
      flush();
      out.push('<!-- toc -->');
    } else if (tag === 'ASIDE' || node.hasAttribute('data-notion-callout')) {
      // a notion callout with its emoji and colour
      flush();
      out.push(callout(node));
    } else if (tag === 'DETAILS') {
      flush();
      const summary = node.querySelector(':scope > summary');
      const title = summary ? [...summary.childNodes].map(inline).join('').trim() : '';
      if (summary) summary.remove();
      const inner = blocks(node).join('\n\n');
      out.push(`<details>\n<summary>${title}</summary>\n\n${inner}\n\n</details>`);
    } else if (tag === 'FIGCAPTION' && node.closest('figure')?.querySelector('img, pre')) {
      // already the caption of the picture or the code
      flush();
    } else if (BLOCK.has(tag) || tag === 'FIGCAPTION') {
      flush();
      const [first, ...rest] = blocks(node);
      if (first) out.push([...(tag === 'P' ? notesOf(node) : []), first].join('\n'), ...rest);
    } else if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK'].includes(tag)) {
      continue;
    } else {
      run += inline(node);
    }
  }
  flush();
  return out;
}

const TONE_OF: Partial<Record<ColorName, string>> = {
  red: 'danger',
  orange: 'warning',
  yellow: 'warning',
  green: 'tip',
};

function callout(element: Element): string {
  const found = notionColor(element);
  const shown = element.querySelector(':scope > div > .icon, :scope > .icon');
  const icon = element.getAttribute('data-notion-callout-icon') ?? shown?.textContent?.trim() ?? '';
  const iconHolder = [...element.children].find((child) => shown && child.contains(shown));
  const body = document.createElement('div');
  for (const child of [...element.childNodes]) if (child !== iconHolder) body.append(child.cloneNode(true));
  const inner = blocks(body).join('\n\n');
  const tone = (found && TONE_OF[found.color]) || 'note';
  // without a background it has a border only
  const bare = !found && element.getAttribute('data-notion-callout-background') === 'default';
  const meta = `${bare ? '|border' : ''}${calloutIcon(icon) ? `|icon:${calloutIcon(icon)}` : ''}`;
  const quote = `[!${tone}${meta}]\n${inner}`
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
  return found ? `${BACKGROUND_COMMENT(found.color)}\n${quote}` : quote;
}

// an html page as markdown, with its title from the page's own title or first heading
export function htmlToMarkdown(html: string): { title: string | null; markdown: string } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = doc.querySelector('title')?.textContent?.trim() || null;
  // notion puts its own heading with the page's title at the top, which is the page's title here
  const main = doc.querySelector('article .page-body') ?? doc.body;
  colourWords(main);
  attachComments(doc, main);
  const parts = blocks(main);
  if (title && parts[0] === `# ${escapeText(title)}`) parts.shift();
  return { title, markdown: parts.join('\n\n') + (parts.length ? '\n' : '') };
}

// a page's title and markdown, the title written as its first heading the way a markdown file would be
export function htmlFileToMarkdown(html: string, fallbackTitle: string): string {
  const { title, markdown } = htmlToMarkdown(html);
  return `# ${title ?? fallbackTitle}\n\n${markdown}`;
}
