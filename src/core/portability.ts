import { canvasFromDoc, canvasMode } from './canvas';
import { mindOutline } from './mindmap';
import { cloneDoc, fileIdsInDoc, isRecord } from './doc';
import { findDailyNote, findJournal } from './daily';
import { fileIdsInProperties, findDatabaseOf, withFilesAt } from './database';
import { readImportedFile } from './importer';
import { pageHref, picturePage, refreshLinkLabels } from './links';
import { pageToMarkdown } from './markdown/serialize';
import { displayTitle, newPageMeta, SCHEMA_VERSION } from './model';
import type { DocNode, FileId, FileMeta, PageId, PageMeta, WorkspaceState } from './model';
import { readWorkspace } from './migrations';
import { errorMessage, fail, ok } from './result';
import type { Result } from './result';
import { pageIdByTitle } from './search';
import { childrenOf, livePages } from './tree';
import { readPageText } from './vault/pageFile';

export const BACKUP_FORMAT = 'morrow-backup';

export interface BackupFile extends FileMeta {
  // base64 encoded bytes
  data: string;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  pages: PageMeta[];
  docs: Record<PageId, DocNode>;
  files: BackupFile[];
}

export interface ParsedBackup {
  pages: PageMeta[];
  docs: Record<PageId, DocNode>;
  files: BackupFile[];
  problems: string[];
}

export interface InsertPlan {
  pages: PageMeta[];
  docs: Record<PageId, DocNode>;
  skipped: number;
  problems: string[];
}

export function createBackup(state: WorkspaceState, now: Date, files: BackupFile[] = []): Backup {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    // encrypted pages are left out, their encrypted files in the vault are their backup
    pages: Object.values(state.pages).filter((page) => !page.encrypted),
    docs: Object.fromEntries(Object.entries(state.docs).filter(([id]) => !state.pages[id]?.encrypted)),
    files,
  };
}

// every file referenced by any page, including pages in the trash
// the files pages use: images and attachments in them, their covers, pictures placed on a canvas and the
// files a database row holds in its files properties
export function referencedFileIds(state: WorkspaceState): Set<FileId> {
  const ids = new Set<FileId>();
  for (const doc of Object.values(state.docs)) {
    for (const id of fileIdsInDoc(doc)) ids.add(id);
    for (const node of canvasFromDoc(doc).nodes) if (node.type === 'file') ids.add(node.file);
  }
  for (const page of Object.values(state.pages)) {
    if (page.cover) ids.add(page.cover);
    for (const id of fileIdsInProperties(page.properties, findDatabaseOf(state, page)?.database)) ids.add(id);
  }
  return ids;
}

export function parseBackup(text: string): Result<ParsedBackup> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return fail(`This file is not valid JSON (${errorMessage(error)}).`);
  }
  if (!isRecord(data) || data.format !== BACKUP_FORMAT) return fail('This file is not a Morrow backup.');
  if (!Array.isArray(data.pages) || !isRecord(data.docs)) return fail('The backup is incomplete.');
  const loaded = readWorkspace(Number(data.schemaVersion), { pages: data.pages, docs: data.docs });
  if (!loaded.ok) return loaded;
  const files: BackupFile[] = [];
  const problems = [...loaded.value.problems];
  for (const raw of Array.isArray(data.files) ? data.files : []) {
    const file = readBackupFile(raw);
    if (file) files.push(file);
    else problems.push('An attachment in the backup could not be read and was skipped.');
  }
  return ok({ pages: loaded.value.pages, docs: loaded.value.docs, files, problems });
}

function readBackupFile(raw: unknown): BackupFile | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.id)) return null;
  if (typeof raw.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw.data)) return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name.slice(0, 255) : 'file',
    type: typeof raw.type === 'string' ? raw.type.slice(0, 120) : 'application/octet-stream',
    size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : 0,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    data: raw.data,
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// restoring only ever adds pages, conflicting ids get fresh ids and identical pages are skipped
export function planRestore(state: WorkspaceState, backup: ParsedBackup, newId: () => PageId): InsertPlan {
  const remap = new Map<PageId, PageId>();
  const skip = new Set<PageId>();
  for (const page of backup.pages) {
    const existing = state.pages[page.id];
    if (!existing) continue;
    if (existing.updatedAt === page.updatedAt && existing.title === page.title) skip.add(page.id);
    else remap.set(page.id, newId());
  }
  const hasJournal = findJournal(state) !== null;
  const mapId = (id: PageId) => remap.get(id) ?? id;
  const incomingIds = new Set(backup.pages.map((page) => page.id));
  const pages: PageMeta[] = [];
  const docs: Record<PageId, DocNode> = {};
  for (const page of backup.pages) {
    if (skip.has(page.id)) continue;
    const id = mapId(page.id);
    const parentKnown =
      page.parentId !== null && (incomingIds.has(page.parentId) || state.pages[page.parentId]);
    pages.push({
      ...page,
      id,
      parentId: parentKnown ? mapId(page.parentId!) : null,
      title: remap.has(page.id) ? `${page.title || 'Untitled'} (restored)` : page.title,
      kind: page.kind === 'journal' && hasJournal ? 'page' : page.kind,
      dailyDate: page.dailyDate && findDailyNote(state, page.dailyDate) ? null : page.dailyDate,
    });
    const doc = backup.docs[page.id];
    if (doc) docs[id] = remapLinks(doc, mapId);
  }
  return { pages, docs, skipped: skip.size, problems: backup.problems };
}

// the pages of a backup with their covers and the files of their files properties where those files were
// saved, a file restored into a vault that had no copy of it is saved under a name of its own
export function withRestoredFiles(
  pages: PageMeta[],
  state: WorkspaceState,
  ids: Map<FileId, FileId>,
): PageMeta[] {
  if (ids.size === 0) return pages;
  const incoming = new Map(pages.map((page) => [page.id, page]));
  const at = (path: string) => ids.get(path) ?? path;
  return pages.map((page) => {
    const parent = page.parentId ? (incoming.get(page.parentId) ?? state.pages[page.parentId]) : undefined;
    const moved = withFilesAt(page, parent?.kind === 'database' ? (parent.database ?? null) : null, at);
    return moved.cover && ids.has(moved.cover) ? { ...moved, cover: at(moved.cover) } : moved;
  });
}

function remapLinks(doc: DocNode, mapId: (id: PageId) => PageId): DocNode {
  const visit = (node: DocNode): DocNode => {
    const next = node.content ? { ...node, content: node.content.map(visit) } : node;
    if (node.type === 'pageLink' && typeof node.attrs?.id === 'string') {
      return { ...next, attrs: { ...node.attrs, id: mapId(node.attrs.id) } };
    }
    const linked = picturePage(node);
    if (linked) return { ...next, attrs: { ...node.attrs, link: pageHref(mapId(linked)) } };
    return next;
  };
  return visit(cloneDoc(doc));
}

export interface MarkdownFile {
  name: string;
  text: string;
}

// each file becomes a page, [[links]] resolve against existing and imported pages
export function planMarkdownImport(
  state: WorkspaceState,
  files: MarkdownFile[],
  parentId: PageId | null,
  newId: () => PageId,
  now: number,
): InsertPlan {
  const base = childrenOf(state.pages, parentId).length;
  const drafts = files.map((file) => {
    const fallback = file.name.replace(/\.(md|markdown|mdown|txt)$/i, '').trim() || 'Untitled';
    const read = readPageText(file.text);
    const body = read.error ? file.text : read.body;
    const firstLine = /^#\s+(.+)$/m.exec(body.split('\n').find((line) => line.trim()) ?? '');
    const title = (read.error ? null : read.title) ?? firstLine?.[1]?.trim() ?? fallback;
    return { id: newId(), file, fallback, title };
  });
  const resolvePage = (title: string): PageId | null => {
    const imported = drafts.find((draft) => draft.title.toLowerCase() === title.toLowerCase());
    return imported?.id ?? pageIdByTitle(state, title);
  };
  const pages: PageMeta[] = [];
  const docs: Record<PageId, DocNode> = {};
  drafts.forEach((draft, index) => {
    const parsed = readImportedFile(draft.file.text, draft.fallback, { resolvePage });
    pages.push(
      newPageMeta({
        id: draft.id,
        parentId,
        title: parsed.title,
        order: base + index,
        createdAt: now,
        ...parsed.fields,
      }),
    );
    docs[draft.id] = parsed.doc;
  });
  return { pages, docs, skipped: 0, problems: [] };
}

export function pageMarkdown(
  state: WorkspaceState,
  id: PageId,
  filePath?: (fileId: FileId) => string | null,
): string {
  const page = state.pages[id];
  const doc = state.docs[id];
  if (!page || !doc) return '';
  const titleOf = (target: PageId) => (state.pages[target] ? displayTitle(state.pages[target]) : null);
  if (canvasMode(doc) === 'mindmap')
    return `# ${displayTitle(page)}\n\n${mindOutline(canvasFromDoc(doc), titleOf)}\n`;
  return pageToMarkdown(displayTitle(page), refreshLinkLabels(doc, titleOf), {
    titleOf,
    ...(filePath ? { filePath } : {}),
  });
}

// attachments share one folder, each file gets a stable unique name
export function attachmentNames(ids: FileId[], files: Record<FileId, FileMeta>): Map<FileId, string> {
  const names = new Map<FileId, string>();
  const used = new Set<string>();
  for (const id of ids) {
    const meta = files[id];
    if (!meta || names.has(id)) continue;
    const dot = meta.name.lastIndexOf('.');
    const extension =
      dot > 0
        ? meta.name
            .slice(dot)
            .replace(/[^.A-Za-z0-9]/g, '')
            .slice(0, 10)
        : '';
    const base = safeFileName(dot > 0 ? meta.name.slice(0, dot) : meta.name);
    names.set(id, uniqueName(`${base}${extension}`, used));
  }
  return names;
}

export interface ExportFile {
  path: string;
  content: string;
}

// a page with subpages exports as title.md next to a folder named after it, files go in attachments
export function workspaceMarkdownFiles(
  state: WorkspaceState,
  fileMetas: Record<FileId, FileMeta> = {},
): { files: ExportFile[]; attachments: Map<FileId, string> } {
  const live = livePages(state.pages).filter((page) => !page.encrypted);
  const referenced = live.flatMap((page) => (state.docs[page.id] ? fileIdsInDoc(state.docs[page.id]!) : []));
  const attachments = new Map(
    [...attachmentNames(referenced, fileMetas)].map(([id, name]) => [id, `attachments/${name}`]),
  );
  const files: ExportFile[] = [];
  const visit = (parentId: PageId | null, folder: string, depth: number) => {
    if (depth > 32) return;
    const used = new Set<string>(['attachments']);
    const up = '../'.repeat(depth);
    for (const page of childrenOf(state.pages, parentId)) {
      if (page.encrypted) continue;
      const name = uniqueName(safeFileName(displayTitle(page)), used);
      const filePath = (id: FileId) => {
        const target = attachments.get(id);
        return target ? `${up}${target}` : null;
      };
      files.push({ path: `${folder}${name}.md`, content: pageMarkdown(state, page.id, filePath) });
      visit(page.id, `${folder}${name}/`, depth + 1);
    }
  };
  visit(null, '', 0);
  return { files, attachments };
}

export function safeFileName(title: string): string {
  const printable = [...title].map((char) => (char.charCodeAt(0) < 32 ? ' ' : char)).join('');
  const cleaned = printable
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim();
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
  return !cleaned || reserved.test(cleaned) ? 'Untitled' : cleaned;
}

function uniqueName(name: string, used: Set<string>): string {
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
  used.add(candidate.toLowerCase());
  return candidate;
}
