// sync between two of your own computers: each side pulls what changed on the other since they last agreed
import { basename, dirname, extension, joinPath, stripExtension } from './vault/paths';

// path to a hash of the file's bytes
export type Manifest = Record<string, string>;

// from is the file's name on the other computer when it is spelled differently there, see planPull
export type SyncAction =
  | { kind: 'download'; path: string; hash: string; from?: string }
  // both sides changed the file and theirs wins the name, ours is first kept beside it as copy
  | { kind: 'conflict'; path: string; hash: string; copy: string; from?: string }
  | { kind: 'delete'; path: string; hash: string };

export interface SyncPlan {
  actions: SyncAction[];
  // what both sides will agree on once the actions are done, saved as the base for next time
  base: Manifest;
}

// morrow's own bookkeeping that is shared, keeping this computer's copy when both changed
const KEEP_LOCAL = new Set(['.morrow/workspace.json', '.morrow/review.json']);

export function isSyncedPath(path: string): boolean {
  if (!path || path.includes('.morrow-tmp-') || path.includes('.morrow-move-')) return false;
  if (KEEP_LOCAL.has(path)) return true;
  // other hidden folders belong to other tools, history and sync state are kept per computer
  return !path.split('/').some((part, index) => part.startsWith('.') && !(index === 0 && part === '.trash'));
}

export function conflictName(path: string, device: string, date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const ext = extension(path);
  const stem = basename(stripExtension(path));
  const safeDevice =
    device
      .replace(/[<>:"/\\|?*#^[\]]/g, ' ')
      .trim()
      .slice(0, 40) || 'another computer';
  return joinPath(dirname(path), `${stem} (conflict from ${safeDevice} ${day})${ext ? `.${ext}` : ''}`);
}

// the folders files were removed from, and the folders those are in, the deepest first. a page renamed or
// deleted on the other computer goes file by file, and the folder of its subpages is left behind empty,
// which would show as a page of its own with nothing in it
export function foldersToTidy(removed: string[]): string[] {
  const folders = new Set<string>();
  for (const path of removed)
    for (let dir = dirname(path); dir && dir !== '.' && !dir.startsWith('.'); dir = dirname(dir))
      folders.add(dir);
  return [...folders].sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b));
}

// local and remote are now, base is what both had after the last sync, device names this computer
export function planPull(
  local: Manifest,
  remote: Manifest,
  base: Manifest,
  device: string,
  now: Date,
  // paths either computer's .morrowignore leaves out. they are never taken as deleted, so ignoring a kind
  // of file on one computer doesn't remove it from the other
  ignored: ReadonlySet<string> = new Set(),
): SyncPlan {
  // a mac can write an accented letter as the letter and its accent, windows as one character. the same
  // name spelled the two ways is the same file, kept under this computer's spelling
  const spelled = new Map(Object.keys(local).map((path) => [path.normalize('NFC'), path]));
  const from = new Map<string, string>();
  const theirs: Manifest = {};
  for (const [path, hash] of Object.entries(remote)) {
    const own = spelled.get(path.normalize('NFC'));
    if (own !== undefined && own !== path && remote[own] === undefined) {
      theirs[own] = hash;
      from.set(own, path);
    } else theirs[path] = hash;
  }
  remote = theirs;
  const actions: SyncAction[] = [];
  const next: Manifest = {};
  const named = (path: string) => (from.has(path) ? { from: from.get(path)! } : {});
  const paths = new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base)]);
  const taken = new Set(Object.keys(local).map((path) => path.toLowerCase()));
  for (const path of [...paths].sort()) {
    if (!isSyncedPath(path)) continue;
    if (ignored.has(path)) {
      if (base[path] !== undefined) next[path] = base[path]!;
      continue;
    }
    const l = local[path];
    const r = remote[path];
    const b = base[path];
    if (l === r) {
      if (l !== undefined) next[path] = l;
      continue;
    }
    const remoteChanged = r !== b;
    const localChanged = l !== b;
    if (remoteChanged && !localChanged) {
      // only the other side changed it, take theirs
      if (r === undefined) actions.push({ kind: 'delete', path, hash: l! });
      else {
        actions.push({ kind: 'download', path, hash: r, ...named(path) });
        next[path] = r;
      }
      continue;
    }
    if (!remoteChanged && localChanged) {
      // only this side changed it, the other side picks it up when it pulls
      if (b !== undefined) next[path] = b;
      continue;
    }
    // both changed it differently
    if (r === undefined) {
      // deleted there, edited here: the edit wins
      continue;
    }
    if (l === undefined) {
      // deleted here, edited there: the edit wins
      actions.push({ kind: 'download', path, hash: r, ...named(path) });
      next[path] = r;
      continue;
    }
    if (KEEP_LOCAL.has(path)) {
      if (b !== undefined) next[path] = b;
      continue;
    }
    // both computers pick the same winner without talking: the larger hash keeps the name,
    // and whichever computer loses saves its own version as a copy named after itself
    if (r > l) {
      let copy = conflictName(path, device, now);
      for (let n = 2; taken.has(copy.toLowerCase()); n++) copy = conflictName(path, `${device} ${n}`, now);
      taken.add(copy.toLowerCase());
      actions.push({ kind: 'conflict', path, hash: r, copy, ...named(path) });
      next[path] = r;
    } else if (b !== undefined) next[path] = b;
  }
  return { actions, base: next };
}
