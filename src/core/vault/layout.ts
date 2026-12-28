// where every page lives on disk: Title.md, with its subpages in a folder named Title next to it. a base has no
// subpages, its file Title.base is its folder too
import { displayTitle } from '../model';
import type { PageId, PageMeta, WorkspaceState } from '../model';
import { compareSiblings, effectiveParent } from '../tree';
import { basename, dirname, extension, isInTrash, joinPath, pathKey, safeFileName, TRASH_DIR } from './paths';

export interface Placement {
  // the page's own file, null for a folder that has no note of its own
  file: string | null;
  // the folder that holds its subpages, which may not exist on disk yet
  folder: string;
  // the name the page's title asked for when it was put there. as long as it asks for the same one the page
  // keeps the name it has, also when that is another one, given to the file by hand or by another app
  wanted?: string;
}

export type Layout = ReadonlyMap<PageId, Placement>;

const MAX_NAME = 120;

export function pageExtension(page: Pick<PageMeta, 'kind'>): string {
  return page.kind === 'canvas' ? '.canvas' : page.kind === 'base' ? '.base' : '.md';
}

// what the name of its folder ends with after the title
const ending = (page: Pick<PageMeta, 'kind'>) => (page.kind === 'base' ? pageExtension(page) : '');

export function desiredName(page: PageMeta): string {
  return (page.dailyDate ?? safeFileName(displayTitle(page), MAX_NAME)) + ending(page);
}

// Books 2, or Books 2.base
function numbered(name: string, n: number, page: PageMeta): string {
  const end = ending(page);
  return `${name.slice(0, name.length - end.length)} ${n}${end}`;
}

// names stay put when they still fit, so renaming one page never renames its siblings
export function placePages(
  state: WorkspaceState,
  previous: Layout,
  folderOnly: ReadonlySet<PageId>,
  // the keys of the paths of folders and files that belong to something other than a page
  reserved: ReadonlySet<string> = new Set(),
): Map<PageId, Placement> {
  const result = new Map<PageId, Placement>();
  const groups = new Map<string, PageMeta[]>();
  const byParent = new Map<PageId | null, PageMeta[]>();
  for (const page of Object.values(state.pages)) {
    const parent = effectiveParent(state.pages, page);
    const list = byParent.get(parent);
    if (list) list.push(page);
    else byParent.set(parent, [page]);
  }

  const visit = (parentId: PageId | null, folder: string, depth: number) => {
    if (depth > 256) return;
    for (const page of (byParent.get(parentId) ?? []).sort(compareSiblings)) {
      // a page trashed on its own goes to the trash folder, its subpages travel inside it
      const dir = page.trashedAt !== null ? TRASH_DIR : folder;
      const list = groups.get(dir);
      if (list) list.push(page);
      else groups.set(dir, [page]);
    }
    const dirs = new Set(
      (byParent.get(parentId) ?? []).map((page) => (page.trashedAt !== null ? TRASH_DIR : folder)),
    );
    for (const dir of dirs) assign(dir);
    for (const page of byParent.get(parentId) ?? []) {
      const placed = result.get(page.id);
      // no page is put in a base, one that came to be in it all the same has its file beside it
      if (placed) visit(page.id, page.kind === 'base' ? dirname(placed.folder) : placed.folder, depth + 1);
    }
  };

  const used = new Map<string, Set<string>>();
  const assign = (dir: string) => {
    const pages = (groups.get(dir) ?? []).filter((page) => !result.has(page.id));
    let taken = used.get(dir);
    if (!taken) {
      taken = new Set();
      used.set(dir, taken);
    }
    const isFree = (name: string) => !taken.has(pathKey(name)) && !reserved.has(pathKey(joinPath(dir, name)));
    const place = (page: PageMeta, name: string, folder = joinPath(dir, name)) => {
      taken.add(pathKey(name));
      const before = previous.get(page.id);
      const same =
        before?.folder === folder &&
        before.file !== null &&
        `.${extension(before.file)}` === pageExtension(page);
      const file = page.kind === 'base' ? folder : `${folder}${pageExtension(page)}`;
      result.set(page.id, {
        file: folderOnly.has(page.id) ? null : same ? before.file : file,
        folder,
        wanted: desiredName(page),
      });
    };
    // where a page that stays with its parent already is, however the parent's folder is spelled there
    const stays = (page: PageMeta, before: Placement) => {
      const here = dirname(before.folder);
      if (here === dir) return true;
      if (pathKey(here) !== pathKey(dir)) return false;
      const parent = effectiveParent(state.pages, page);
      return parent !== null && result.get(parent)?.folder === previous.get(parent)?.folder;
    };
    const later: PageMeta[] = [];
    for (const page of pages) {
      const before = previous.get(page.id);
      const name = before ? basename(before.folder) : null;
      const wanted = desiredName(page);
      if (name !== null && before?.wanted === wanted && stays(page, before)) {
        place(page, name, before.folder);
        continue;
      }
      const fits =
        name !== null &&
        before !== undefined &&
        joinPath(dir, name) === before.folder &&
        isNameOf(name, wanted, page);
      if (fits && isFree(name)) place(page, name);
      else later.push(page);
    }
    for (const page of later) {
      const before = previous.get(page.id);
      const own = before ? basename(before.folder) : '';
      // a name that is not the title's goes along when the page moves
      const wanted =
        before?.wanted === desiredName(page) && !isNameOf(own, before.wanted, page) ? own : desiredName(page);
      let name = wanted;
      for (let n = 2; !isFree(name); n++) name = numbered(wanted, n, page);
      place(page, name);
    }
  };

  visit(null, '', 0);
  return result;
}

// a page's own name, or that with a number after it because another page had it first
function isNameOf(name: string, wanted: string, page: PageMeta): boolean {
  const end = ending(page);
  const start = escapeRegExp(pathKey(wanted.slice(0, wanted.length - end.length)));
  return new RegExp(`^${start}( \\d+)?${escapeRegExp(end)}$`).test(pathKey(name));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// how [[links]] name each page: the file name when it is unique in the vault, otherwise the full path,
// trashed pages keep their plain name so links read the same once they are restored
export function linkTargets(layout: Layout): Map<PageId, string> {
  const counts = new Map<string, number>();
  for (const placement of layout.values()) {
    if (isInTrash(placement.folder)) continue;
    const name = pathKey(basename(placement.folder));
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const targets = new Map<PageId, string>();
  for (const [id, placement] of layout) {
    const name = basename(placement.folder);
    const shared = !isInTrash(placement.folder) && (counts.get(pathKey(name)) ?? 0) > 1;
    // obsidian names canvases with their extension, and bases, whose folder has it already
    const suffix = placement.file?.endsWith('.canvas') ? '.canvas' : '';
    targets.set(id, (shared ? placement.folder : name) + suffix);
  }
  return targets;
}
