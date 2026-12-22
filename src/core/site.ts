// turns pages into a small static website: plain html files, one stylesheet, no scripts and nothing loaded from elsewhere
import { canvasFromDoc } from './canvas';
import { contactHref } from './contact';
import { mapsUrl } from './place';
import { formatValue, rowsOf, valueOf } from './database';
import { docToPlainText, inlineText } from './doc';
import { linksInDoc } from './links';
import { columnWidth } from './markdown/serialize';
import { displayTitle } from './model';
import type { DocMark, DocNode, FileId, PageId, PageMeta, WorkspaceState } from './model';
import { childrenOf, descendantsOf, livePages } from './tree';
import { safeFileName } from './vault/paths';

// the writing font picked in settings, which the page is shown in
export type SiteFont = 'serif' | 'sans' | 'mono';

export interface SiteOptions {
  // publish this page and its subpages, or every page when null
  rootId: PageId | null;
  title: string;
  // formulas as html, the app renders them with katex
  renderMath?: (latex: string, display: boolean) => string;
  font?: SiteFont;
}

export interface SiteFile {
  path: string;
  content: string;
}

export interface Site {
  files: SiteFile[];
  // stored files the pages show, with the path each one is copied to
  assets: Map<FileId, string>;
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SAFE_HREF = /^(https?:|mailto:|tel:)/i;

export function buildSite(state: WorkspaceState, options: SiteOptions): Site {
  const root = options.rootId ? state.pages[options.rootId] : undefined;
  const pages = root
    ? [root, ...descendantsOf(state.pages, root.id).filter((page) => page.trashedAt === null)]
    : livePages(state.pages);
  const live = new Set(livePages(state.pages).map((page) => page.id));
  // encrypted pages are never published
  const included = pages.filter((page) => live.has(page.id) && !page.encrypted);
  const ids = new Set(included.map((page) => page.id));

  // short readable file names, the published root is the home page
  const names = new Map<PageId, string>();
  const used = new Set<string>(['index']);
  for (const page of included) {
    if (root && page.id === root.id) {
      names.set(page.id, 'index.html');
      continue;
    }
    const base =
      safeFileName(displayTitle(page), 60)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^\p{L}\p{N}_-]/gu, '') || 'page';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    names.set(page.id, `${name}.html`);
  }

  const assets = new Map<FileId, string>();
  const assetPath = (fileId: FileId) => {
    let path = assets.get(fileId);
    if (!path) {
      const name = fileId.split('/').pop() ?? 'file';
      path = `files/${assets.size + 1}-${name.replace(/[^\w.-]/g, '_')}`;
      assets.set(fileId, path);
    }
    return path;
  };
  const href = (id: PageId) => (ids.has(id) ? names.get(id)! : null);

  const backlinks = new Map<PageId, PageId[]>();
  for (const page of included) {
    const doc = state.docs[page.id];
    if (!doc) continue;
    for (const link of linksInDoc(doc)) {
      if (!ids.has(link.targetId) || link.targetId === page.id) continue;
      const list = backlinks.get(link.targetId) ?? [];
      if (!list.includes(page.id)) list.push(page.id);
      backlinks.set(link.targetId, list);
    }
  }

  const topLevel = root
    ? [root]
    : included.filter((page) => page.parentId === null || !ids.has(page.parentId));
  const nav = (current: PageId) => {
    const branch = (list: PageMeta[], depth: number): string =>
      depth > 6 || list.length === 0
        ? ''
        : `<ul>${list
            .map((page) => {
              const children = childrenOf(state.pages, page.id).filter((child) => ids.has(child.id));
              // a flat icon is drawn by the app, the site only shows emoji
              const label = `${page.icon && !/^(icon|emoji):/.test(page.icon) ? `${escape(page.icon)} ` : ''}${escape(displayTitle(page))}`;
              return `<li><a href="${names.get(page.id)}"${page.id === current ? ' aria-current="page"' : ''}>${label}</a>${branch(children, depth + 1)}</li>`;
            })
            .join('')}</ul>`;
    return branch(topLevel, 0);
  };

  const context: RenderContext = {
    href,
    assetPath,
    titleOf: (id) => (state.pages[id] ? displayTitle(state.pages[id]) : null),
    renderMath: options.renderMath,
  };
  const files: SiteFile[] = [{ path: 'style.css', content: SITE_CSS }];
  for (const page of included) {
    const doc = state.docs[page.id];
    let main = '';
    if (page.kind === 'database' && page.database) main = databaseHtml(state, page, context);
    else if (page.kind === 'canvas') main = canvasHtml(doc, context);
    else if (doc) main = docToHtml(doc, context);
    const children = childrenOf(state.pages, page.id).filter(
      (child) => ids.has(child.id) && page.kind !== 'database',
    );
    const sub = children.length
      ? `<section class="subpages"><h2>Pages inside</h2><ul>${children.map((child) => `<li><a href="${names.get(child.id)}">${escape(displayTitle(child))}</a></li>`).join('')}</ul></section>`
      : '';
    const back = (backlinks.get(page.id) ?? [])
      .map((id) => `<li><a href="${names.get(id)}">${escape(displayTitle(state.pages[id]))}</a></li>`)
      .join('');
    const tags = page.tags.length
      ? `<p class="tags">${page.tags.map((tag) => `<span>#${escape(tag)}</span>`).join(' ')}</p>`
      : '';
    const description = escape(
      docToPlainText(doc ?? { type: 'doc' })
        .slice(0, 160)
        .replace(/\s+/g, ' '),
    );
    files.push({
      path: names.get(page.id)!,
      content: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${description}">
<meta name="generator" content="Morrow">
<title>${escape(displayTitle(page))} · ${escape(options.title)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body class="has-nav font-${options.font ?? 'serif'}">
<nav class="site-nav" aria-label="Pages"><a class="site-title" href="${root ? 'index.html' : (names.get(topLevel[0]?.id ?? '') ?? 'index.html')}">${escape(options.title)}</a>${nav(page.id)}</nav>
<main>
<article class="page">
<header><h1 class="page-title" dir="auto">${page.icon && !/^(icon|emoji):/.test(page.icon) ? `<span class="icon">${escape(page.icon)}</span> ` : ''}${escape(displayTitle(page))}</h1>${tags}</header>
<div class="page-body">${main}</div>
</article>
${sub}${back ? `<section class="backlinks"><h2>Linked from</h2><ul>${back}</ul></section>` : ''}
</main>
</body>
</html>
`,
    });
  }
  // a whole vault gets a home page that lists its top level pages
  if (!root) {
    files.push({
      path: 'index.html',
      content: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(options.title)}</title><link rel="stylesheet" href="style.css"></head>
<body class="has-nav font-${options.font ?? 'serif'}"><nav class="site-nav" aria-label="Pages"><a class="site-title" href="index.html">${escape(options.title)}</a>${nav('')}</nav><main><article class="page"><header><h1 class="page-title">${escape(options.title)}</h1></header><ul>${topLevel
        .map((page) => `<li><a href="${names.get(page.id)}">${escape(displayTitle(page))}</a></li>`)
        .join('')}</ul></article></main></body></html>
`,
    });
  }
  return { files, assets };
}

// one page as a file of its own, with the site's look written inside it, in the page's font and always light,
// as paper is
export function standalonePage(
  title: string,
  body: string,
  // more of a stylesheet written in after the site's, such as katex's for formulas
  options: { font?: SiteFont; icon?: string | null; styles?: string } = {},
): string {
  const icon =
    options.icon && !/^(icon|emoji):/.test(options.icon)
      ? `<span class="icon">${escape(options.icon)}</span> `
      : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Morrow">
<title>${escape(title)}</title>
<style>${SITE_CSS}${options.styles ?? ''}</style>
</head>
<body class="font-${options.font ?? 'serif'}">
<main>
<article class="page">
<header><h1 class="page-title" dir="auto">${icon}${escape(title)}</h1></header>
<div class="page-body">${body}</div>
</article>
</main>
</body>
</html>
`;
}

export interface RenderContext {
  href: (id: PageId) => string | null;
  assetPath: (fileId: FileId) => string;
  titleOf: (id: PageId) => string | null;
  renderMath: ((latex: string, display: boolean) => string) | undefined;
}

const MARK_TAGS: Record<string, [string, string]> = {
  bold: ['<strong>', '</strong>'],
  italic: ['<em>', '</em>'],
  // the tags notion's own export writes, so pages read the same in tools made for it
  underline: ['<span style="border-bottom:0.05em solid">', '</span>'],
  strike: ['<del>', '</del>'],
  code: ['<code>', '</code>'],
};

// morrow's colours by the names notion gives them, its green is notion's teal
const NOTION_COLORS: Record<string, string> = {
  gray: 'gray',
  brown: 'brown',
  orange: 'orange',
  yellow: 'yellow',
  green: 'teal',
  blue: 'blue',
  purple: 'purple',
  pink: 'pink',
  red: 'red',
  cyan: 'blue',
  indigo: 'purple',
  lime: 'teal',
};

export function notionColor(color: unknown): string | null {
  return typeof color === 'string' ? (NOTION_COLORS[color] ?? null) : null;
}

function wrapMarks(html: string, marks: DocMark[] = []): string {
  let out = html;
  for (const mark of marks) {
    if (mark.type === 'link') {
      const target = String(mark.attrs?.href ?? '');
      out = SAFE_HREF.test(target) ? `<a href="${escape(target)}" rel="noopener noreferrer">${out}</a>` : out;
    } else if (mark.type === 'textColor' || mark.type === 'highlight') {
      // coloured words and highlights in each of their colours, a highlight with none is yellow
      const color = notionColor(mark.attrs?.color) ?? (mark.type === 'highlight' ? 'yellow' : null);
      if (!color) continue;
      const name = mark.type === 'highlight' ? `${color}_background` : color;
      out = `<mark class="highlight-${name}" data-notion-highlight="${name}">${out}</mark>`;
    } else {
      const tags = MARK_TAGS[mark.type];
      if (tags) out = `${tags[0]}${out}${tags[1]}`;
    }
  }
  return out;
}

function formatDate(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function inline(nodes: DocNode[] = [], context: RenderContext): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return wrapMarks(escape(node.text ?? ''), node.marks);
        case 'hardBreak':
          return '<br>';
        case 'inlineMath': {
          const latex = String(node.attrs?.latex ?? '');
          const math = context.renderMath
            ? context.renderMath(latex, false)
            : `<code class="math">${escape(latex)}</code>`;
          return `<span data-notion-inline-equation="${escape(latex)}" class="notion-text-equation-token">${math}</span>`;
        }
        case 'linkMention': {
          const href = String(node.attrs?.href ?? '');
          const title = escape(String(node.attrs?.title || href));
          return SAFE_HREF.test(href)
            ? `<a href="${escape(href)}" rel="noopener noreferrer">${title}</a>`
            : title;
        }
        case 'dateMention':
          return `<time class="date-mention" datetime="${escape(String(node.attrs?.date ?? ''))}">${escape(formatDate(String(node.attrs?.date ?? '')))}</time>`;
        case 'pageLink': {
          const id = typeof node.attrs?.id === 'string' ? node.attrs.id : null;
          const label = escape(
            String(
              node.attrs?.alias ??
                (id ? context.titleOf(id) : null) ??
                node.attrs?.label ??
                node.attrs?.target ??
                '',
            ),
          );
          const target = id ? context.href(id) : null;
          return target
            ? `<a class="page-link" href="${target}">${label}</a>`
            : `<span class="page-link missing">${label}</span>`;
        }
        default:
          return inline(node.content, context);
      }
    })
    .join('');
}

// the languages code blocks are written in, by the names prism, which notion uses, knows them
const PRISM_NAMES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  'c#': 'csharp',
  cs: 'csharp',
  kt: 'kotlin',
  golang: 'go',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  plaintext: 'none',
  text: 'none',
};

// a block's background picked in morrow, as notion's class for it
const background = (node: DocNode) => {
  const color = notionColor(node.attrs?.backgroundColor);
  return color ? `block-color-${color}_background` : '';
};
// a merged cell's rows and columns, left out for a cell of its own
const spans = (cell: DocNode) =>
  (['colspan', 'rowspan'] as const)
    .map((name) => {
      const value = Math.floor(Number(cell.attrs?.[name] ?? 1));
      return value > 1 ? ` ${name}="${Math.min(100, value)}"` : '';
    })
    .join('');
const classes = (...names: string[]) => {
  const list = names.filter(Boolean).join(' ');
  return list ? ` class="${list}"` : '';
};

// an id for each heading made from its words, the same every time the page is exported, so links to a part of
// a page keep working. headings inside toggles and columns get one too
export function headingIds(doc: DocNode): Map<DocNode, string> {
  const ids = new Map<DocNode, string>();
  const used = new Set<string>();
  const visit = (node: DocNode) => {
    if (node.type === 'heading' || (node.type === 'detailsSummary' && Number(node.attrs?.level) >= 1)) {
      const base =
        inlineText(node)
          .toLowerCase()
          .trim()
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60) || 'section';
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      ids.set(node, id);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return ids;
}

const CALLOUT_COLORS: Record<string, string> = {
  note: 'blue',
  tip: 'teal',
  warning: 'yellow',
  danger: 'red',
};

export function docToHtml(doc: DocNode, context: RenderContext): string {
  const ids = headingIds(doc);
  const block = (node: DocNode): string => {
    const children = () => (node.content ?? []).map(block).join('\n');
    switch (node.type) {
      case 'paragraph':
        return `<p dir="auto"${classes(background(node))}>${inline(node.content, context)}</p>`;
      case 'heading': {
        // headings keep their own level, the page's title is its only h1 above them
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
        const id = ids.get(node);
        return `<h${level} dir="auto"${id ? ` id="${id}"` : ''}${classes(background(node))}>${inline(node.content, context)}</h${level}>`;
      }
      case 'bulletList':
        return `<ul class="bulleted-list">${children()}</ul>`;
      case 'orderedList':
        return `<ol class="numbered-list" start="${Number(node.attrs?.start ?? 1) || 1}"${node.attrs?.type === 'a' ? ' type="a"' : ''}>${children()}</ol>`;
      case 'listItem':
        return `<li dir="auto"${classes(background(node))}>${children()}</li>`;
      case 'taskList':
        return `<ul class="to-do-list">${children()}</ul>`;
      case 'taskItem': {
        // a ticked item is struck through and faded the way notion shows it, what is under it is indented
        const checked = node.attrs?.checked === true;
        const [first, ...rest] = node.content ?? [];
        const text = first?.type === 'paragraph' ? inline(first.content, context) : first ? block(first) : '';
        const nested = (first?.type === 'paragraph' ? rest : []).map(block).join('\n');
        return `<li dir="auto"${classes(background(node))}><input type="checkbox" class="checkbox ${checked ? 'checkbox-on' : 'checkbox-off'}" disabled${checked ? ' checked' : ''}> <span class="to-do-children-${checked ? 'checked' : 'unchecked'}">${text}</span>${nested ? `<div class="indented">${nested}</div>` : ''}</li>`;
      }
      case 'blockquote':
        return `<blockquote dir="auto"${classes(node.attrs?.size === 'large' ? 'quote-large' : '', background(node))}>${children()}</blockquote>`;
      case 'callout': {
        const title =
          typeof node.attrs?.title === 'string' && node.attrs.title
            ? `<p class="callout-title">${escape(node.attrs.title)}</p>`
            : '';
        const tone = String(node.attrs?.tone ?? 'note');
        const color =
          notionColor(node.attrs?.backgroundColor) ?? CALLOUT_COLORS[tone] ?? CALLOUT_COLORS.note!;
        const icon =
          typeof node.attrs?.icon === 'string' &&
          node.attrs.icon !== 'none' &&
          !/^(icon|emoji):/.test(node.attrs.icon)
            ? `<div class="icon">${escape(node.attrs.icon)}</div>`
            : '';
        return `<aside class="callout tone-${escape(tone)} block-color-${color}_background" data-notion-callout="" data-notion-callout-background="${color}_background">${icon}<div class="callout-body">${title}${children()}</div></aside>`;
      }
      case 'columns':
        return `<div class="column-list columns">${children()}</div>`;
      case 'column': {
        // a column dragged wider or narrower keeps its share of the row
        const width = columnWidth(node.attrs?.width);
        return `<div class="column"${width === null ? '' : ` style="flex-grow:${width}"`}>${children()}</div>`;
      }
      case 'tabs': {
        // radio buttons pick the tab, so they work with no script
        const group = `tabs-${++tabGroups}`;
        const bar = (node.content ?? [])
          .map((tab, index) => {
            const title = String(tab.attrs?.title ?? '').trim() || `${index + 1}`;
            return `<input type="radio" name="${group}" id="${group}-${index}"${index ? '' : ' checked'}><label for="${group}-${index}">${escape(title)}</label>`;
          })
          .join('');
        return `<div class="tabs">${bar}${children()}</div>`;
      }
      case 'tab':
        return `<div class="tab-panel">${children()}</div>`;
      case 'tableOfContents': {
        // every heading on the page, those in toggles and columns too, each a link to it and indented under
        // the bigger one before it
        const headings: DocNode[] = [];
        const visit = (child: DocNode) => {
          if (ids.has(child)) headings.push(child);
          for (const inner of child.content ?? []) visit(inner);
        };
        visit(doc);
        if (!headings.length) return '';
        const top = Math.min(...headings.map((heading) => Number(heading.attrs?.level ?? 1) || 1));
        return `<nav class="block-color-gray table_of_contents">${headings
          .map((heading) => {
            const indent = Math.min(3, Math.max(0, (Number(heading.attrs?.level ?? 1) || 1) - top));
            return `<div class="table_of_contents-item table_of_contents-indent-${indent}"><a class="table_of_contents-link" href="#${ids.get(heading)}">${escape(inlineText(heading))}</a></div>`;
          })
          .join('')}</nav>`;
      }
      case 'details': {
        const [summary, content] = node.content ?? [];
        const level = Number(summary?.attrs?.level);
        const title = inline(summary?.content, context);
        const id = summary ? ids.get(summary) : undefined;
        const heading =
          level >= 1 && level <= 6 ? `<h${level}${id ? ` id="${id}"` : ''}>${title}</h${level}>` : title;
        return `<details class="toggle"${node.attrs?.open === false ? '' : ' open'}><summary dir="auto">${heading}</summary><div class="indented">${(content?.content ?? []).map(block).join('\n')}</div></details>`;
      }
      case 'codeBlock': {
        const raw = typeof node.attrs?.language === 'string' ? node.attrs.language.toLowerCase() : '';
        const language = raw ? (PRISM_NAMES[raw] ?? raw) : 'none';
        const code = escape((node.content ?? []).map((child) => child.text ?? '').join(''));
        return `<pre class="code code-wrap"><code class="language-${escape(language)}" data-notion-code-syntax="${escape(language)}">${code}</code></pre>`;
      }
      case 'blockMath': {
        const latex = String(node.attrs?.latex ?? '');
        const math = context.renderMath ? context.renderMath(latex, true) : `<pre>${escape(latex)}</pre>`;
        return `<figure class="equation"><div class="equation-container"><span class="katex-display">${math}</span></div></figure>`;
      }
      case 'rawBlock':
        return `<pre class="raw">${escape(String(node.attrs?.text ?? ''))}</pre>`;
      case 'horizontalRule':
        return '<hr>';
      case 'table':
        return `<div class="table"><table class="simple-table">${children()}</table></div>`;
      case 'tableRow':
        return `<tr>${children()}</tr>`;
      case 'tableHeader':
        return `<th${classes(background(node))}${spans(node)}>${(node.content ?? []).map((child) => inline(child.content, context)).join('<br>')}</th>`;
      case 'tableCell':
        return `<td${classes(background(node))}${spans(node)}>${(node.content ?? []).map((child) => inline(child.content, context)).join('<br>')}</td>`;
      case 'image': {
        const alt = escape(String(node.attrs?.alt ?? ''));
        if (typeof node.attrs?.fileId === 'string') {
          const src = context.assetPath(node.attrs.fileId);
          const width = Number(node.attrs?.width);
          const style = width > 0 ? ` style="width:${Math.round(width)}px"` : '';
          const align =
            node.attrs?.align === 'left' || node.attrs?.align === 'right' ? ` image-${node.attrs.align}` : '';
          const caption = node.attrs?.caption
            ? `<figcaption>${escape(String(node.attrs.caption))}</figcaption>`
            : '';
          return `<figure class="image${align}"><a href="${src}"><img${style} src="${src}" alt="${alt}"></a>${caption}</figure>`;
        }
        // a published page never loads anything from elsewhere, remote images become links
        const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
        return SAFE_HREF.test(src)
          ? `<p><a href="${escape(src)}" rel="noopener noreferrer">${alt || 'Image'}</a></p>`
          : '';
      }
      // a published page never loads anything from elsewhere, websites and bookmarks are links
      case 'webEmbed':
      case 'bookmark': {
        const href = String(node.attrs?.src ?? node.attrs?.href ?? '');
        if (!SAFE_HREF.test(href)) return '';
        const title = escape(String(node.attrs?.title || href));
        const description = node.attrs?.description
          ? `<br><small>${escape(String(node.attrs.description))}</small>`
          : '';
        return `<p class="bookmark"><a href="${escape(href)}" rel="noopener noreferrer">${title}</a>${description}</p>`;
      }
      case 'fileAttachment': {
        const fileId = String(node.attrs?.fileId ?? '');
        return `<p class="file"><a href="${context.assetPath(fileId)}" download>${escape(String(node.attrs?.name ?? 'file'))}</a></p>`;
      }
      default:
        return children();
    }
  };
  return (doc.content ?? []).map(block).join('\n');
}

export function databaseHtml(state: WorkspaceState, page: PageMeta, context: RenderContext): string {
  const database = page.database!;
  const rows = rowsOf(state, page.id);
  const head = `<tr><th>Name</th>${database.properties.map((prop) => `<th>${escape(prop.name)}</th>`).join('')}</tr>`;
  const body = rows
    .map((row) => {
      const target = context.href(row.id);
      const title = escape(displayTitle(row));
      const cells = database.properties
        .map((prop) => {
          const value = valueOf(row, prop.id, database);
          const text = escape(formatValue(prop, value));
          // an email or a phone number opens the reader's mail or call app, a place opens it on the map
          const href = prop.type === 'place' ? mapsUrl(value) : contactHref(prop.type, value);
          const rel = href?.startsWith('https:') ? ' rel="noopener noreferrer"' : '';
          return `<td>${href ? `<a href="${escape(href)}"${rel}>${text}</a>` : text}</td>`;
        })
        .join('');
      return `<tr><td>${target ? `<a href="${target}">${title}</a>` : title}</td>${cells}</tr>`;
    })
    .join('');
  return `<div class="table"><table>${head}${body}</table></div>`;
}

function canvasHtml(doc: DocNode | undefined, context: RenderContext): string {
  const data = canvasFromDoc(doc);
  const cards = data.nodes
    .filter((node) => node.type !== 'group')
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((node) => {
      if (node.type === 'text')
        return `<div class="card">${node.text
          .split('\n')
          .map((line) => `<p>${escape(line)}</p>`)
          .join('')}</div>`;
      if (node.type === 'page') {
        const target = context.href(node.pageId);
        const title = escape(context.titleOf(node.pageId) ?? 'Missing page');
        return `<div class="card">${target ? `<a href="${target}">${title}</a>` : title}</div>`;
      }
      if (node.type === 'link')
        return SAFE_HREF.test(node.url)
          ? `<div class="card"><a href="${escape(node.url)}" rel="noopener noreferrer">${escape(node.url)}</a></div>`
          : '';
      if (node.type === 'file')
        return `<div class="card"><a href="${context.assetPath(node.file)}">${escape(node.file.split('/').pop() ?? '')}</a></div>`;
      return '';
    })
    .join('');
  return `<div class="cards">${cards}</div>`;
}

let tabGroups = 0;

const SITE_CSS = `:root{color-scheme:light;--bg:#fff;--text:#37352f;--muted:#787774;--line:#e9e9e7;--accent:#b04f29;--soft:rgba(55,53,47,.06);--code:#f7f6f3;--font-ui:Inter,ui-sans-serif,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;--font-serif:'Source Serif 4',Lyon-Text,Georgia,ui-serif,serif;--font-mono:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}body{margin:2em auto;max-width:900px;padding:0 24px;background:var(--bg);color:var(--text);font:16px/1.65 var(--font-serif)}
body.font-sans{font-family:var(--font-ui)}body.font-mono{font-family:var(--font-mono);font-size:14px}
body.has-nav{margin:0;max-width:none;padding:0;display:grid;grid-template-columns:260px minmax(0,1fr)}
.site-nav{position:sticky;top:0;height:100vh;overflow:auto;padding:24px 16px;border-right:1px solid var(--line);font:14px/1.5 var(--font-ui)}
.site-nav ul{list-style:none;margin:0;padding-left:12px}.site-nav>ul{padding:0}.site-nav a{display:block;padding:3px 6px;border-radius:5px;color:var(--muted);text-decoration:none}
.site-nav a:hover,.site-nav a[aria-current]{background:var(--soft);color:var(--text)}.site-title{font-weight:600;color:var(--text)!important;margin-bottom:12px}
main{width:100%}.has-nav main{max-width:760px;margin:0 auto;padding:56px 32px}a{color:inherit}
.page-title{font-family:var(--font-ui);font-size:2.5em;font-weight:700;line-height:1.2;margin:.5em 0 .4em}
h1{font-size:1.875em;margin:1.2em 0 .3em}h2{font-size:1.5em;margin:1.1em 0 .3em}h3{font-size:1.25em;margin:1em 0 .2em}h4{font-size:1.1em;margin:1em 0 .2em}h5,h6{font-size:1em;margin:1em 0 .2em}
h1,h2,h3,h4,h5,h6{font-family:var(--font-ui);font-weight:600;line-height:1.3}.font-serif h1,.font-serif h2,.font-serif h3,.font-serif h4{font-family:var(--font-serif)}.font-mono h1,.font-mono h2,.font-mono h3,.font-mono h4,.font-mono .page-title{font-family:var(--font-mono)}
.page-link{text-decoration:underline;text-decoration-color:rgba(55,53,47,.4)}.page-link.missing{color:var(--muted);text-decoration:none}
code,pre{font-family:var(--font-mono);font-size:.85em}code{padding:.15em .35em;border-radius:4px;background:rgba(135,131,120,.15);color:#eb5757}
pre.code{padding:30px 16px 24px;background:var(--code);border-radius:4px;overflow:auto;tab-size:2}pre.code-wrap{white-space:pre-wrap;word-break:break-all}pre code{padding:0;background:none;color:inherit}
blockquote{margin:.4em 0;padding:0 .9em;border-left:3px solid currentColor;font-size:1em}blockquote.quote-large{font-size:1.2em}
.callout{display:flex;gap:10px;padding:16px 16px 16px 12px;margin:.6em 0;border-radius:4px}.callout .icon{flex:none;width:1.5em;text-align:center}.callout-body{flex:1;min-width:0}.callout-body>:first-child{margin-top:0}.callout-body>:last-child{margin-bottom:0}.callout-title{font-weight:600;margin:0}
details.toggle>summary{cursor:pointer}details.toggle>summary>h1,details.toggle>summary>h2,details.toggle>summary>h3,details.toggle>summary>h4{display:inline}.indented{padding-left:1.5em}
ul.to-do-list{list-style:none;padding-left:0}ul.to-do-list .checkbox{margin:0 .4em 0 0;vertical-align:-.1em}.to-do-children-checked{text-decoration:line-through;opacity:.375}
.table_of_contents{margin:.5em 0}.table_of_contents-item{padding:2px 0}.table_of_contents-link{color:inherit;opacity:.7;text-decoration:none;border-bottom:1px solid rgba(55,53,47,.18)}.table_of_contents-indent-1{margin-left:1.5em}.table_of_contents-indent-2{margin-left:3em}.table_of_contents-indent-3{margin-left:4.5em}
.tabs{display:flex;flex-wrap:wrap;margin:1em 0}.tabs>input{position:absolute;opacity:0;pointer-events:none}.tabs>label{font:15px/1.5 var(--font-ui);padding:6px 12px;margin-bottom:-1px;border-bottom:2px solid transparent;color:var(--muted);cursor:pointer}.tabs>input:checked+label{color:var(--text);font-weight:600;border-bottom-color:var(--text)}.tabs>input:focus-visible+label{outline:2px solid var(--accent)}.tab-panel{display:none;width:100%;border-top:1px solid var(--line);padding-top:.4em}.tabs>input:nth-of-type(1):checked~.tab-panel:nth-of-type(1),.tabs>input:nth-of-type(2):checked~.tab-panel:nth-of-type(2),.tabs>input:nth-of-type(3):checked~.tab-panel:nth-of-type(3),.tabs>input:nth-of-type(4):checked~.tab-panel:nth-of-type(4),.tabs>input:nth-of-type(5):checked~.tab-panel:nth-of-type(5),.tabs>input:nth-of-type(6):checked~.tab-panel:nth-of-type(6),.tabs>input:nth-of-type(7):checked~.tab-panel:nth-of-type(7),.tabs>input:nth-of-type(8):checked~.tab-panel:nth-of-type(8),.tabs>input:nth-of-type(9):checked~.tab-panel:nth-of-type(9),.tabs>input:nth-of-type(10):checked~.tab-panel:nth-of-type(10),.tabs>input:nth-of-type(11):checked~.tab-panel:nth-of-type(11),.tabs>input:nth-of-type(12):checked~.tab-panel:nth-of-type(12),.tabs>input:nth-of-type(13):checked~.tab-panel:nth-of-type(13),.tabs>input:nth-of-type(14):checked~.tab-panel:nth-of-type(14),.tabs>input:nth-of-type(15):checked~.tab-panel:nth-of-type(15),.tabs>input:nth-of-type(16):checked~.tab-panel:nth-of-type(16),.tabs>input:nth-of-type(17):checked~.tab-panel:nth-of-type(17),.tabs>input:nth-of-type(18):checked~.tab-panel:nth-of-type(18),.tabs>input:nth-of-type(19):checked~.tab-panel:nth-of-type(19),.tabs>input:nth-of-type(20):checked~.tab-panel:nth-of-type(20){display:block}
.column-list{display:flex;gap:2em}.column-list>.column{flex:1 1 0;min-width:0}
.table{overflow:auto}table{border-collapse:collapse;font:14px/1.5 var(--font-ui)}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:#f7f6f3;font-weight:500}
img{max-width:100%;border-radius:3px}figure{margin:1em 0}figure.image{text-align:center}figcaption{font-size:.875em;color:var(--muted);margin-top:.4em;text-align:left}figure.image-left{text-align:left}figure.image-right{text-align:right}.equation-container{overflow:auto;text-align:center}
mark{color:inherit;background:none;border-radius:2px}.highlight-gray,.block-color-gray{color:#787774;fill:#787774}.highlight-gray_background,.block-color-gray_background{background:#f1f1ef}.highlight-brown,.block-color-brown{color:#9f6b53;fill:#9f6b53}.highlight-brown_background,.block-color-brown_background{background:#f4eeee}.highlight-orange,.block-color-orange{color:#d9730d;fill:#d9730d}.highlight-orange_background,.block-color-orange_background{background:#fbecdd}.highlight-yellow,.block-color-yellow{color:#cb912f;fill:#cb912f}.highlight-yellow_background,.block-color-yellow_background{background:#fbf3db}.highlight-teal,.block-color-teal{color:#448361;fill:#448361}.highlight-teal_background,.block-color-teal_background{background:#edf3ec}.highlight-blue,.block-color-blue{color:#337ea9;fill:#337ea9}.highlight-blue_background,.block-color-blue_background{background:#e7f3f8}.highlight-purple,.block-color-purple{color:#9065b0;fill:#9065b0}.highlight-purple_background,.block-color-purple_background{background:#f6f3f9}.highlight-pink,.block-color-pink{color:#c14c8a;fill:#c14c8a}.highlight-pink_background,.block-color-pink_background{background:#faf1f5}.highlight-red,.block-color-red{color:#d44c47;fill:#d44c47}.highlight-red_background,.block-color-red_background{background:#fdebec}
.tags span{font:13px var(--font-ui);color:var(--muted);background:var(--soft);padding:2px 8px;border-radius:99px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.card{border:1px solid var(--line);border-radius:10px;padding:12px 14px;font:15px/1.5 var(--font-ui)}.card p{margin:0}
.subpages,.backlinks{margin-top:3em;padding-top:1em;border-top:1px solid var(--line);font:15px/1.6 var(--font-ui)}.subpages h2,.backlinks h2{font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
@media (max-width:800px){body.has-nav{display:block}.site-nav{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}.has-nav main{padding:32px 20px}.column-list{display:block}}
@media print{body{margin:0;max-width:none}.site-nav{display:none}body.has-nav{display:block}}
`;
