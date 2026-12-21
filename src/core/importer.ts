import { databaseFromTable, parseCellValue } from './database';
import { inlineText } from './doc';
import { markdownToDoc } from './markdown/parse';
import type { ParseOptions } from './markdown/parse';
import { emptyDoc, newPageMeta } from './model';
import { readPageText, takeProperties } from './vault/pageFile';
import type { DocNode, FileMeta, PageId, PageMeta, PropDef, PropValue, WorkspaceState } from './model';
import { foldText } from './search';
import { childrenOf, livePages } from './tree';

// a file of an archive. pages and tables come with what is in them, any other file only needs its size, as it
// goes from the archive to where it is kept without passing through here
export interface ArchiveEntry {
  path: string;
  data?: Uint8Array;
  size?: number;
}

export interface ArchivePlan<Entry extends ArchiveEntry = ArchiveEntry> {
  pages: PageMeta[];
  docs: Record<PageId, DocNode>;
  files: Array<{ meta: FileMeta; entry: Entry }>;
  problems: string[];
}

const MAX_TABLE_ROWS = 5000;
// notion appends a 32 character hex id to every exported name
const NOTION_ID = /\s+[0-9a-f]{32}$/i;
const NOTION_FILE_ID = /([0-9a-f]{32})(?:_all)?$/i;
// a page in a relation, its name and then in brackets the file it was exported as, or its address on
// notion's site when it was left out of the export
const PAGE_LINK =
  /\s*([^]*?)\s*\((\S*?[0-9a-f]{32}(?:_all)?\.(?:md|csv|html?)|https?:\/\/(?:[\w-]+\.)*notion\.(?:so|site|com)\/\S+?)\)\s*(?:,|$)/iy;
const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export interface ImportedFile {
  title: string;
  doc: DocNode;
  fields: Partial<PageMeta>;
}

// notion's markdown keeps its own blocks as tags, <details>, <callout>, <columns>, <table_of_contents/> and
// <empty-block/>, with what is inside them indented by a tab, and block colours as {color="…"} after a line.
// they become the markdown morrow reads: the tabs come off, callouts become asides with their emoji, a
// heading marked {toggle="true"} becomes a toggle heading over the lines indented under it
const NOTION_MARKS = /<(details|callout|columns|table_of_contents|empty-block)\b|\{(color|toggle)="/;
const ATTRIBUTES = /\s*\{(?:\s*[a-z-]+="[^"]*")+\s*\}\s*$/i;

export function fromNotionMarkdown(text: string): string {
  if (!NOTION_MARKS.test(text)) return text;
  const out: string[] = [];
  // open containers: tags whose insides are indented one more tab, and toggle headings, which close
  // when a line is no deeper than the heading was
  const open: Array<{ kind: 'tag' } | { kind: 'heading'; tabs: number }> = [];
  let icon: string | null = null;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const tabs = /^\t*/.exec(raw)![0].length;
    // a toggle heading ends at the first line that is not indented under it
    while (raw.trim()) {
      const last = open[open.length - 1];
      if (last?.kind !== 'heading' || tabs > last.tabs) break;
      open.pop();
      out.push('', '</details>', '');
    }
    let line = raw;
    for (let i = 0; i < open.length && line.startsWith('\t'); i++) line = line.slice(1);
    const body = line.trim();
    const heading = /^(#{1,6})\s+(.*?)\s*\{[^}]*toggle="true"[^}]*\}\s*$/.exec(body);
    if (heading) {
      const level = Math.min(6, heading[1]!.length);
      out.push('', '<details>', `<summary><h${level}>${heading[2]}</h${level}></summary>`, '');
      open.push({ kind: 'heading', tabs });
      continue;
    }
    const tag = /^<(\/?)(details|callout|columns|column)\b([^>]*)>/i.exec(body);
    if (tag && !new RegExp(`</${tag[2]}>\\s*$`, 'i').test(body.slice(tag[0].length))) {
      const closing = tag[1] === '/';
      const name = tag[2]!.toLowerCase();
      if (closing) open.pop();
      else open.push({ kind: 'tag' });
      if (name === 'details') out.push('', closing ? '</details>' : '<details>');
      else if (name === 'callout') {
        if (closing) out.push('', '</aside>', '');
        else {
          out.push('', '<aside>');
          // the emoji goes in front of the first line, where the aside reads it from
          const emoji = /icon="([^"]+)"/.exec(tag[3] ?? '')?.[1] ?? null;
          icon = emoji && /\p{Extended_Pictographic}/u.test(emoji) ? emoji : null;
        }
      } else
        out.push(
          '',
          closing ? '</div>' : name === 'columns' ? '<div data-columns>' : '<div data-column>',
          '',
        );
      // a summary written on the same line as its tag
      const after = body.slice(tag[0].length).trim();
      if (after) out.push(after);
      continue;
    }
    if (/^<table_of_contents\b[^>]*\/?>(<\/table_of_contents>)?$/i.test(body)) {
      out.push('', '<!-- toc -->', '');
      continue;
    }
    if (/^<empty-block\s*\/?>$/i.test(body)) {
      out.push('', '<br>', '');
      continue;
    }
    line = line.replace(ATTRIBUTES, '').replace(/<\/?span\b[^>]*>/gi, '');
    if (icon && line.trim()) {
      line = `${icon} ${line.trimStart()}`;
      icon = null;
    }
    out.push(line);
  }
  for (const left of open.reverse()) if (left.kind === 'heading') out.push('', '</details>');
  return out.join('\n');
}

// an imported note's frontmatter becomes its title, icon, tags and properties rather than text on the page
export function readImportedFile(text: string, fallbackTitle: string, options: ParseOptions): ImportedFile {
  const read = readPageText(text);
  // frontmatter that is not valid yaml stays on the page as text, so nothing is lost
  const doc = markdownToDoc(fromNotionMarkdown(read.error ? text : read.body), options);
  const first = doc.content?.[0];
  const heading =
    first?.type === 'heading' && first.attrs?.level === 1 ? inlineText(first).trim() || null : null;
  const title = (read.error ? null : read.title) ?? heading ?? fallbackTitle;
  // the first heading is the title when it says the same, otherwise it stays in the text
  if (heading !== null && heading === title)
    doc.content = doc.content!.length > 1 ? doc.content!.slice(1) : emptyDoc().content!;
  const blocks = doc.content!;
  doc.content = blocks.map((node, index) =>
    isContentsList(node) || listsHeadingsBelow(node, blocks.slice(index + 1))
      ? { type: 'tableOfContents' }
      : node,
  );
  if (read.error) return { title, doc, fields: {} };
  const fields: Partial<PageMeta> = { tags: read.tags, extra: read.extra };
  if (read.icon) fields.icon = read.icon;
  if (read.kind === 'database' && read.database)
    Object.assign(fields, { kind: 'database', database: read.database });
  return { title, doc, fields };
}

// notion writes its table of contents as a list of links to the page's own headings, it becomes one again
function isContentsList(node: DocNode): boolean {
  if (node.type !== 'bulletList' || !node.content?.length) return false;
  return node.content.every((item) => {
    const [first, ...rest] = item.content ?? [];
    const parts = first?.type === 'paragraph' ? (first.content ?? []) : [];
    const href =
      parts.length === 1 ? parts[0]!.marks?.find((mark) => mark.type === 'link')?.attrs?.href : null;
    return (
      typeof href === 'string' &&
      /^((about:blank)?#.|https?:\/\/(www\.)?notion\.so\/[^#]*#.)/.test(href) &&
      rest.every((child) => isContentsList(child))
    );
  });
}

// notion can also write its table of contents as plain bullets, each one the text of a heading further down
function listsHeadingsBelow(node: DocNode, below: DocNode[]): boolean {
  if (node.type !== 'bulletList') return false;
  const fold = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  const headings = new Set(
    below.filter((block) => block.type === 'heading').map((block) => fold(inlineText(block))),
  );
  if (headings.size < 2) return false;
  let count = 0;
  const matches = (list: DocNode): boolean =>
    (list.content ?? []).every((item) => {
      const [first, ...rest] = item.content ?? [];
      if (first?.type !== 'paragraph' || !headings.has(fold(inlineText(first)))) return false;
      count++;
      return rest.every((child) => child.type === 'bulletList' && matches(child));
    });
  return matches(node) && count >= 2;
}

// rows of an imported database take their values out of their frontmatter, once every page is known
export function claimRowValues(pages: PageMeta[], newId: () => string): void {
  const byId = new Map(pages.map((page) => [page.id, page]));
  for (const page of pages) {
    const parent = page.parentId ? byId.get(page.parentId) : undefined;
    if (parent?.kind === 'database' && parent.database)
      takeProperties(parent.database, page.extra, page.properties, newId);
  }
}

export function mimeType(name: string): string {
  return MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

// turns a notion export or any folder of markdown files into pages, keeping the folder tree
export function planArchiveImport<Entry extends ArchiveEntry>(
  state: WorkspaceState,
  entries: Entry[],
  parentId: PageId | null,
  newId: () => string,
  now: number,
): ArchivePlan<Entry> {
  const steps = archiveImportSteps(state, entries, parentId, newId, now);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// the same a page at a time, handing back how much of the text it has read, so that something else can happen
// in between when there are thousands
export function* archiveImportSteps<Entry extends ArchiveEntry>(
  state: WorkspaceState,
  entries: Entry[],
  parentId: PageId | null,
  newId: () => string,
  now: number,
): Generator<number, ArchivePlan<Entry>> {
  const decoder = new TextDecoder();
  let read = 0;
  const textOf = (entry: Entry) => {
    read += entry.data?.byteLength ?? 0;
    return decoder.decode(entry.data);
  };
  const usable = entries
    .map((entry) => ({ ...entry, path: normalizePath(entry.path) }))
    .filter(
      (entry) =>
        entry.path && !entry.path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX'),
    );
  const root = commonWrapper(usable.map((entry) => entry.path));
  const files = usable
    .map((entry) => ({ ...entry, path: entry.path.slice(root.length) }))
    .filter((entry) => entry.path);

  const byTitle = titleIndex(state);
  const markdown = files.filter((entry) => /\.(md|markdown)$/i.test(entry.path));
  const tables = pickTables(files.filter((entry) => /\.csv$/i.test(entry.path)));
  const assets = new Map(
    files.filter((entry) => !/\.(md|markdown|csv)$/i.test(entry.path)).map((e) => [e.path, e]),
  );

  // every page is keyed by its path without the extension, which is also the folder holding its subpages
  const keys = new Map<string, { id: PageId; title: string }>();
  for (const entry of markdown)
    keys.set(stripExtension(entry.path), { id: newId(), title: cleanName(entry.path) });
  for (const entry of tables) {
    const key = tableKey(entry.path);
    if (!keys.has(key)) keys.set(key, { id: newId(), title: cleanName(key) });
  }
  // the first page of each name, for links that say no more than that
  const named = new Map<string, PageId>();
  for (const { id, title } of keys.values()) {
    const folded = title.toLowerCase();
    if (!named.has(folded)) named.set(folded, id);
  }
  const ownersOf = folderOwners([...keys.keys()]);
  const folders = new Map<string, { id: PageId; title: string }>();
  for (const key of [...keys.keys()]) {
    for (let dir = dirname(key); dir; dir = dirname(dir)) {
      if (ownersOf(dir).length || folders.has(dir)) continue;
      folders.set(dir, { id: newId(), title: cleanName(dir) });
    }
  }
  // the pages each page links to and the rows of each table, which tell two pages called the same apart when
  // the folder of their name holds the subpages of both
  const claims = new Map<string, Set<string>>();
  const claim = (key: string, child: string) =>
    void (claims.get(key) ?? claims.set(key, new Set()).get(key)!).add(child);
  const parentOf = (key: string): PageId | null => {
    const dir = dirname(key);
    if (!dir) return parentId;
    const owners = ownersOf(dir);
    const owner = owners.find((other) => claims.get(other)?.has(key)) ?? owners[0];
    return (owner === undefined ? folders.get(dir) : keys.get(owner))?.id ?? parentId;
  };

  const referenced = new Map<string, FileMeta>();
  const extras = new Map<PageId, Partial<PageMeta>>();
  const merge = (id: PageId, fields: Partial<PageMeta>) => extras.set(id, { ...extras.get(id), ...fields });
  const problems: string[] = [];
  const docs: Record<PageId, DocNode> = {};
  const titles = new Map<PageId, string>();

  for (const entry of markdown) {
    const key = stripExtension(entry.path);
    const page = keys.get(key)!;
    const base = dirname(entry.path);
    const parsed = readImportedFile(textOf(entry), page.title, {
      resolvePage: (title) => named.get(title.trim().toLowerCase()) ?? byTitle(title),
      // a link to another page of the export, notion's html export links its pages as .html files
      resolveLink: (href) => {
        const target = resolveHref(base, href);
        const linked = target ? stripExtension(target.replace(/\.html?$/i, '.md')) : null;
        if (linked === null || !keys.has(linked)) return null;
        claim(key, linked);
        return keys.get(linked)!.id;
      },
      resolveFile: (href) => {
        const target = resolveHref(base, href);
        const asset = target ? assets.get(target) : undefined;
        if (!asset) return null;
        let meta = referenced.get(asset.path);
        if (!meta) {
          const name = asset.path.split('/').pop()!;
          const size = asset.data?.byteLength ?? asset.size ?? 0;
          meta = { id: newId(), name, type: mimeType(name), size, createdAt: now };
          referenced.set(asset.path, meta);
        }
        return { fileId: meta.id, name: meta.name, image: meta.type.startsWith('image/') };
      },
    });
    docs[page.id] = parsed.doc;
    titles.set(page.id, parsed.title.replace(NOTION_ID, '') || page.title);
    extras.set(page.id, parsed.fields);
    yield read;
  }

  // the page a relation's link leads to, by the id notion ends its file's name with, wherever the file is
  const byNotionId = new Map(
    [...keys].flatMap(([key, page]) => {
      const id = NOTION_FILE_ID.exec(key)?.[1];
      return id ? [[id.toLowerCase(), { key, id: page.id }] as const] : [];
    }),
  );
  const linkedPage = (path: string) =>
    byNotionId.get(NOTION_FILE_ID.exec(path.replace(/\.[a-z]+$/i, ''))?.[1]?.toLowerCase() ?? '') ?? null;
  const relations: ImportedRelation[] = [];

  // the pages in the folder of each table, by their title
  const rowsIn = new Map<string, Map<string, Array<{ key: string; id: PageId }>>>();
  const tableKeys = new Set(tables.map((entry) => tableKey(entry.path)));
  for (const [key, page] of keys) {
    const title = (titles.get(page.id) ?? page.title).trim();
    for (const owner of ownersOf(dirname(key))) {
      if (!tableKeys.has(owner)) continue;
      const rows = rowsIn.get(owner) ?? rowsIn.set(owner, new Map()).get(owner)!;
      (rows.get(title) ?? rows.set(title, []).get(title)!).push({ key, id: page.id });
    }
  }

  // notion databases arrive as a csv of rows plus a folder with a page per row, they become real databases
  const newRows: PageMeta[] = [];
  for (const entry of tables) {
    const key = tableKey(entry.path);
    const page = keys.get(key)!;
    const rows = readCsv(textOf(entry));
    yield read;
    if (rows.length === 0) continue;
    if (rows.length > MAX_TABLE_ROWS + 1)
      problems.push(`Only the first ${MAX_TABLE_ROWS} rows of ${page.title} were imported.`);
    const [header, ...body] = rows.slice(0, MAX_TABLE_ROWS + 1);
    const database = databaseFromTable(header!, body, newId);
    // a column of links to pages is a relation, its values the names of the pages as they come in
    const linksIn = database.properties.map((prop, column) => {
      const cells = body.map((cells) => pageLinks(cells[column + 1] ?? ''));
      const filled = body.filter((cells) => (cells[column + 1] ?? '').trim()).length;
      if (!filled || cells.filter((links) => links?.length).length < filled) return null;
      Object.assign(prop, { type: 'relation', options: [] });
      const relation: ImportedRelation = { prop, database: page.id, targets: new Set(), links: new Set() };
      relations.push(relation);
      return {
        relation,
        rows: cells.map((links) => (links ?? []).map(({ title, path }) => ({ title, to: linkedPage(path) }))),
      };
    });
    merge(page.id, { kind: 'database', database });
    docs[page.id] ??= emptyDoc();
    const rowPages = rowsIn.get(key);
    body.forEach((cells, index) => {
      const title = (cells[0] ?? '').trim() || 'Untitled';
      const values: Record<string, PropValue> = {};
      // rows of the same name take their pages in turn
      const match = rowPages?.get(title)?.shift();
      database.properties.forEach((prop, column) => {
        const links = linksIn[column]?.rows[index];
        for (const { to } of links ?? []) {
          if (!to) continue;
          linksIn[column]!.relation.targets.add(to.key);
          if (match) linksIn[column]!.relation.links.add(`${match.id} ${to.id}`);
        }
        const value = links
          ? [...new Set(links.map(({ title, to }) => (to && titles.get(to.id)) || title))]
          : parseCellValue(prop, cells[column + 1] ?? '');
        if (value !== null && !(Array.isArray(value) && !value.length)) values[prop.id] = value;
      });
      if (match) {
        claim(key, match.key);
        merge(match.id, { properties: values });
        const doc = docs[match.id];
        if (doc) docs[match.id] = withoutPropertyLines(doc, header!.slice(1));
      } else {
        const id = newId();
        newRows.push(
          newPageMeta({ id, parentId: page.id, title, order: index, createdAt: now, properties: values }),
        );
        docs[id] = emptyDoc();
      }
    });
  }
  for (const folder of folders.values()) docs[folder.id] = emptyDoc();
  // a relation whose pages are all rows of one database is a relation to that database
  const tableIds = new Set(tables.map((entry) => keys.get(tableKey(entry.path))!.id));
  for (const { prop, targets } of relations) {
    const [target, ...others] = new Set([...targets].map(parentOf));
    if (target && !others.length && tableIds.has(target)) prop.relation = target;
  }
  joinTwoWay(relations);

  const all = [...keys.entries(), ...folders.entries()].sort(([a], [b]) => a.localeCompare(b));
  const counters = new Map<PageId | null, number>();
  const base = childrenOf(state.pages, parentId).length;
  const pages: PageMeta[] = all.map(([key, page]) => {
    const parent = parentOf(key);
    const order = counters.get(parent) ?? (parent === parentId ? base : 0);
    counters.set(parent, order + 1);
    return newPageMeta({
      id: page.id,
      parentId: parent,
      title: titles.get(page.id) ?? page.title,
      order,
      createdAt: now,
      ...extras.get(page.id),
    });
  });
  for (const row of newRows) row.order += counters.get(row.parentId) ?? 0;
  claimRowValues(pages, newId);

  return {
    pages: [...pages, ...newRows],
    docs,
    files: [...referenced.entries()].map(([path, meta]) => ({ meta, entry: assets.get(path)! })),
    problems,
  };
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
}

// a relation read out of a csv, the files its links lead to and which row links to which page
interface ImportedRelation {
  prop: PropDef;
  database: PageId;
  targets: Set<string>;
  links: Set<string>;
}

// two databases whose relations to each other link the same pages both ways had one two-way relation in
// notion, and have one again
function joinTwoWay(relations: ImportedRelation[]): void {
  for (const one of relations) {
    if (one.prop.backProp || !one.links.size) continue;
    const back = [...one.links].map((link) => link.split(' ').reverse().join(' '));
    const other = relations.find(
      (candidate) =>
        candidate !== one &&
        !candidate.prop.backProp &&
        candidate.database === one.prop.relation &&
        candidate.prop.relation === one.database &&
        candidate.links.size === back.length &&
        back.every((link) => candidate.links.has(link)),
    );
    if (!other) continue;
    one.prop.backProp = other.prop.id;
    other.prop.backProp = one.prop.id;
  }
}

// the pages a folder holds the subpages of. it is named after its page's file, and notion leaves the id off
// the folder while the file keeps it, so the subpages of Trip 0123….md are in Trip/. two pages called the
// same share one folder that way
function folderOwners(keys: string[]): (dir: string) => string[] {
  const known = new Set(keys);
  const named = (path: string) =>
    `${dirname(path)}/${cleanName(path).normalize('NFC').replace(/\s+/g, ' ').toLowerCase()}`;
  const byName = new Map<string, string[]>();
  for (const key of keys) byName.set(named(key), [...(byName.get(named(key)) ?? []), key]);
  return (dir) => (!dir ? [] : known.has(dir) ? [dir] : (byName.get(named(dir)) ?? []));
}

// a single folder wrapping everything, like notion's export folder, is not a page
function commonWrapper(paths: string[]): string {
  let prefix = '';
  for (;;) {
    const first = paths[0]?.slice(prefix.length).split('/')[0];
    if (!first || paths.some((path) => !path.startsWith(`${prefix}${first}/`))) return prefix;
    if (paths.some((path) => path === `${prefix}${first}.md` || path === `${prefix}${first}.csv`))
      return prefix;
    prefix = `${prefix}${first}/`;
  }
}

function pickTables<Entry extends ArchiveEntry>(entries: Entry[]): Entry[] {
  const byKey = new Map<string, Entry>();
  for (const entry of entries) {
    const key = tableKey(entry.path);
    const current = byKey.get(key);
    // notion writes both name.csv and name_all.csv, the second has every row
    if (!current || /_all\.csv$/i.test(entry.path)) byKey.set(key, entry);
  }
  return [...byKey.values()];
}

// a table's page, notion can write its rows twice, once for the view it was left in and once with them all
function tableKey(path: string): string {
  return stripExtension(path).replace(/_all$/, '');
}

function stripExtension(path: string): string {
  return path.replace(/\.(md|markdown|csv)$/i, '');
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function cleanName(path: string): string {
  const name = stripExtension(path.split('/').pop() ?? '').replace(/_all$/, '');
  return name.replace(NOTION_ID, '').trim() || 'Untitled';
}

// finds the workspace's own pages by title, looking through them once rather than for every link
function titleIndex(state: WorkspaceState): (title: string) => PageId | null {
  let index: Map<string, PageId> | null = null;
  return (title) => {
    if (!index) {
      index = new Map();
      for (const page of livePages(state.pages)) {
        const folded = foldText(page.title.trim());
        if (!index.has(folded)) index.set(folded, page.id);
      }
    }
    return index.get(foldText(title.trim())) ?? null;
  };
}

// resolves a relative href against the folder of the file that contains it
function resolveHref(base: string, href: string): string | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null;
  let decoded = href.split(/[?#]/)[0]!;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the raw text when it is not valid percent encoding
  }
  const parts = (base ? `${base}/${decoded}` : decoded).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

// the pages a cell of a relation names, in notion's way of writing one in a csv: Alpha (Projects/Alpha%20
// 0123….md), Beta (Projects/Beta%204567….md). null when the cell says anything else
export function pageLinks(cell: string): Array<{ title: string; path: string }> | null {
  if (!cell.includes('(')) return null;
  const links: Array<{ title: string; path: string }> = [];
  PAGE_LINK.lastIndex = 0;
  while (PAGE_LINK.lastIndex < cell.length) {
    const match = PAGE_LINK.exec(cell);
    if (!match) return null;
    links.push({ title: match[1]!.trim() || 'Untitled', path: match[2]! });
  }
  return links;
}

// a csv's rows, with pages in relations as their names alone
export function parseCsv(text: string): string[][] {
  return readCsv(text).map((cells) =>
    cells.map(
      (cell) =>
        pageLinks(cell)
          ?.map((link) => link.title)
          .join(', ') ?? cell,
    ),
  );
}

function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

// notion repeats a row's properties as "Name: value" lines at the top of its page, they now live in the database
function withoutPropertyLines(doc: DocNode, names: string[]): DocNode {
  const prefixes = names.map((name) => `${name.trim()}:`).filter((prefix) => prefix.length > 1);
  const content = [...(doc.content ?? [])];
  while (content.length > 0) {
    const first = content[0]!;
    const text = first.type === 'paragraph' ? inlineText(first).trim() : '';
    if (!text || !prefixes.some((prefix) => text.startsWith(prefix))) break;
    content.shift();
  }
  return content.length ? { ...doc, content } : emptyDoc();
}
