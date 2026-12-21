import { strFromU8, strToU8, unzipSync } from 'fflate';
import { remapFileIds } from '../core/doc';
import { archiveImportSteps } from '../core/importer';
import type { ArchiveEntry, ArchivePlan } from '../core/importer';
import type { FileId, FileMeta, PageId } from '../core/model';
import { planMarkdownImport } from '../core/portability';
import type { NewFile } from '../storage/repository';
import { htmlFileToMarkdown } from './htmlImport';
import { dateLocale, t, tp } from './i18n';
import { ImportJob } from './importJob';
import { expandPage, MAX_IMPORT_BYTES, message, readCsvFile } from './operations';
import { desktop } from './platform/desktop';
import { newId, pickFiles } from './platform/files';
import { openPage } from './router';
import { openDialog, setUi, toast } from './ui';
import { getSession, getState, run } from './workspace';

interface Picked {
  name: string;
  size: number;
  // where it is on this computer, null on a phone
  path: string | null;
  bytes: () => Promise<Uint8Array>;
}

// index is where the file is in a zip that is read from the disk
type Entry = ArchiveEntry & { index?: number };

const TEXT = /\.(md|markdown|csv|html?)$/i;
const isZip = (file: { name: string }) => /\.zip$/i.test(file.name);
// how many files are copied out of a zip at a time
const AT_ONCE = 6;
// what is read from a zip in one go
const READ_BYTES = 8 * 1024 * 1024;
const READ_FILES = 400;
// about how many milliseconds a page and a file take, by their size, which is what the bar counts
const pageTime = (size: number) => 2 + size / 2000;
const fileTime = (size: number) => 3 + size / 200_000;
const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function pickImports(): Promise<Picked[]> {
  const native = desktop?.imports;
  if (native) {
    const picked = await native.pick(t('importing.pick'), t('importing.kinds'));
    return picked.map((file) => ({
      ...file,
      bytes: async () => {
        const bytes = await native.read(file.path);
        if (!bytes) throw new Error(t('importing.unreadable', { name: file.name }));
        return bytes;
      },
    }));
  }
  const files = await pickFiles(
    '.md,.markdown,.mdown,.txt,.html,.htm,.csv,.pdf,.zip,text/markdown,text/plain,text/html,text/csv,application/pdf,application/zip',
    true,
  );
  return files.map((file) => ({
    name: file.name,
    size: file.size,
    path: null,
    bytes: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}

export async function importMarkdown(parentId: PageId | null = null): Promise<void> {
  const picked = await pickImports();
  const [first] = picked;
  if (!first) return;
  // a csv picked on its own has its columns mapped first, a csv in a folder or an archive comes in as it is
  if (picked.length === 1 && /\.csv$/i.test(first.name)) {
    const csv = await readCsvFile({ ...first, text: async () => decode(await first.bytes()) });
    if (csv) openDialog({ kind: 'csv', ...csv, into: { parentId } });
    return;
  }
  const native = desktop?.imports;
  const job = new ImportJob(
    picked.length === 1 ? first.name : t('importing.files', { count: picked.length }),
    () => void native?.closeArchives(false),
  );
  // most are done before there is anything to look at
  const shown = setTimeout(() => setUi({ importing: job }), 400);
  const added: FileId[] = [];
  let done = false;
  try {
    done = await importPicked(picked, parentId, job, added);
  } catch (error) {
    if (job.stopped) toast(t('importing.stopped'));
    else toast(t('toasts.importFailed', { error: message(error) }), { tone: 'error' });
  } finally {
    clearTimeout(shown);
    setUi({ importing: null });
    await native?.closeArchives(done).catch(() => undefined);
    // an import that did not go through leaves none of its files behind
    if (!done && added.length)
      await getSession()
        .deleteFiles(added)
        .catch(() => undefined);
  }
}

async function importPicked(
  picked: Picked[],
  parentId: PageId | null,
  job: ImportJob,
  added: FileId[],
): Promise<boolean> {
  const native = desktop?.imports;
  // a computer reads a zip from the disk one file at a time, so it can be of any size
  const fits = (file: Picked) => file.size <= MAX_IMPORT_BYTES || (native !== undefined && isZip(file));
  const files = picked.filter(fits);
  const notes = [files.length < picked.length ? tp('importing.tooLarge', picked.length - files.length) : ''];

  let entries: Entry[] = [];
  const texts: Array<{ name: string; text: string }> = [];
  const zips = files.filter(isZip);
  let unread = 0;
  if (native && zips.length) {
    job.say(t('importing.opening'), null);
    const listed = await native.openArchives(zips.map((zip) => zip.path ?? ''));
    entries = listed.flatMap(({ path, size, readable }, index) => (readable ? [{ path, size, index }] : []));
    unread = listed.length - entries.length;
    if (!entries.length && unread) throw new Error(t('importing.locked'));
    unread += await readTexts(entries, job);
  } else for (const zip of zips) entries.push(...unzipAll(await zip.bytes()));

  for (const file of files) {
    if (isZip(file)) continue;
    await job.breathe();
    // a csv becomes a database with a row for each line, the way notion's csv export does
    if (/\.csv$/i.test(file.name)) entries.push({ path: file.name, data: await file.bytes() });
    // a pdf becomes a page of its words, its headings, paragraphs and lists as they look
    else if (/\.pdf$/i.test(file.name)) {
      const { pdfToMarkdown } = await import('./pdfImport');
      const title = file.name.replace(/\.pdf$/i, '');
      texts.push({
        name: `${title}.md`,
        text: `# ${title}\n\n${await pdfToMarkdown(await file.bytes())}`,
      });
    }
    // html pages come in as the markdown they say, named the same
    else if (/\.html?$/i.test(file.name))
      texts.push({
        name: file.name.replace(/\.html?$/i, '.md'),
        text: htmlFileToMarkdown(decode(await file.bytes()), file.name.replace(/\.html?$/i, '')),
      });
    else texts.push({ name: file.name, text: decode(await file.bytes()) });
  }
  if (entries.length === 0 && texts.length === 0) throw new Error(t('toasts.importTooLarge'));

  const now = Date.now();
  const archive = entries.length ? await planEntries(entries, parentId, now, job) : null;
  const loose = texts.length ? planMarkdownImport(getState(), texts, parentId, newId, now) : null;
  const pages = [...(archive?.pages ?? []), ...(loose?.pages ?? [])];
  if (pages.length === 0) throw new Error(t('toasts.noMarkdownFound'));

  // attachments are saved first so no imported page points at a file that is not stored
  const fileIds = new Map<string, string>();
  if (archive?.files.length) unread += await saveFiles(archive.files, fileIds, added, job);
  job.check();
  job.say(t('importing.adding'), 1);
  await job.breathe(true);
  const docs = Object.fromEntries(
    Object.entries({ ...archive?.docs, ...loose?.docs }).map(([id, doc]) => [id, remapFileIds(doc, fileIds)]),
  );
  if (!run({ type: 'pages.insert', pages, docs }).ok) return false;
  expandPage(parentId);
  notes.push(
    archive?.files.length ? tp('importing.attachments', archive.files.length) : '',
    unread ? tp('importing.unread', unread) : '',
    ...(archive?.problems ?? []),
  );
  const told = notes.filter(Boolean);
  const notesStr = told.length ? ` (${told.join(', ')})` : '';
  toast(
    pages.length === 1
      ? t('toasts.importedSingle', { notes: notesStr })
      : t('toasts.importedPlural', { count: pages.length, notes: notesStr }),
  );
  const top = pages.filter((page) => page.parentId === parentId);
  if (top.length === 1) openPage(top[0]!.id);
  return true;
}

const counted = (key: 'importing.reading' | 'importing.copying', done: number, total: number) =>
  t(key, { done: done.toLocaleString(dateLocale()), total: total.toLocaleString(dateLocale()) });

// the pages and tables of a zip on the disk, which are small, all of them. anything else stays there until it is
// known to be used. gives how many could not be read
async function readTexts(entries: Entry[], job: ImportJob): Promise<number> {
  const wanted = entries.filter((entry) => TEXT.test(entry.path));
  let unread = 0;
  for (let from = 0; from < wanted.length;) {
    job.check();
    let to = from;
    for (
      let bytes = 0;
      to < wanted.length && to - from < READ_FILES && (to === from || bytes < READ_BYTES);
      to++
    )
      bytes += wanted[to]!.size ?? 0;
    const batch = wanted.slice(from, to);
    const read = await desktop!.imports!.readEntries(batch.map((entry) => entry.index!));
    batch.forEach((entry, at) => {
      const bytes = read[at];
      if (bytes) entry.data = bytes;
      else unread++;
    });
    from = to;
  }
  return unread;
}

async function planEntries(
  entries: Entry[],
  parentId: PageId | null,
  now: number,
  job: ImportJob,
): Promise<ArchivePlan<Entry>> {
  // a page that could not be read is left out rather than coming in empty
  const texts = entries.filter((entry) => TEXT.test(entry.path) && entry.data);
  const others = entries.filter((entry) => !TEXT.test(entry.path));
  const size = (entry: Entry) => entry.data?.byteLength ?? entry.size ?? 0;
  job.plan(
    sum(texts.map((entry) => pageTime(size(entry)))),
    sum(others.map((entry) => fileTime(size(entry)))),
  );
  // html pages, such as those of notion's html export, are read as markdown beside the files they use, which is
  // most of the work with them
  const html = texts.filter((entry) => /\.html?$/i.test(entry.path));
  for (const [index, entry] of html.entries()) {
    await job.breathe();
    job.say(counted('importing.reading', index, texts.length), (index / texts.length) * 0.8);
    const name = entry.path
      .split('/')
      .pop()!
      .replace(/\.html?$/i, '');
    entry.path = entry.path.replace(/\.html?$/i, '.md');
    entry.data = strToU8(htmlFileToMarkdown(strFromU8(entry.data!), name));
  }
  const before = html.length ? (html.length / texts.length) * 0.8 : 0;
  const total = Math.max(1, sum(texts.map(size)));
  const steps = archiveImportSteps(getState(), [...texts, ...others], parentId, newId, now);
  for (let count = 0; ; count++) {
    const step = steps.next();
    if (step.done) return step.value;
    const share = step.value / total;
    if (await job.breathe())
      job.say(
        counted(
          'importing.reading',
          html.length ? texts.length : Math.min(count, texts.length),
          texts.length,
        ),
        before + (1 - before) * share,
      );
  }
}

// the files the pages use, copied into the vault several at a time. gives how many were damaged
async function saveFiles(
  files: Array<{ meta: FileMeta; entry: Entry }>,
  fileIds: Map<string, string>,
  added: FileId[],
  job: ImportJob,
): Promise<number> {
  let damaged = 0;
  let time = 0;
  let count = 0;
  job.planFiles(sum(files.map((file) => fileTime(file.meta.size))));
  const under = new Map<Entry, number>();
  const say = () =>
    job.say(
      counted('importing.copying', count, files.length),
      null,
      time + sum([...under.values()].map(fileTime)),
    );
  say();
  for (let from = 0; from < files.length; from += AT_ONCE) {
    job.check();
    const batch = files.slice(from, from + AT_ONCE);
    const stored = await getSession().addFiles(
      batch.map(({ meta, entry }): NewFile =>
        entry.data
          ? { meta, data: entry.data.slice().buffer as ArrayBuffer }
          : {
              meta,
              write: async (path) => {
                const saved = await desktop!.imports!.saveEntry(entry.index!, path, (bytes) => {
                  under.set(entry, bytes);
                  say();
                });
                under.delete(entry);
                time += fileTime(meta.size);
                count++;
                if (!saved) damaged++;
                say();
                return saved;
              },
            },
      ),
    );
    if (!stored.ok) throw new Error(stored.error);
    batch.forEach(({ meta }, at) => {
      fileIds.set(meta.id, stored.value[at]!.id);
      added.push(stored.value[at]!.id);
    });
    await job.breathe();
  }
  return damaged;
}

// a phone gives a zip without a path, so there it is opened in memory. notion puts the parts of a large export in
// one more zip, while a zip beside pages is a file of one of them
export function unzipAll(data: Uint8Array, depth = 0): ArchiveEntry[] {
  const files = Object.entries(unzipSync(data)).filter(([path]) => !path.endsWith('/'));
  const pages = files.some(([path]) => TEXT.test(path));
  return files.flatMap(([path, bytes]) => {
    if (!pages && depth < 2 && isZip({ name: path })) {
      try {
        return unzipAll(bytes, depth + 1);
      } catch {
        // no zip after all, it stays a file
      }
    }
    return [{ path, data: bytes }];
  });
}
