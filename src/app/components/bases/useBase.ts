// what a base shows, kept up to date as pages and files change
import { useDeferredValue, useMemo, useState, useSyncExternalStore } from 'react';
import { Base } from '../../../core/bases/run';
import { BaseError } from '../../../core/bases/expression';
import { Vault } from '../../../core/bases/vault';
import type { BaseFile } from '../../../core/bases/vault';
import type { PageId, WorkspaceState } from '../../../core/model';
import { resolveLinkTarget } from '../../../core/search';
import { getLocale } from '../../i18n';
import { getSession, useWorkspace } from '../../workspace';

// the files of the vault that are not pages. a base shows those too, unless its filters leave them out. listed
// once for all the bases in view, and again when one arrives or goes
let files: readonly BaseFile[] = [];
let stop: (() => void) | null = null;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version += 1;
  listeners.forEach((listener) => listener());
};

function listFiles(): void {
  const session = getSession();
  void session
    .allFiles()
    .catch(() => [])
    .then((found) => {
      if (session !== getSession()) return;
      files = found;
      changed();
    });
}

// a page that was renamed or moved is somewhere else in the vault once that is saved
function followPages(): void {
  const session = getSession();
  if (!latest || session.saveStatus.state !== 'saved') return;
  const { entries } = latest.vault;
  if (entries.every(({ page, path }) => !page || (session.pathOf(page.id) ?? path) === path)) return;
  latest = null;
  changed();
}

function watchVault(listener: () => void): () => void {
  listeners.add(listener);
  if (!stop) {
    const session = getSession();
    const stops = [session.onFilesChange(listFiles), session.queue.subscribe(followPages)];
    stop = () => stops.forEach((end) => end());
    listFiles();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = null;
  };
}

// one vault serves every base in view, as going through all pages is most of the work
let latest: { state: WorkspaceState; files: readonly BaseFile[]; vault: Vault } | null = null;

export function vaultOf(state: WorkspaceState): Vault {
  if (
    latest &&
    latest.state.pages === state.pages &&
    latest.state.docs === state.docs &&
    latest.files === files
  )
    return latest.vault;
  const session = getSession();
  const vault = new Vault(state, {
    pathOf: (id) => session.pathOf(id),
    sizeOf: (id) => session.sizeOf(id),
    frontmatterOf: (id) => session.frontmatterOf(id),
    findPage: (target) => resolveLinkTarget(state, target),
    fileAt: (id) => session.currentFileId(id),
    files,
  });
  latest = { state, files, vault };
  return vault;
}

// for what is written once rather than kept up to date, when no base in view has listed the files yet
export async function listedVault(state: WorkspaceState): Promise<Vault> {
  if (!listeners.size)
    files = await getSession()
      .allFiles()
      .catch(() => []);
  return vaultOf(state);
}

export interface OpenBase {
  base: Base | null;
  vault: Vault;
  // the yaml can not be read at all
  error: BaseError | null;
}

// self is the page a formula calls this: the base's own, or the one it is shown in
export function useBase(source: string, self: PageId | null): OpenBase {
  // words typed on a page come first, the bases that may show them follow
  const state = useDeferredValue(useWorkspace());
  const seen = useSyncExternalStore(watchVault, () => version);
  // random() gives the same numbers for as long as the base is open
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31));
  const locale = getLocale();
  return useMemo(() => {
    void seen;
    const vault = vaultOf(state);
    try {
      return { base: new Base(source, vault, { self, locale, seed }), vault, error: null };
    } catch (error) {
      if (!(error instanceof BaseError)) throw error;
      return { base: null, vault, error };
    }
  }, [source, state, seen, self, locale, seed]);
}
