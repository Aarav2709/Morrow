// the files kept in a vault: what kind each is, what a page uses, and putting one in the place of another
import type { Command } from './commands';
import { fileIdsInProperties, fileList, fileName, findDatabaseOf } from './database';
import { fileIdsInDoc, isBlankBlock, mapFiles } from './doc';
import type { DocNode, FileId, FileMeta, PageId, PropValue, WorkspaceState } from './model';

export type FileKind = 'pictures' | 'media' | 'documents';

export function fileKind(file: Pick<FileMeta, 'type'>): FileKind {
  if (file.type.startsWith('image/')) return 'pictures';
  return file.type.startsWith('audio/') || file.type.startsWith('video/') ? 'media' : 'documents';
}

// what a file's name ends in, the way it is written in a list: PNG. nothing for a name without one
export function fileExtension(name: string): string {
  return /[^.]\.([a-z0-9]{1,10})$/i.exec(name)?.[1]?.toUpperCase() ?? '';
}

export const withoutExtension = (name: string): string => name.replace(/(.)\.[^.]+$/, '$1');

// what shows files on a page: a picture is itself, any other file an attachment
export function fileBlocks(files: ReadonlyArray<Pick<FileMeta, 'id' | 'name' | 'type' | 'size'>>): DocNode[] {
  return files.map((file) =>
    file.type.startsWith('image/')
      ? { type: 'image', attrs: { fileId: file.id, alt: withoutExtension(file.name) } }
      : { type: 'fileAttachment', attrs: { fileId: file.id, name: file.name, size: file.size || null } },
  );
}

// blocks at the bottom of a page, where they move nothing that is on it. empty lines there make room for them
export function atBottom(doc: DocNode | undefined, blocks: DocNode[]): DocNode {
  const content = doc?.content ?? [];
  let end = content.length;
  while (end > 0 && isBlankBlock(content[end - 1]!)) end--;
  return { ...doc, type: 'doc', content: [...content.slice(0, end), ...blocks] };
}

// a page without files that were just put on it. it may have shown the same ones further up before
export function withoutLast(doc: DocNode | undefined, ids: readonly FileId[]): DocNode {
  const content = [...(doc?.content ?? [])];
  const left = [...ids];
  for (let at = content.length - 1; at >= 0 && left.length > 0; at--) {
    const found = left.indexOf(String(content[at]!.attrs?.fileId ?? ''));
    if (found < 0) continue;
    left.splice(found, 1);
    content.splice(at, 1);
  }
  return { ...doc, type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] };
}

// every file a page uses: in its words and comments, on it when it is a canvas, as its cover, and in the files
// properties it has as a row of a database
export function filesOnPage(state: WorkspaceState, id: PageId): FileId[] {
  const page = state.pages[id];
  const doc = state.docs[id];
  return [
    ...(doc ? fileIdsInDoc(doc) : []),
    ...(page?.cover && !page.cover.startsWith('gradient-') ? [page.cover] : []),
    ...(page ? fileIdsInProperties(page.properties, findDatabaseOf(state, page)?.database) : []),
  ];
}

// a picture gets its file's name for alt text when it is put in, which says nothing about what it shows
export function writtenAlt(alt: unknown, fileId: unknown): string {
  const words = String(alt ?? '').trim();
  const name = fileName(String(fileId ?? ''));
  const stem = withoutExtension(name);
  return [name, stem, stem.replace(/(-cropped)?( \d+)?$/, '')].includes(words) ? '' : words;
}

// what changes when one file takes the place of another everywhere it is used, or on the given pages only.
// `is` says whether a page means the old file, which may have moved since the page was read
export function replaceFile(
  state: WorkspaceState,
  is: (id: FileId) => boolean,
  file: Pick<FileMeta, 'id' | 'name' | 'size'>,
  now: number,
  only?: ReadonlySet<PageId>,
): { pages: PageId[]; commands: Command[] } {
  const at = (id: string) => (is(id) ? file.id : null);
  // words somebody wrote about a picture stay, a name shown for want of them is the new file's
  const also = ({ type, attrs }: DocNode) =>
    type === 'fileAttachment'
      ? { name: file.name, size: file.size }
      : writtenAlt(attrs?.alt, attrs?.fileId) || !attrs?.alt
        ? {}
        : { alt: withoutExtension(file.name) };
  const commands: Command[] = [];
  const pages: PageId[] = [];
  for (const page of Object.values(state.pages)) {
    const { id } = page;
    if (only && !only.has(id)) continue;
    const before = commands.length;
    const doc = state.docs[id];
    if (doc && fileIdsInDoc(doc).some(is))
      commands.push({ type: 'page.setDoc', id, doc: mapFiles(doc, at, also), now });
    if (page.cover && is(page.cover)) commands.push({ type: 'page.setCover', id, cover: file.id, now });
    const values: Record<string, PropValue> = {};
    for (const prop of findDatabaseOf(state, page)?.database?.properties ?? []) {
      const held = prop.type === 'files' ? fileList(page.properties[prop.id]) : [];
      if (held.some(is)) values[prop.id] = [...new Set(held.map((path) => at(path) ?? path))];
    }
    if (Object.keys(values).length > 0) commands.push({ type: 'page.setProperties', id, values, now });
    if (commands.length > before) pages.push(id);
  }
  return { pages, commands };
}
