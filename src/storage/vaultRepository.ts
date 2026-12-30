// stores the workspace as a folder of markdown files, one file per page with metadata in frontmatter
import { baseDoc, baseFile } from '../core/bases/page';
import { canvasDoc, canvasFromDoc, readCanvas, writeCanvas } from '../core/canvas';
import { canBeFolder } from '../core/commands';
import { decryptPage, encryptPage, isEncryptedText, newPageKey } from '../core/crypto';
import { fileIdsInProperties, withFilesAt } from '../core/database';
import type { PageKey } from '../core/crypto';
import { fileIdsInDoc, isDocEmpty, isRecord, validateDoc, walk, walkWithComments } from '../core/doc';
import { commentOf } from '../core/comments';
import { snapshotsToPrune } from '../core/history';
import { picturePage } from '../core/links';
import { parseWikiLink } from '../core/markdown/parse';
import { docToMarkdown } from '../core/markdown/serialize';
import { markdownToDoc } from '../core/markdown/parse';
import { displayTitle, emptyDoc, newPageMeta } from '../core/model';
import type {
  DocNode,
  FileId,
  FileMeta,
  PageId,
  PageMeta,
  PropValue,
  Snapshot,
  WorkspaceState,
} from '../core/model';
import { errorMessage, fail, ok } from '../core/result';
import type { Result } from '../core/result';
import { childrenOf } from '../core/tree';
import { desiredName, linkTargets, placePages } from '../core/vault/layout';
import type { Placement } from '../core/vault/layout';
import {
  loadVault,
  makeResolver,
  MAX_PAGE_BYTES,
  parseOptions,
  readRegistry,
  resolveFile,
} from '../core/vault/load';
import type { LoadedVault, RegistryEntry, Resolver } from '../core/vault/load';
import {
  composeFrontmatter,
  impliedTitle,
  managedFrontmatter,
  readPageText,
  takeProperties,
  renderPageText,
} from '../core/vault/pageFile';
import type { PageSource } from '../core/vault/pageFile';
import { splitFrontmatter } from '../core/vault/frontmatter';
import {
  ATTACHMENTS_DIR,
  basename,
  dirname,
  extension,
  isAttachmentFolder,
  isBaseFile,
  isHiddenPath,
  isImagePath,
  isInTrash,
  isPageFile,
  joinPath,
  MORROW_DIR,
  pageFolder,
  pathKey,
  relativePath,
  safeFileName,
  stripExtension,
  TRASH_DIR,
} from '../core/vault/paths';
import { movedPath, planMoves, replayRename, withFolderMove } from '../core/vault/plan';
import type { FolderMoves, VaultOp, VaultOpResult } from '../core/vault/plan';
import type { LoadedWorkspace } from '../core/migrations';
import type {
  ExternalPatch,
  FilePlace,
  NewFile,
  StoredFile,
  WorkspaceRepository,
  WriteBatch,
} from './repository';
import type { VaultBridge, VaultChange, VaultFileInfo } from './vaultBridge';

export const REGISTRY_PATH = `${MORROW_DIR}/workspace.json`;
export const RECENT_PATH = `${MORROW_DIR}/recent.json`;
const HISTORY_DIR = `${MORROW_DIR}/history`;
const MAX_RECENT = 300;
const MAX_ACTIVITY_DAYS = 400;

function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const DATE_NAME = /^\d{4}-\d{2}-\d{2}$/;
const WIKI_LINK = /(!?)\[\[([^[\]\n]{0,400}?)\]\]/g;

export class VaultRepository implements WorkspaceRepository {
  private layout = new Map<PageId, Placement>();
  private folderOnly = new Set<PageId>();
  // the ones among them that are folders and nothing else, rather than a page not written yet
  private folders = new Set<PageId>();
  private sources = new Map<PageId, PageSource>();
  // what each page file holds on disk, as far as morrow knows
  private texts = new Map<PageId, string>();
  private reserved = new Set<string>();
  // pages that could not be read, their files are never rewritten
  private locked = new Set<PageId>();
  private others = new Set<string>();
  // folders renamed with their pages since the vault was read. pages still name the files inside by where
  // they were, so each is looked up through these until the vault is read again
  private fileMoves: FolderMoves = [];
  private registryText: string | null = null;
  private recentText: string | null = null;
  // keys of unlocked encrypted pages, kept in memory only
  private readonly keys = new Map<PageId, PageKey>();
  // the plain text last encrypted for each page, to tell whether anything changed
  private readonly plainTexts = new Map<PageId, string>();
  private readonly pendingPlain = new Map<PageId, string>();
  // when morrow last wrote each path, lower case. a page moved and rewritten is renamed first and written
  // after, and the file watcher can catch it in between, still holding the text from before the move. such
  // a file is older than morrow's write, so it is not taken for an edit made elsewhere
  private readonly wroteAt = new Map<string, number>();
  // changes the watcher reports while a save is still writing files wait for it to finish. until then the
  // files written so far are not known as morrow's own, and would come back in as new pages
  private saving = 0;
  private held: VaultChange[] = [];
  private readonly historyCleared = new Set<PageId>();
  // saves per day, for the activity chart on the home page
  private readonly days = new Map<string, number>();
  private registryDirty = false;
  private readonly history = new Map<PageId, Snapshot[]>();
  private readonly listeners = new Set<(patch: ExternalPatch) => PageId[]>();
  private readonly fileListeners = new Set<() => void>();
  private stopWatching: (() => void) | null = null;
  private currentState: () => WorkspaceState | null = () => null;
  private lastState: WorkspaceState | null = null;
  // the properties each database's rows were last written with, see rowsShape
  private rowShapes = new Map<PageId, string>();

  constructor(
    private readonly bridge: VaultBridge,
    private readonly newId: () => string,
  ) {}

  get location(): string {
    return this.bridge.root;
  }

  pathOf(id: PageId): string | null {
    const placement = this.layout.get(id);
    return placement ? (placement.file ?? placement.folder) : null;
  }

  frontmatterOf(id: PageId): Record<string, unknown> | null {
    return this.sources.get(id)?.rawData ?? null;
  }

  sizeOf(id: PageId): number {
    return new Blob([this.texts.get(id) ?? '']).size;
  }

  // lets edits made elsewhere be read against the live workspace, not the last saved one
  attachState(getState: () => WorkspaceState): void {
    this.currentState = getState;
  }

  async load(): Promise<Result<LoadedWorkspace & { firstRun: boolean }>> {
    try {
      const scan = await this.bridge.scan();
      const loaded = loadVault(scan, this.newId);
      this.adopt(loaded);
      this.others = new Set(scan.others);
      this.registryText = scan.registry === null ? null : JSON.stringify(scan.registry);
      this.recentText = scan.recent === null ? null : JSON.stringify(scan.recent);
      const activity = (scan.recent as { activity?: unknown } | null)?.activity;
      if (activity && typeof activity === 'object') {
        for (const [day, count] of Object.entries(activity as Record<string, unknown>)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(day) && typeof count === 'number' && count > 0)
            this.days.set(day, count);
        }
      }
      this.registryDirty = loaded.registryChanged;
      this.lastState = {
        pages: Object.fromEntries(loaded.pages.map((page) => [page.id, page])),
        docs: loaded.docs,
      };
      this.stopWatching = this.bridge.onChange((changes) => this.onChanges(changes));
      const firstRun =
        scan.files.length === 0 &&
        scan.registry === null &&
        scan.folders.every((folder) => isHiddenPath(folder.path) || folder.path === TRASH_DIR);
      return ok({
        pages: loaded.pages,
        docs: loaded.docs,
        problems: loaded.problems,
        unreadable: loaded.unreadable,
        firstRun,
      });
    } catch (error) {
      return fail(`Could not open the folder ${this.bridge.root}: ${errorMessage(error)}`);
    }
  }

  private adopt(loaded: LoadedVault): void {
    this.layout = loaded.layout;
    this.folderOnly = loaded.folderOnly;
    this.folders = new Set(loaded.pages.filter((page) => page.kind === 'folder').map((page) => page.id));
    this.sources = loaded.sources;
    this.texts = loaded.texts;
    this.reserved = loaded.reserved;
    this.locked = new Set(loaded.unreadable);
  }

  async markInitialized(): Promise<void> {
    if (!this.registryDirty || !this.lastState) return;
    await this.write({ pages: [], docs: [], removed: [], state: this.lastState });
  }

  async write(batch: WriteBatch): Promise<void> {
    const state = batch.state ?? this.lastState;
    if (!state) throw new Error('Nothing to write yet.');
    this.lastState = state;
    const docChanged = new Set(batch.docs.map((record) => record.id));
    const metaChanged = new Set(batch.pages.map((page) => page.id));
    const removed = new Set(batch.removed.filter((id) => !state.pages[id]));

    // a folder that gains content or properties, or is made a page, gets a note of its own
    const wasFolder = new Set(this.folders);
    for (const id of new Set([...docChanged, ...metaChanged])) {
      if (state.pages[id]?.kind === 'folder') {
        this.folderOnly.add(id);
        this.folders.add(id);
      } else {
        if (this.folderOnly.has(id) && (wasFolder.has(id) || this.wantsFile(state, id)))
          this.folderOnly.delete(id);
        this.folders.delete(id);
      }
    }

    const previous = new Map([...this.layout].filter(([id]) => !removed.has(id)));
    const next = placePages(state, previous, this.folderOnly, this.reserved);
    const ops: VaultOp[] = [];

    // an empty page made a folder leaves its note behind
    for (const [id, placement] of next) {
      const before = previous.get(id);
      if (placement.file !== null || !before?.file) continue;
      const page = state.pages[id];
      const expect = this.texts.get(id);
      if (page?.kind !== 'folder' || !canBeFolder(state, page) || this.locked.has(id) || expect === undefined)
        throw new Error(`Cannot safely turn ${before.file} into a folder.`);
      ops.push({ op: 'remove', path: before.file, expect });
      previous.set(id, { ...before, file: null });
    }

    for (const id of removed) {
      const before = this.layout.get(id);
      if (before?.file) ops.push({ op: 'remove', path: before.file });
      // a page deleted for good takes its history with it, which would otherwise keep its pictures and
      // files in the attachments folder for ever
      if (before) {
        ops.push({ op: 'delete', path: this.historyPath(id) });
        this.history.delete(id);
      }
    }
    ops.push(...planMoves(previous, next));
    for (const [id, placement] of next)
      if (placement.file === null && this.layout.get(id)?.file !== null)
        ops.push({ op: 'mkdir', path: placement.folder });
    // a folder renamed with its page takes the pictures and files inside with it, such as a folder of
    // attachments beside its notes. links to them are written to where they will be after this save
    let planned = this.fileMoves;
    for (const op of ops)
      if (op.op === 'rename' && !isPageFile(op.from)) planned = withFolderMove(planned, op.from, op.to);
    const fileWas = (fileId: string) => movedPath(this.fileMoves, fileId);
    const fileAt = (fileId: string) => movedPath(planned, fileId);

    const oldTargets = linkTargets(previous);
    const newTargets = linkTargets(next);
    const retargeted = new Set<PageId>();
    for (const [id, target] of newTargets)
      if (oldTargets.has(id) && oldTargets.get(id) !== target) retargeted.add(id);
    const movedPages = new Set<PageId>();
    for (const [id, placement] of next) {
      const before = previous.get(id);
      if (before && (before.file !== placement.file || before.folder !== placement.folder))
        movedPages.add(id);
    }

    const candidates = new Set<PageId>([...docChanged, ...metaChanged]);
    for (const [id, placement] of next)
      if (!previous.has(id) || movedPages.has(id) || (placement.file && !this.texts.has(id)))
        candidates.add(id);
    if (retargeted.size > 0 || movedPages.size > 0) {
      for (const [id, doc] of Object.entries(state.docs)) {
        if (linksTo(doc, retargeted) || (state.pages[id]?.kind === 'canvas' && linksTo(doc, movedPages)))
          candidates.add(id);
      }
    }
    for (const id of metaChanged) {
      if (state.pages[id]?.kind === 'database' && this.rowShapes.get(id) !== rowsShape(state.pages[id]))
        for (const child of childrenOf(state.pages, id, true)) candidates.add(child.id);
    }
    // pages anywhere that show a file which moves in this save are written again with its new place
    if (planned !== this.fileMoves)
      for (const [id, page] of Object.entries(state.pages)) {
        const parent = page.parentId ? state.pages[page.parentId] : undefined;
        const refs = [
          ...fileRefsOf(state.docs[id], page.cover, page.kind === 'canvas'),
          ...fileIdsInProperties(page.properties, parent?.kind === 'database' ? parent.database : null),
        ];
        if (refs.some((fileId) => fileAt(fileId) !== fileWas(fileId))) candidates.add(id);
      }

    const resolveOld = retargeted.size > 0 ? makeResolver(state, previous, this.sources) : null;
    for (const id of candidates) {
      const placement = next.get(id);
      if (!state.pages[id] || !placement?.file || this.locked.has(id)) continue;
      const text = this.render(
        state,
        next,
        newTargets,
        id,
        docChanged.has(id),
        previous.get(id),
        resolveOld,
        retargeted,
        fileWas,
        fileAt,
      );
      if (text === null) continue;
      let written = text;
      if (state.pages[id]!.encrypted) {
        // encrypted pages are compared before encryption, a fresh nonce makes every encrypted copy differ
        const pageKey = this.keys.get(id);
        if (!pageKey) continue;
        if (text === this.plainTexts.get(id) && this.texts.has(id) && isEncryptedText(this.texts.get(id)!))
          continue;
        written = await encryptPage(text, pageKey);
        this.pendingPlain.set(id, text);
      } else if (text === this.texts.get(id)) continue;
      ops.push({
        op: 'write',
        path: placement.file,
        text: written,
        expect: this.texts.has(id) ? this.texts.get(id)! : null,
        id,
      });
    }
    // turning encryption on removes the plain versions kept in page history
    for (const id of metaChanged) {
      if (
        state.pages[id]?.encrypted &&
        this.layout.has(id) &&
        !this.history.get(id)?.length &&
        !this.historyCleared.has(id)
      ) {
        ops.push({ op: 'delete', path: this.historyPath(id) });
        this.historyCleared.add(id);
      }
    }

    // folders emptied by removals and moves are tidied away, folders with other files stay
    const emptied = new Set<string>();
    for (const id of removed) {
      const before = this.layout.get(id);
      if (before && before.folder !== before.file) emptied.add(before.folder);
    }
    for (const id of movedPages) {
      const before = previous.get(id)!;
      const parentFolder = dirname(before.folder);
      if (parentFolder && parentFolder !== TRASH_DIR) emptied.add(parentFolder);
    }

    for (const snapshot of batch.snapshots ?? []) {
      const op = await this.historyOp(snapshot);
      if (op) ops.push(op);
    }

    const edited = batch.docs.length;
    if (edited > 0) {
      const day = localDay(new Date());
      this.days.set(day, (this.days.get(day) ?? 0) + edited);
    }
    const registry = this.registryFor(state, next);
    if (registry.workspace !== this.registryText)
      ops.push({ op: 'write', path: REGISTRY_PATH, text: registry.workspace });
    if (registry.recent !== this.recentText)
      ops.push({ op: 'write', path: RECENT_PATH, text: registry.recent });
    // the shell only removes empty folders, a folder page keeps its folder because the folder is the page
    const folderPages = new Set(
      [...next.values()].filter((p) => p.file === null).map((p) => pathKey(p.folder)),
    );
    for (const folder of [...emptied].sort((a, b) => b.length - a.length)) {
      if (!folderPages.has(pathKey(folder))) ops.push({ op: 'rmdir', path: folder });
    }

    await this.run(ops, next);
    for (const id of this.folders) {
      if (state.pages[id]) this.folderOnly.add(id);
      else this.folders.delete(id);
    }
    for (const id of metaChanged)
      if (state.pages[id]?.kind === 'database') this.rowShapes.set(id, rowsShape(state.pages[id]));
    this.registryText = registry.workspace;
    this.recentText = registry.recent;
    this.registryDirty = false;
  }

  private wantsFile(state: WorkspaceState, id: PageId): boolean {
    const page = state.pages[id];
    const doc = state.docs[id];
    if (!page) return false;
    if (doc && !isDocEmpty(doc)) return true;
    const parent = page.parentId ? state.pages[page.parentId] : undefined;
    const placement = this.layout.get(id);
    const managed = managedFrontmatter(
      page,
      placement ? basename(placement.folder) : '',
      parent?.kind === 'database' ? parent.database : null,
    );
    return managed.size > 0 || Object.keys(page.extra).length > 0;
  }

  private render(
    state: WorkspaceState,
    layout: Map<PageId, Placement>,
    targets: Map<PageId, string>,
    id: PageId,
    edited: boolean,
    before: Placement | undefined,
    resolveOld: Resolver | null,
    retargeted: Set<PageId>,
    fileWas: (fileId: string) => string = (fileId) => fileId,
    fileAt: (fileId: string) => string = (fileId) => fileId,
  ): string | null {
    const page = state.pages[id]!;
    const placement = layout.get(id)!;
    if (page.kind === 'base') return baseFile(state.docs[id], this.texts.get(id));
    if (page.kind === 'canvas') {
      const canvas = canvasFromDoc(state.docs[id]);
      const nodes = canvas.nodes.map((node) =>
        node.type === 'file' ? { ...node, file: fileAt(node.file) } : node,
      );
      return writeCanvas({ ...canvas, nodes }, (pageId) => layout.get(pageId)?.file ?? null);
    }
    // a folder that just got a note of its own, for its tags, properties or kind, has no text yet
    const doc = state.docs[id] ?? emptyDoc();
    const dir = dirname(placement.file!);
    let source = this.sources.get(id) ?? null;
    // the note's own words are kept as they are unless a link to a picture or file in them would now lead
    // somewhere else, because the note moved away from it or it moved away from the note. a note moved
    // along with the folder of pictures beside it keeps every link as it was
    const dirBefore = before?.file ? dirname(before.file) : dir;
    const linksChange = fileRefsOf(doc, null, false).some(
      (fileId) => relativePath(dirBefore, fileWas(fileId)) !== relativePath(dir, fileAt(fileId)),
    );
    // the link of a picture and one inside a comment are not the [[links]] that are changed in the text below
    let hiddenLinkMoves = false;
    if (retargeted.size > 0)
      walk(doc, (node) => {
        const linked = picturePage(node);
        if (linked && retargeted.has(linked)) hiddenLinkMoves = true;
        for (const mark of node.marks ?? []) {
          const comment = commentOf(mark);
          if (comment && linksTo({ type: 'doc', content: comment.body }, retargeted)) hiddenLinkMoves = true;
        }
        return !hiddenLinkMoves;
      });
    if (source && source.body !== null && (edited || linksChange || hiddenLinkMoves)) {
      source = { ...source, body: null };
      this.sources.set(id, source);
    }
    let body: string;
    if (source && source.body !== null) {
      body = resolveOld
        ? retargetLinks(source.body, (target) => {
            const found = resolveOld.resolve(target, before ? dirname(before.folder) : dir);
            return found && retargeted.has(found) ? (targets.get(found) ?? null) : null;
          })
        : source.body;
      if (body !== source.body) {
        source = { ...source, body };
        this.sources.set(id, source);
      }
    } else {
      body = docToMarkdown(doc, {
        linkTarget: (pageId) => targets.get(pageId) ?? null,
        titleOf: (pageId) => (state.pages[pageId] ? displayTitle(state.pages[pageId]) : null),
        filePath: (fileId) =>
          fileId.includes('/') || fileId.includes('.') ? relativePath(dir, fileAt(fileId)) : null,
      });
    }
    const parent = page.parentId ? state.pages[page.parentId] : undefined;
    const database = parent?.kind === 'database' ? parent.database : null;
    const cover = page.cover && !page.cover.startsWith('gradient-') ? fileAt(page.cover) : page.cover;
    // the files of a row's files properties are written where they are now, like its cover
    const managed = managedFrontmatter(
      withFilesAt(cover === page.cover ? page : { ...page, cover }, database, fileAt),
      basename(placement.folder),
      database,
    );
    const text = renderPageText(composeFrontmatter(managed, page.extra, source), source, body);
    // the next save starts from what this one wrote, so keys added in morrow keep their spelling and order
    if (source) {
      const written = splitFrontmatter(text);
      this.sources.set(id, {
        ...source,
        keyOrder: Object.keys(written.data ?? {}),
        rawData: written.data,
        rawHead: written.head,
        rawYaml: written.yaml,
        // what morrow has written over does not come back when its own value goes again
        unread: Object.fromEntries(Object.entries(source.unread).filter(([key]) => !managed.has(key))),
      });
    }
    return text;
  }

  // carries out the operations and keeps track of what reached the disk, even when something fails halfway
  private async run(ops: VaultOp[], next: Map<PageId, Placement>): Promise<void> {
    const started = Date.now();
    for (const op of ops) if (op.op === 'write') this.wroteAt.set(pathKey(op.path), started);
    this.saving++;
    try {
      await this.runOps(ops, next);
    } finally {
      this.saving--;
      if (this.saving === 0 && this.held.length > 0) {
        const held = this.held;
        this.held = [];
        this.onChanges(held);
      }
    }
  }

  private async runOps(ops: VaultOp[], next: Map<PageId, Placement>): Promise<void> {
    let pending = ops;
    const layout = new Map(this.layout);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (pending.length === 0) break;
      const results: VaultOpResult[] = await this.bridge.apply(pending);
      let failedAt = -1;
      for (let i = 0; i < results.length; i++) {
        if (results[i]!.ok) this.applied(pending[i]!, layout, next);
        else {
          failedAt = i;
          break;
        }
      }
      if (failedAt === -1 && results.length === pending.length) {
        pending = [];
        break;
      }
      if (failedAt === -1) throw new Error('The desktop shell stopped before finishing the save.');
      const failed = results[failedAt]!;
      const op = pending[failedAt]!;
      if (!failed.ok && failed.code === 'conflict' && op.op === 'write' && op.id) {
        // the file changed on disk in the meantime, that version is kept in page history before it is replaced
        if (failed.current !== null) await this.keepDiskVersion(op.id, failed.current);
        pending = [{ ...op, expect: failed.current }, ...pending.slice(failedAt + 1)];
        continue;
      }
      this.layout = layout;
      throw new Error(failed.ok ? 'Unknown error' : failed.message);
    }
    if (pending.length > 0) {
      this.layout = layout;
      throw new Error('The file kept changing on disk while Morrow tried to save it.');
    }
    this.layout = new Map(next);
  }

  private applied(op: VaultOp, layout: Map<PageId, Placement>, next: Map<PageId, Placement>): void {
    switch (op.op) {
      case 'write':
        if (op.id) {
          this.texts.set(op.id, op.text);
          const plain = this.pendingPlain.get(op.id);
          if (plain !== undefined) {
            this.plainTexts.set(op.id, plain);
            this.pendingPlain.delete(op.id);
          }
          const target = next.get(op.id);
          if (target) layout.set(op.id, { ...target });
        }
        break;
      case 'rename':
        replayRename(layout, op.from, op.to);
        // the pictures and files inside a renamed folder went with it
        if (!isPageFile(op.from)) {
          const moved: FolderMoves = [[op.from, op.to]];
          this.fileMoves = withFolderMove(this.fileMoves, op.from, op.to);
          this.others = new Set([...this.others].map((path) => movedPath(moved, path)));
        }
        break;
      case 'remove':
        for (const [id, placement] of layout) {
          if (placement.file !== op.path) continue;
          layout.delete(id);
          this.texts.delete(id);
          this.sources.delete(id);
          this.folderOnly.delete(id);
          this.locked.delete(id);
        }
        break;
      default:
        break;
    }
  }

  private registryFor(
    state: WorkspaceState,
    layout: Map<PageId, Placement>,
  ): { workspace: string; recent: string } {
    const pages: Record<string, RegistryEntry> = {};
    const opened: Array<[PageId, number]> = [];
    for (const [id, placement] of [...layout].sort(([, a], [, b]) =>
      (a.file ?? a.folder).localeCompare(b.file ?? b.folder),
    )) {
      const page = state.pages[id];
      if (!page) continue;
      const entry: RegistryEntry = { id, created: page.createdAt, order: page.order };
      if (page.favorite) entry.favorite = true;
      if (page.archivedAt !== null) entry.archived = page.archivedAt;
      if (page.hideTasks) entry.hideTasks = true;
      if (page.trashedAt !== null && isInTrash(placement.folder) && dirname(placement.folder) === TRASH_DIR) {
        entry.trashed = page.trashedAt;
        if (page.parentId) entry.parent = page.parentId;
      }
      const bare = page.kind === 'canvas' || page.kind === 'base' || placement.file === null;
      if (page.icon && bare) entry.icon = page.icon;
      pages[placement.file ?? placement.folder] = entry;
      if (page.lastOpenedAt !== null) opened.push([id, page.lastOpenedAt]);
    }
    opened.sort((a, b) => b[1] - a[1]);
    const activity = Object.fromEntries(
      [...this.days].sort(([a], [b]) => b.localeCompare(a)).slice(0, MAX_ACTIVITY_DAYS),
    );
    return {
      workspace: `${JSON.stringify({ version: 1, pages }, null, 1)}\n`,
      recent: `${JSON.stringify({ version: 1, opened: Object.fromEntries(opened.slice(0, MAX_RECENT)), activity })}\n`,
    };
  }

  async readMeta(name: string): Promise<string | null> {
    if (!/^[\w-]+\.(json|css)$/.test(name)) return null;
    return this.bridge.readText(`${MORROW_DIR}/${name}`);
  }

  async writeMeta(name: string, text: string): Promise<void> {
    if (!/^[\w-]+\.(json|css)$/.test(name)) return;
    const [result] = await this.bridge.apply([{ op: 'write', path: `${MORROW_DIR}/${name}`, text }]);
    if (result && !result.ok) throw new Error(result.message);
  }

  activity(): Record<string, number> {
    return Object.fromEntries(this.days);
  }

  // ---- page history, one json file per page in .morrow/history

  private historyPath(pageId: PageId): string {
    return `${HISTORY_DIR}/${pageId}.json`;
  }

  private async historyOf(pageId: PageId): Promise<Snapshot[]> {
    const cached = this.history.get(pageId);
    if (cached) return cached;
    let list: Snapshot[];
    try {
      const text = await this.bridge.readText(this.historyPath(pageId));
      const raw: unknown = text ? JSON.parse(text) : null;
      const items =
        raw && typeof raw === 'object' && Array.isArray((raw as { snapshots?: unknown }).snapshots)
          ? (raw as { snapshots: unknown[] }).snapshots
          : [];
      list = items.flatMap((item) => {
        if (!item || typeof item !== 'object') return [];
        const snapshot = item as Partial<Snapshot>;
        const doc = validateDoc(snapshot.doc);
        if (typeof snapshot.id !== 'string' || typeof snapshot.createdAt !== 'number' || !doc.ok) return [];
        return [
          {
            id: snapshot.id,
            pageId,
            title: String(snapshot.title ?? ''),
            doc: doc.value,
            createdAt: snapshot.createdAt,
            ...(typeof snapshot.name === 'string' && snapshot.name
              ? { name: snapshot.name.slice(0, 200) }
              : {}),
            ...(isRecord(snapshot.properties)
              ? { properties: snapshot.properties as Record<string, PropValue> }
              : {}),
            ...(isRecord(snapshot.extra) ? { extra: snapshot.extra } : {}),
          },
        ];
      });
    } catch {
      list = [];
    }
    this.history.set(pageId, list);
    return list;
  }

  // the page is locked again, its key and plain text leave memory
  lockPage(id: PageId): void {
    this.keys.delete(id);
    this.plainTexts.delete(id);
    this.locked.add(id);
  }

  // a new password for a page, its next save is encrypted
  async protectPage(id: PageId, password: string): Promise<void> {
    this.keys.set(id, await newPageKey(password));
    this.history.set(id, []);
    this.historyCleared.delete(id);
  }

  unprotectPage(id: PageId): void {
    this.keys.delete(id);
    this.plainTexts.delete(id);
  }

  // decrypts a locked page and reads it as if it had just been loaded
  async unlockPage(
    id: PageId,
    password: string,
    state: WorkspaceState,
  ): Promise<Result<{ page: PageMeta; doc: DocNode }>> {
    const text = this.texts.get(id);
    const placement = this.layout.get(id);
    const base = state.pages[id];
    if (!text || !placement?.file || !base) return fail('This page is not on disk.');
    const opened = await decryptPage(text, password);
    if (!opened) return fail('That password is not right.');
    const read = this.readFile(placement.file, opened.plain, base, state, this.layout);
    if (!read.ok) return fail('The page was decrypted but could not be read.');
    this.keys.set(id, opened.pageKey);
    this.plainTexts.set(id, opened.plain);
    if (read.source) this.sources.set(id, read.source);
    this.locked.delete(id);
    return ok({ page: { ...read.page, encrypted: true }, doc: read.doc });
  }

  // null when the page's newest version already holds exactly this
  private async historyOp(snapshot: Snapshot): Promise<VaultOp | null> {
    const existing = await this.historyOf(snapshot.pageId);
    const content = (item: Snapshot) =>
      JSON.stringify([item.title, item.doc, item.properties ?? {}, item.extra ?? {}]);
    const newest = existing.reduce<Snapshot | null>(
      (latest, item) => (!latest || item.createdAt > latest.createdAt ? item : latest),
      null,
    );
    if (newest && content(newest) === content(snapshot)) return null;
    const list = [...existing, snapshot];
    const prune = new Set(snapshotsToPrune(list));
    const kept = list.filter((item) => !prune.has(item.id)).sort((a, b) => a.createdAt - b.createdAt);
    return this.writeHistory(snapshot.pageId, kept);
  }

  private writeHistory(pageId: PageId, kept: Snapshot[]): VaultOp {
    this.history.set(pageId, kept);
    const text = JSON.stringify({ version: 1, snapshots: kept.map(({ pageId: _pageId, ...rest }) => rest) });
    return { op: 'write', path: this.historyPath(pageId), text };
  }

  async changeSnapshot(pageId: PageId, id: string, change: { name: string } | null): Promise<void> {
    const existing = await this.historyOf(pageId);
    if (!existing.some((item) => item.id === id)) return;
    const kept = existing.flatMap((item) => {
      if (item.id !== id) return [item];
      if (!change) return [];
      const { name: _old, ...rest } = item;
      return [change.name.trim() ? { ...rest, name: change.name.trim().slice(0, 200) } : rest];
    });
    const [result] = await this.bridge.apply([this.writeHistory(pageId, kept)]);
    if (result && !result.ok) throw new Error(result.message);
  }

  private async keepDiskVersion(pageId: PageId, text: string): Promise<void> {
    // a version of an encrypted page is never kept as plain text
    if (isEncryptedText(text) || this.lastState?.pages[pageId]?.encrypted) return;
    const page = this.lastState?.pages[pageId];
    const doc =
      page?.kind === 'canvas'
        ? safeCanvas(text)
        : page?.kind === 'base'
          ? baseDoc(text)
          : markdownToDoc(readPageText(text).body);
    if (!doc) return;
    const snapshot: Snapshot = {
      id: this.newId(),
      pageId,
      title: page?.title ?? '',
      doc,
      createdAt: Date.now(),
    };
    const op = await this.historyOp(snapshot);
    if (op) await this.bridge.apply([op]);
  }

  async listSnapshots(pageId: PageId): Promise<Snapshot[]> {
    return [...(await this.historyOf(pageId))].sort((a, b) => b.createdAt - a.createdAt);
  }

  async allSnapshots(): Promise<Snapshot[]> {
    const files = await this.bridge.listFiles(HISTORY_DIR).catch(() => []);
    const all: Snapshot[] = [];
    for (const file of files) {
      const id = basename(stripExtension(file.path));
      all.push(...(await this.historyOf(id)));
    }
    return all;
  }

  // ---- images and files, stored in the attachments folder and referenced by their path

  // the folder new files go in, for the page they were added to
  private attachmentFolder(place?: FilePlace): string {
    const placement = place?.pageId ? this.layout.get(place.pageId) : undefined;
    // a page not saved yet has no folder, its files go where the vault keeps them
    if (!place || place.layout === 'vault' || !placement) return ATTACHMENTS_DIR;
    const file = placement.file ?? `${placement.folder}.md`;
    if (isInTrash(file)) return ATTACHMENTS_DIR;
    if (place.layout === 'beside') return joinPath(dirname(file), ATTACHMENTS_DIR);
    return joinPath(ATTACHMENTS_DIR, safeFileName(basename(placement.folder), 80));
  }

  async putFiles(files: NewFile[], place?: FilePlace): Promise<FileMeta[]> {
    const folder = this.attachmentFolder(place);
    const metas: FileMeta[] = [];
    const writing: Promise<void>[] = [];
    for (const file of files) {
      const dot = file.meta.name.lastIndexOf('.');
      const ext =
        dot > 0
          ? file.meta.name
              .slice(dot)
              .replace(/[^.A-Za-z0-9]/g, '')
              .slice(0, 10)
              .toLowerCase()
          : '';
      const base = safeFileName(dot > 0 ? file.meta.name.slice(0, dot) : file.meta.name, 80);
      let path = joinPath(folder, `${base}${ext}`);
      for (let n = 2; this.others.has(path) || (await this.bridge.exists(path)); n++) {
        path = joinPath(folder, `${base} ${n}${ext}`);
      }
      if ('write' in file) {
        // its place is taken before it is written, so that several can be at once
        this.others.add(path);
        writing.push(
          file
            .write(path)
            .catch((error: unknown) => {
              this.others.delete(path);
              throw error;
            })
            .then((written) => void (written || this.others.delete(path))),
        );
      } else {
        await this.bridge.createFile(path, file.data);
        this.others.add(path);
      }
      metas.push({ ...file.meta, id: path, name: basename(path) });
    }
    await Promise.all(writing);
    this.fileListeners.forEach((listener) => listener());
    return metas;
  }

  currentFileId(id: FileId): FileId {
    return movedPath(this.fileMoves, id);
  }

  async getFile(id: FileId): Promise<StoredFile | null> {
    const path = this.currentFileId(id);
    const data = await this.bridge.readBytes(path);
    if (!data) return null;
    return {
      meta: { id: path, name: basename(path), type: mimeOf(path), size: data.byteLength, createdAt: 0 },
      data,
    };
  }

  fileUrl(id: FileId): string | null {
    return this.bridge.fileUrl(this.currentFileId(id));
  }

  async replaceFile(id: FileId, data: ArrayBuffer): Promise<void> {
    if (!this.bridge.replaceFile) throw new Error('This vault cannot change files in place.');
    await this.bridge.replaceFile(this.currentFileId(id), data);
  }

  // the files in every attachments folder: the vault's own, and those beside notes
  async listFiles(): Promise<FileMeta[]> {
    const folders = new Set([ATTACHMENTS_DIR]);
    for (const path of this.others) {
      const parts = path.split('/');
      const at = parts.findIndex((part) => part.toLowerCase() === ATTACHMENTS_DIR);
      if (at > 0 && at < parts.length - 1) folders.add(parts.slice(0, at + 1).join('/'));
    }
    const seen = new Set<string>();
    const files: Array<{ path: string; size: number; mtime: number }> = [];
    for (const folder of folders) {
      if (isInTrash(folder)) continue;
      for (const file of await this.bridge.listFiles(folder).catch(() => [])) {
        if (seen.has(file.path) || !isAttachmentFolder(dirname(file.path))) continue;
        seen.add(file.path);
        files.push(file);
      }
    }
    return files.map((file) => ({
      id: file.path,
      name: basename(file.path),
      type: mimeOf(file.path),
      size: file.size,
      createdAt: file.mtime,
    }));
  }

  async allFiles(): Promise<VaultFileInfo[]> {
    const files = await this.bridge.listFiles('');
    return files.filter(({ path }) => !isPageFile(path) && !isHiddenPath(path) && !isInTrash(path));
  }

  async deleteFiles(ids: FileId[]): Promise<void> {
    const paths = ids.map((id) => this.currentFileId(id));
    const results = await this.bridge.apply(paths.map((path) => ({ op: 'remove', path })));
    for (const path of paths) this.others.delete(path);
    this.fileListeners.forEach((listener) => listener());
    const failed = results.find((result) => !result.ok);
    if (failed && !failed.ok) throw new Error(failed.message);
  }

  close(): void {
    this.stopWatching?.();
    this.stopWatching = null;
  }

  onExternalChange(listener: (patch: ExternalPatch) => PageId[]): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onFilesChange(listener: () => void): () => void {
    this.fileListeners.add(listener);
    return () => this.fileListeners.delete(listener);
  }

  // ---- edits made by other apps, sync tools or git

  private onChanges(changes: VaultChange[]): void {
    if (this.saving > 0) {
      this.held.push(...changes);
      return;
    }
    // files that are not pages, which Files lists, are read again there
    if (changes.some((change) => change.other && !isHiddenPath(change.path)))
      queueMicrotask(() => this.fileListeners.forEach((listener) => listener()));
    const state = this.currentState() ?? this.lastState;
    if (!state || this.listeners.size === 0) return;
    const result = this.readChanges(changes, state);
    if (!result) return;
    let accepted: PageId[] = [];
    for (const listener of this.listeners) accepted = listener(result.patch);
    result.commit(new Set(accepted));
  }

  readChanges(
    changes: VaultChange[],
    state: WorkspaceState,
  ): { patch: ExternalPatch; commit: (accepted: Set<PageId>) => void } | null {
    const latest = new Map<string, VaultChange>();
    for (const change of changes) {
      if (isHiddenPath(change.path)) continue;
      latest.set(change.path, change);
    }
    const arrived: string[] = [];
    for (const change of latest.values()) {
      if (!change.other) continue;
      if (change.text === null) this.others.delete(change.path);
      else {
        if (!this.others.has(change.path)) arrived.push(change.path);
        this.others.add(change.path);
      }
    }
    // a path that disappeared may have been a folder of pages
    const pageChanges = [...latest.values()].filter(
      (change) => (change.dir && change.text === null) || (!change.other && isPageFile(change.path)),
    );
    // sync brings files one at a time, so a picture can arrive after the note showing it. a note naming a
    // file that just arrived is read again from the text it already has, to find it
    const again = new Set<string>();
    for (const [id, text] of this.notesNaming(arrived)) {
      const file = this.layout.get(id)?.file;
      if (!file || latest.has(file)) continue;
      again.add(file);
      pageChanges.push({ path: file, text, mtime: 0, birthtime: 0 });
    }
    if (pageChanges.length === 0) return null;

    const byFile = new Map<string, PageId>();
    for (const [id, placement] of this.layout) if (placement.file) byFile.set(pathKey(placement.file), id);
    const layout = new Map(this.layout);
    const pages = new Map<PageId, PageMeta>();
    const docs: Record<PageId, DocNode> = {};
    const removed = new Set<PageId>();
    const unreadable = new Set<PageId>();
    const readable = new Set<PageId>();
    const texts = new Map<PageId, string>();
    const sources = new Map<PageId, PageSource | null>();
    const pageOf = (id: PageId) => pages.get(id) ?? state.pages[id];
    // a page left with only its folder is one, a row of a database stays a row
    const asFolder = (page: PageMeta): PageMeta =>
      page.kind === 'page' && (page.parentId === null || pageOf(page.parentId)?.kind !== 'database')
        ? { ...page, kind: 'folder', cover: null, tags: [], properties: {}, extra: {} }
        : page;

    // gone: a removed file whose text shows up at a new path is a rename and keeps its page
    const deleted = pageChanges.filter((change) => change.text === null);
    const written = pageChanges.filter((change) => change.text !== null && !change.dir);
    const moves = new Map<string, PageId>();
    for (const change of deleted) {
      const lower = pathKey(change.path);
      const inside = (path: string) => {
        const candidate = pathKey(path);
        return candidate === lower || candidate.startsWith(`${lower}/`);
      };
      // a page's note sits beside its subpage folder, so the folder going away only removes what was in it
      const ids = change.dir
        ? [...this.layout].filter(([, p]) => (p.file ? inside(p.file) : inside(p.folder))).map(([id]) => id)
        : [byFile.get(lower)].filter((id): id is PageId => id !== undefined);
      for (const id of ids) {
        const text = this.texts.get(id);
        const target =
          text !== undefined
            ? written.find(
                (candidate) =>
                  candidate.text === text &&
                  !byFile.has(pathKey(candidate.path)) &&
                  !moves.has(candidate.path),
              )
            : undefined;
        if (target) {
          moves.set(target.path, id);
          continue;
        }
        const hasChildren = childrenOf(state.pages, id, true).some((child) => !ids.includes(child.id));
        if (hasChildren && !change.dir) {
          layout.set(id, { file: null, folder: this.layout.get(id)!.folder });
          docs[id] = emptyDoc();
          pages.set(id, asFolder({ ...state.pages[id]!, updatedAt: change.mtime || Date.now() }));
          texts.delete(id);
        } else removed.add(id);
      }
    }

    const ownerOf = (folder: string): PageId | null => {
      const lower = pathKey(folder);
      for (const [id, placement] of layout)
        if (pathKey(placement.folder) === lower && !removed.has(id)) return id;
      return null;
    };
    const ensureFolder = (folder: string): PageId | null => {
      if (!folder || folder === TRASH_DIR) return null;
      const known = ownerOf(folder);
      if (known) return known;
      const parentId = ensureFolder(dirname(folder));
      const id = this.newId();
      const now = Date.now();
      pages.set(
        id,
        asFolder(
          newPageMeta({
            id,
            parentId,
            title: basename(folder),
            createdAt: now,
            order: Number.MAX_SAFE_INTEGER,
          }),
        ),
      );
      docs[id] = emptyDoc();
      layout.set(id, { file: null, folder });
      return id;
    };

    for (const change of written) {
      const text = change.text!;
      const ours = this.wroteAt.get(pathKey(change.path));
      if (ours !== undefined && change.mtime > 0 && change.mtime < ours) continue;
      const known = byFile.get(pathKey(change.path)) ?? moves.get(change.path);
      const reread = again.has(change.path);
      if (known !== undefined && text === this.texts.get(known) && !moves.has(change.path) && !reread)
        continue;
      const folder = pageFolder(change.path);
      const parentFolder = dirname(folder);
      let id = known;
      if (id === undefined) {
        // a note appearing next to a folder page becomes that folder's note
        const folderPage = ownerOf(folder);
        id = folderPage && layout.get(folderPage)?.file === null ? folderPage : this.newId();
      }
      const current = pageOf(id);
      const parentId = parentFolder === TRASH_DIR ? (current?.parentId ?? null) : ensureFolder(parentFolder);
      const base =
        current ??
        newPageMeta({
          id,
          parentId,
          createdAt: change.birthtime || Date.now(),
          order: Number.MAX_SAFE_INTEGER,
        });
      // a note read again is unchanged, so it keeps the time it was last changed
      const updatedAt = reread ? base.updatedAt : change.mtime || Date.now();
      const page: PageMeta = { ...base, parentId, updatedAt };
      if (parentFolder === TRASH_DIR) page.trashedAt = page.trashedAt ?? Date.now();
      else if (dirname(this.layout.get(id)?.folder ?? '') === TRASH_DIR) page.trashedAt = null;
      layout.set(id, { file: change.path, folder });
      texts.set(id, text);
      const read = this.readFile(change.path, text, page, state, layout);
      if (read.ok) {
        pages.set(id, read.page);
        if (read.database && !pages.has(read.database.id)) pages.set(read.database.id, read.database);
        docs[id] = read.doc;
        sources.set(id, read.source);
        if (this.locked.has(id)) readable.add(id);
      } else {
        pages.set(id, { ...page, encrypted: isEncryptedText(text) || page.encrypted });
        unreadable.add(id);
      }
    }

    if (pages.size === 0 && removed.size === 0) return null;
    const patch: ExternalPatch = {
      pages: [...pages.values()],
      docs,
      removed: [...removed],
      unreadable: [...unreadable],
      readable: [...readable],
    };
    return {
      patch,
      commit: (accepted) => {
        for (const id of accepted) {
          if (removed.has(id)) {
            this.layout.delete(id);
            this.texts.delete(id);
            this.sources.delete(id);
            this.folderOnly.delete(id);
            this.folders.delete(id);
            this.locked.delete(id);
            continue;
          }
          const placement = layout.get(id);
          const page = pages.get(id);
          if (placement) this.layout.set(id, page ? { ...placement, wanted: desiredName(page) } : placement);
          // Children can arrive before their parent's note in the same batch.
          if (placement?.file === null) this.folderOnly.add(id);
          else this.folderOnly.delete(id);
          if (page?.kind === 'folder') this.folders.add(id);
          else this.folders.delete(id);
          if (texts.has(id)) this.texts.set(id, texts.get(id)!);
          else if (placement?.file === null) this.texts.delete(id);
          const source = sources.get(id);
          if (source) this.sources.set(id, source);
          if (unreadable.has(id)) this.locked.add(id);
          if (readable.has(id)) this.locked.delete(id);
        }
        // registry ids for new pages are written with the next save
        if (patch.pages.some((page) => !this.registryHas(page.id))) this.registryDirty = true;
      },
    };
  }

  // the notes whose text names one of these files, the way a picture or a link to it would
  private notesNaming(paths: string[]): Map<PageId, string> {
    const found = new Map<PageId, string>();
    if (paths.length === 0) return found;
    const names = new Set<string>();
    for (const path of paths) {
      const name = pathKey(basename(path));
      names.add(name);
      names.add(pathKey(encodeURIComponent(name)));
    }
    for (const [id, text] of this.texts) {
      if (!isPageFile(this.layout.get(id)?.file ?? '') || isEncryptedText(text)) continue;
      const lower = pathKey(text);
      for (const name of names)
        if (lower.includes(name)) {
          found.set(id, text);
          break;
        }
    }
    return found;
  }

  private registryHas(id: PageId): boolean {
    if (!this.registryText) return false;
    try {
      return [...readRegistry(JSON.parse(this.registryText)).values()].some((entry) => entry.id === id);
    } catch {
      return false;
    }
  }

  private readFile(
    path: string,
    text: string,
    base: PageMeta,
    state: WorkspaceState,
    layout: Map<PageId, Placement>,
  ):
    | { ok: true; page: PageMeta; doc: DocNode; source: PageSource | null; database?: PageMeta }
    | { ok: false } {
    if (text.length > MAX_PAGE_BYTES || isEncryptedText(text)) return { ok: false };
    const name = basename(stripExtension(path));
    const parent = base.parentId ? state.pages[base.parentId] : undefined;
    const dailyDate = parent?.kind === 'journal' && DATE_NAME.test(name) ? name : null;
    const merged = { ...state, pages: { ...state.pages, [base.id]: base } };
    if (isBaseFile(path))
      return { ok: true, page: { ...base, kind: 'base', title: name }, doc: baseDoc(text), source: null };
    const resolver = makeResolver(merged, layout, this.sources);
    if (extension(path) === 'canvas') {
      try {
        const data = readCanvas(JSON.parse(text || '{}'), resolver.byFile);
        if (!data) return { ok: false };
        return {
          ok: true,
          page: { ...base, kind: 'canvas', title: name },
          doc: canvasDoc(data),
          source: null,
        };
      } catch {
        return { ok: false };
      }
    }
    const read = readPageText(text);
    if (read.error) return { ok: false };
    const page: PageMeta = {
      ...base,
      title: read.title ?? impliedTitle(name, dailyDate),
      icon: read.icon,
      cover: read.cover,
      kind: read.kind ?? 'page',
      tags: read.tags,
      database: read.database,
      dailyDate,
      properties: {},
      extra: read.extra,
    };
    // select values the database has not seen become options of a copy, the state itself is never changed here
    let database: PageMeta | undefined;
    if (parent?.kind === 'database' && parent.database) {
      const copy = structuredClone(parent.database);
      takeProperties(copy, page.extra, page.properties, this.newId);
      const added = copy.properties.some(
        (prop, i) => prop.options.length !== parent.database!.properties[i]!.options.length,
      );
      if (added) database = { ...parent, database: copy };
    }
    const index = new Map([...this.others].map((other) => [pathKey(other), other]));
    const names = new Map<string, string[]>();
    for (const other of this.others)
      names.set(pathKey(basename(other)), [...(names.get(pathKey(basename(other))) ?? []), other]);
    const dir = dirname(path);
    const doc = markdownToDoc(
      read.body,
      parseOptions(dir, resolver, (href) => resolveFile(dir, href, index, names)),
    );
    const valid = validateDoc(doc);
    if (!valid.ok) return { ok: false };
    return { ok: true, page, doc: valid.value, source: read.source, ...(database ? { database } : {}) };
  }
}

// what of a database its rows' files show: its properties, by name, but not a unique id's count. a new row
// only moves that count on, so the other rows are not all rendered again for it
function rowsShape(page: PageMeta | undefined): string {
  return JSON.stringify(page?.database?.properties.map(({ nextNumber: _count, ...prop }) => prop) ?? null);
}

function linksTo(doc: DocNode, ids: Set<PageId>): boolean {
  if (ids.size === 0) return false;
  let found = false;
  walkWithComments(doc, (node) => {
    if (found) return false;
    if (node.type === 'pageLink' && typeof node.attrs?.id === 'string' && ids.has(node.attrs.id))
      found = true;
    const linked = picturePage(node);
    if (linked && ids.has(linked)) found = true;
    if (node.type === 'canvas' && Array.isArray(node.attrs?.nodes)) {
      for (const item of node.attrs.nodes as Array<{ type?: string; pageId?: string }>) {
        if (item.type === 'page' && item.pageId && ids.has(item.pageId)) found = true;
      }
    }
    return !found;
  });
  return found;
}

// the vault paths of the pictures and files a page shows: in its words, as its cover, or on a canvas
function fileRefsOf(doc: DocNode | undefined, cover: string | null, canvas: boolean): string[] {
  const refs = cover && !cover.startsWith('gradient-') ? [cover] : [];
  if (!doc) return refs;
  if (canvas) {
    for (const node of canvasFromDoc(doc).nodes) if (node.type === 'file') refs.push(node.file);
    return refs;
  }
  return [...refs, ...fileIdsInDoc(doc).filter(Boolean)];
}

// rewrites [[links]] in a file morrow has not otherwise touched, outside code
export function retargetLinks(body: string, newTarget: (target: string) => string | null): string {
  let fenced = false;
  return body
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced || !line.includes('[[')) return line;
      return line
        .split(/(`[^`]*`)/)
        .map((part, index) =>
          index % 2 === 1
            ? part
            : part.replace(WIKI_LINK, (match, bang: string, inner: string) => {
                const link = parseWikiLink(inner, bang === '!');
                const target = newTarget(link.target);
                if (!target || target === link.target) return match;
                const rest = inner.slice(inner.indexOf(link.target) + link.target.length);
                return `${bang}[[${target}${rest}]]`;
              }),
        )
        .join('');
    })
    .join('\n');
}

function safeCanvas(text: string): DocNode | null {
  try {
    const data = readCanvas(JSON.parse(text), () => null);
    return data ? canvasDoc(data) : null;
  } catch {
    return null;
  }
}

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
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

export function mimeOf(path: string): string {
  return MIME[extension(path)] ?? (isImagePath(path) ? 'image/*' : 'application/octet-stream');
}
