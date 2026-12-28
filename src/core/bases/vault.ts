// the vault as a base sees it: every file in it, with the properties, tags and links it has
import { valueOf as rowValue, findDatabaseOf } from '../database';
import { isRecord, walk } from '../doc';
import { pageIdFromHref } from '../links';
import { COMPUTED_TYPES, displayTitle, isRowTime } from '../model';
import type { DocNode, PageId, PageMeta, WorkspaceState } from '../model';
import { tagMatches, tagsOf } from '../tags';
import { effectiveParent, isEffectivelyTrashed } from '../tree';
import { findKey, MANAGED_KEYS } from '../vault/frontmatter';
import { desiredName, pageExtension } from '../vault/layout';
import { writeProperty } from '../vault/pageFile';
import { basename, dirname, extension, isInTrash, joinPath, pathKey, stripExtension } from '../vault/paths';
import { byWords, display, isDate, isFile, isLink, isUrl, readDate } from './values';
import type { Place, Value } from './values';

export interface BaseFile {
  path: string;
  size: number;
  mtime: number;
  birthtime?: number;
}

// what the pages themselves don't say, all but the first can be left out
export interface VaultContext {
  // the page's file in the vault, like Reading/Dune.md, null when it has none yet
  pathOf(id: PageId): string | null;
  // how many bytes that file has
  sizeOf?(id: PageId): number;
  // the frontmatter as that file has it
  frontmatterOf?(id: PageId): Record<string, unknown> | null;
  // the page a [[link]] means, also by one of its other names
  findPage?(target: string): PageId | null;
  // where a file a page shows is now, folders of pages are renamed with the files in them
  fileAt?(id: string): string;
  // the files of the vault that are not pages, such as pictures
  files?: readonly BaseFile[];
}

interface Mention extends Place {
  target: string;
  label?: string;
  embed: boolean;
}

// documents never change once made, so what each links to is looked up once
const mentionCache = new WeakMap<DocNode, Mention[]>();

function mentionsIn(doc: DocNode): Mention[] {
  const known = mentionCache.get(doc);
  if (known) return known;
  const found: Mention[] = [];
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  walk(doc, (node) => {
    const attrs = node.attrs ?? {};
    if (node.type === 'pageLink') {
      const target = text(attrs.target) || text(attrs.label);
      const page = text(attrs.id);
      const label = text(attrs.alias);
      found.push({
        target,
        embed: attrs.embed === true,
        ...(page ? { page } : {}),
        ...(label ? { label } : {}),
      });
    } else if (text(attrs.fileId)) {
      found.push({ target: text(attrs.fileId), path: text(attrs.fileId), embed: true });
    } else if (node.type === 'canvas' && Array.isArray(attrs.nodes)) {
      for (const item of attrs.nodes as Array<Record<string, unknown>>) {
        if (item.type === 'page' && text(item.pageId))
          found.push({ target: '', page: text(item.pageId), embed: true });
        if (item.type === 'file' && text(item.file))
          found.push({ target: text(item.file), path: text(item.file), embed: true });
      }
    }
    for (const mark of node.marks ?? []) {
      const page = mark.type === 'link' ? pageIdFromHref(mark.attrs?.href) : null;
      if (page) found.push({ target: '', page, embed: false, label: node.text ?? '' });
    }
  });
  mentionCache.set(doc, found);
  return found;
}

const ROOT = '/';

export class Entry {
  private foundLinks: Mention[] | null = null;

  constructor(
    readonly vault: Vault,
    readonly page: PageMeta | null,
    readonly path: string,
    private readonly file: BaseFile | null,
  ) {}

  get key(): string {
    return this.page?.id ?? this.path;
  }

  get place(): Place {
    return this.page ? { page: this.page.id } : { path: this.path };
  }

  get value(): Value {
    return { file: this.path, ...this.place };
  }

  // the way it is named in a list, a note without its .md
  get name(): string {
    return this.path.replace(/^.*\//, '').replace(/\.md$/i, '');
  }

  link(label?: string): Value {
    return {
      link: label || (this.page ? displayTitle(this.page) : this.name),
      target: this.path.replace(/\.md$/i, ''),
      ...this.place,
    };
  }

  get doc(): DocNode | undefined {
    return this.page ? this.vault.state.docs[this.page.id] : undefined;
  }

  tags(): string[] {
    return this.page ? tagsOf(this.page, this.doc) : [];
  }

  hasTag(wanted: string): boolean {
    return this.tags().some((tag) => tagMatches(tag, wanted.trim().replace(/^#/, '')));
  }

  get folder(): string {
    return dirname(this.path) || ROOT;
  }

  inFolder(folder: string): boolean {
    const wanted = pathKey(folder.replace(/^\/+|\/+$/g, ''));
    const own = pathKey(dirname(this.path));
    return wanted === '' || own === wanted || own.startsWith(`${wanted}/`);
  }

  // every link on the page and in its properties, in their order
  private mentions(): Mention[] {
    if (this.foundLinks) return this.foundLinks;
    const inProperties: Mention[] = [];
    const collect = (value: Value) => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (isLink(value))
        inProperties.push({
          target: value.target,
          embed: false,
          ...(value.page ? { page: value.page } : {}),
          ...(value.path ? { path: value.path } : {}),
        });
    };
    if (this.page) Object.values(this.properties()).forEach(collect);
    const inWords = this.doc ? mentionsIn(this.doc) : [];
    this.foundLinks = [
      ...inProperties,
      ...inWords.map((found) => (found.path ? { ...found, path: this.vault.fileAt(found.path) } : found)),
    ];
    return this.foundLinks;
  }

  links(only?: 'embeds'): Value[] {
    const seen = new Set<string>();
    return this.mentions()
      .filter((found) => !only || found.embed)
      .flatMap((found) => {
        const key = found.page ?? found.path ?? found.target.toLowerCase();
        if (seen.has(key)) return [];
        seen.add(key);
        const entry = this.vault.at(found);
        if (entry) return [entry.link(found.label)];
        // a page in the trash is linked to no more
        return found.page ? [] : [this.vault.link(found.target)];
      });
  }

  linksTo(place: Place & { target?: string }): boolean {
    return this.mentions().some((found) =>
      place.page
        ? found.page === place.page
        : place.path
          ? found.path === place.path
          : !!place.target && found.target.toLowerCase() === place.target.toLowerCase(),
    );
  }

  hasProperty(name: string): boolean {
    if (!this.page) return false;
    return (
      findKey(this.page.extra, name) !== undefined ||
      findKey(this.vault.frontmatterOf(this.page.id), name) !== undefined ||
      this.property(name) !== null
    );
  }

  // a property by its name, its exact spelling first and then whatever its case, as obsidian does
  property(name: string): Value {
    const { page, vault } = this;
    if (!page) return null;
    const own = findKey(page.extra, name);
    if (own !== undefined) return vault.read(page.extra[own]);
    // a database row's values are kept by property id, the base names them
    const database = findDatabaseOf(vault.state, page)?.database;
    const prop = database?.properties.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (database && prop) {
      const value = rowValue(page, prop.id, database);
      // a row's created and edited times are the page's own, as file.ctime and file.mtime are
      if (isRowTime(prop.type)) return { date: Number(value) };
      if (prop.type === 'checkbox') return value === true;
      return vault.read(
        COMPUTED_TYPES.has(prop.type) ? value : writeProperty(prop, page.properties[prop.id]),
      );
    }
    const key = name.toLowerCase();
    if (key === 'tags' || key === 'tag') return page.tags.length ? page.tags.map((tag) => ({ tag })) : null;
    const written = vault.frontmatterOf(page.id);
    if (key === 'title') return vault.read(written.title) ?? displayTitle(page);
    return MANAGED_KEYS.has(key) && key !== 'database' ? vault.read(written[key] ?? null) : null;
  }

  properties(): Record<string, Value> {
    const { page, vault } = this;
    if (!page) return {};
    const names = [
      ...Object.keys(page.extra),
      ...(findDatabaseOf(vault.state, page)?.database?.properties.map((prop) => prop.name) ?? []),
      ...(page.tags.length ? ['tags'] : []),
    ];
    return Object.fromEntries(
      names.map((name) => [name, this.property(name)] as const).filter(([, value]) => value !== null),
    );
  }

  // what file.name and the rest say, undefined for a name files don't have
  field(name: string): Value | undefined {
    const { page, path, vault } = this;
    const full = basename(path);
    switch (name) {
      case 'name':
      case 'fullname':
        return full;
      case 'basename':
        return stripExtension(full);
      case 'path':
        return path;
      case 'folder':
        return this.folder;
      case 'ext':
        return extension(path);
      case 'size':
        return page ? vault.sizeOf(page.id) : (this.file?.size ?? null);
      case 'ctime':
        return { date: page ? page.createdAt : (this.file?.birthtime ?? this.file?.mtime ?? 0) };
      case 'mtime':
        return { date: page ? page.updatedAt : (this.file?.mtime ?? 0) };
      case 'tags':
        return this.tags().map((tag) => ({ tag }));
      case 'links':
        return this.links();
      case 'embeds':
        return this.links('embeds');
      case 'backlinks':
        return vault.linkingTo(this).map((entry) => entry.link());
      case 'properties':
        return { object: this.properties() };
      case 'file':
        return this.value;
      default:
        return undefined;
    }
  }
}

// one for all the bases that show, made again when a page or file changed
export class Vault {
  readonly entries: Entry[];
  // the names of properties that have a dash in them, which could also be one thing taken from another
  readonly dashed: ReadonlySet<string>;
  private readonly pages = new Map<PageId, Entry>();
  private readonly paths = new Map<string, Entry>();
  private readonly names = new Map<string, Entry>();
  private readonly found = new Map<string, Entry | null>();
  private backlinks: Map<Entry, Entry[]> | null = null;

  constructor(
    readonly state: WorkspaceState,
    readonly context: VaultContext,
  ) {
    const dashed = new Set<string>();
    const name = (key: string) => key.includes('-') && dashed.add(key.toLowerCase());
    const entries: Entry[] = [];
    for (const page of Object.values(state.pages)) {
      Object.keys(page.extra).forEach(name);
      page.database?.properties.forEach((prop) => name(prop.name));
      // a folder is no file, a database is what its rows are in, and a locked page keeps what it says to itself
      if (page.kind === 'database' || page.kind === 'folder' || page.encrypted) continue;
      if (isEffectivelyTrashed(state.pages, page.id)) continue;
      entries.push(this.entryFor(page));
    }
    for (const file of context.files ?? [])
      if (!isInTrash(file.path)) entries.push(new Entry(this, null, file.path, file));
    entries.sort((a, b) => byWords(a.name, b.name) || byWords(a.path, b.path));
    this.dashed = dashed;
    this.entries = entries;
    const add = (map: Map<string, Entry>, key: string, entry: Entry) => {
      const other = map.get(pathKey(key));
      // of files with one name the note, and the one closest to the top, is meant
      const far = (item: Entry) => Number(!/\.md$/i.test(item.path)) * 100 + item.path.split('/').length;
      if (!other || far(entry) < far(other)) map.set(pathKey(key), entry);
    };
    for (const entry of entries) {
      if (entry.page) this.pages.set(entry.page.id, entry);
      add(this.paths, entry.path, entry);
      add(this.names, basename(entry.path), entry);
      if (entry.page) add(this.names, stripExtension(basename(entry.path)), entry);
    }
    for (const entry of entries)
      if (entry.page && !this.names.has(pathKey(displayTitle(entry.page))))
        this.names.set(pathKey(displayTitle(entry.page)), entry);
  }

  private entryFor(page: PageMeta): Entry {
    return new Entry(this, page, this.pathOf(page), null);
  }

  // a page that has no file yet will get one by its name, in the folder of the page it is in
  private pathOf(page: PageMeta): string {
    const known = this.context.pathOf(page.id);
    if (known !== null) return known;
    const { pages } = this.state;
    const parent = effectiveParent(pages, page);
    const folder = parent === null ? '' : this.pathOf(pages[parent]!).replace(/\.md$/i, '');
    return joinPath(folder, desiredName(page) + (page.kind === 'base' ? '' : pageExtension(page)));
  }

  sizeOf(id: PageId): number {
    return this.context.sizeOf?.(id) ?? 0;
  }

  frontmatterOf(id: PageId): Record<string, unknown> {
    return this.context.frontmatterOf?.(id) ?? {};
  }

  fileAt(id: string): string {
    return this.context.fileAt?.(id) ?? id;
  }

  // the file a link or a file in a formula leads to
  at(place: Place): Entry | null {
    if (place.page) {
      const known = this.pages.get(place.page);
      if (known) return known;
      const page = this.state.pages[place.page];
      if (!page || isEffectivelyTrashed(this.state.pages, page.id)) return null;
      const entry = this.entryFor(page);
      this.pages.set(page.id, entry);
      return entry;
    }
    return place.path ? (this.paths.get(pathKey(place.path)) ?? null) : null;
  }

  // the file meant by the words in [[ ]]: its path, its name, its title or one of its other names
  find(written: string): Entry | null {
    const target = written
      .trim()
      .replace(/^!?\[\[|\]\]$/g, '')
      .split('|')[0]!
      .split('#')[0]!
      .replace(/^\/+/, '')
      .trim();
    if (!target) return null;
    const known = this.found.get(target);
    if (known !== undefined) return known;
    const key = pathKey(target);
    const page = this.context.findPage?.(target);
    const entry =
      this.paths.get(key) ??
      this.paths.get(`${key}.md`) ??
      (page ? this.at({ page }) : null) ??
      this.names.get(pathKey(basename(target))) ??
      null;
    // a path that leads somewhere else is not the one of that name
    const right = entry && target.includes('/') && !pathKey(entry.path).includes(pathKey(dirname(target)));
    this.found.set(target, right ? null : entry);
    return right ? null : entry;
  }

  // a link from the words in [[ ]]
  link(written: string, label?: string): Value {
    const [target = '', alias = ''] = written.split('|').map((part) => part.trim());
    const entry = this.find(target);
    const shown = label || alias;
    if (entry) {
      const place = entry.link(shown) as Extract<Value, { link: string }>;
      return { ...place, target };
    }
    return { link: shown || basename(target.replace(/\.md$/i, '')) || target, target };
  }

  // a value the way frontmatter holds it
  read(raw: unknown): Value {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
    if (raw instanceof Date) return { date: raw.getTime() };
    if (Array.isArray(raw)) return raw.map((item) => this.read(item));
    if (isRecord(raw))
      return { object: Object.fromEntries(Object.entries(raw).map(([key, item]) => [key, this.read(item)])) };
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    const link = /^!?\[\[([^[\]]+)\]\]$/.exec(text);
    if (link) return this.link(link[1]!);
    if (/^https?:\/\/\S+$/i.test(text)) return { url: text, label: text };
    const written = /^\[([^[\]]+)\]\(<?([^()<>]+)>?\)$/.exec(text);
    if (written)
      return /^https?:\/\//i.test(written[2]!)
        ? { url: written[2]!, label: written[1]! }
        : this.link(written[2]!, written[1]!);
    const date = readDate(text);
    return date === null ? raw : { date };
  }

  linkingTo(entry: Entry): Entry[] {
    if (!this.backlinks) {
      this.backlinks = new Map();
      for (const source of this.entries)
        for (const link of source.links()) {
          const target = isLink(link) ? this.at(link) : null;
          if (!target || target === source) continue;
          const list = this.backlinks.get(target);
          if (list) list.push(source);
          else this.backlinks.set(target, [source]);
        }
    }
    return this.backlinks.get(entry) ?? [];
  }

  // what a value in a formula means as a file: a link, a file, or words that name one
  meant(value: Value): Entry | null {
    if (isLink(value) || isFile(value))
      return this.at(value) ?? (isLink(value) ? this.find(value.target) : null);
    if (Array.isArray(value)) return value.length ? this.meant(value[0]!) : null;
    if (isDate(value) || isUrl(value) || (typeof value !== 'string' && typeof value !== 'number'))
      return null;
    return this.find(display(value));
  }
}
