// files on their way onto a page or a canvas, dragged or pasted. ones of the vault are shown from where they are,
// new ones are saved into it first
import type { FileMeta, PageId } from '../core/model';
import { fileAt, storeFiles, storePasted } from './platform/attachments';
import { desktop, vaultFileAt } from './platform/desktop';

// what files of the vault are dragged as, out of a list of them
const FILES_DRAG_TYPE = 'application/x-morrow-files';

export function dragFiles(data: DataTransfer, files: FileMeta[]): void {
  data.setData(FILES_DRAG_TYPE, JSON.stringify(files));
  data.setData('text/plain', files.map((file) => file.name).join('\n'));
  data.effectAllowed = 'copy';
}

// what is dragged can only be read once it is let go, before that there is just this to go by
export const carriesFiles = ({ types }: Pick<DataTransfer, 'types'>): boolean =>
  types.includes(FILES_DRAG_TYPE) || types.includes('Files');

// files from outside, not ones picked up in the vault
export const carriesNewFiles = ({ types }: Pick<DataTransfer, 'types'>): boolean =>
  types.includes('Files') && !types.includes(FILES_DRAG_TYPE);

export function draggedFiles(data: Pick<DataTransfer, 'getData'>): FileMeta[] {
  try {
    const files: unknown = JSON.parse(data.getData(FILES_DRAG_TYPE) || '[]');
    return Array.isArray(files)
      ? files.filter((file: Partial<FileMeta> | null): file is FileMeta =>
          [file?.id, file?.name, file?.type].every((part) => typeof part === 'string'),
        )
      : [];
  } catch {
    return [];
  }
}

// pictures the web view copied by itself out of morrow: the address they are shown from, in html or as text,
// beside the picture as it looks
export function vaultFilesIn(data: Pick<DataTransfer, 'getData'>): FileMeta[] {
  const html = data.getData('text/html');
  if (!html) {
    const file = vaultFileAt(data.getData('text/plain'));
    return file ? [fileAt(file)] : [];
  }
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  if (body.textContent?.trim()) return [];
  const files = [...body.querySelectorAll('img')].map((img) => vaultFileAt(img.getAttribute('src') ?? ''));
  return files.every((file) => file !== null) ? files.map(fileAt) : [];
}

// pictures and files copied or dragged out of a page, when there is nothing else with them
function blocksIn(data: Pick<DataTransfer, 'getData'>): FileMeta[] {
  const { body } = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
  const files = [...body.querySelectorAll<HTMLElement>('[data-file-id]')].map((block) => {
    block.remove();
    return fileAt(block.dataset.fileId!);
  });
  return body.textContent?.trim() ? [] : files;
}

const ownFiles = (data: DataTransfer): FileMeta[] => {
  const files = [draggedFiles, vaultFilesIn, blocksIn].map((read) => read(data));
  return files.find((found) => found.length > 0) ?? [];
};

// what a folder has that is no one's file
const SYSTEM_FILE = /^(\..*|thumbs\.db|desktop\.ini)$/i;

async function filesUnder(entry: FileSystemEntry): Promise<File[]> {
  if (SYSTEM_FILE.test(entry.name)) return [];
  if (entry.isFile)
    return new Promise((resolve) =>
      (entry as FileSystemFileEntry).file(
        (file) => resolve([file]),
        () => resolve([]),
      ),
    );
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  // a folder is read a part at a time, until there is nothing left
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((resolve) =>
      reader.readEntries(resolve, () => resolve([])),
    );
    if (part.length === 0) return files;
    for (const inner of part) files.push(...(await filesUnder(inner)));
  }
}

// the files that were let go, also the ones in a folder
export function newFilesIn(data: DataTransfer): Promise<File[]> {
  const files = [...data.files];
  const entries = [...data.items].flatMap((item) => item.webkitGetAsEntry?.() ?? []);
  if (!entries.some((entry) => entry.isDirectory)) return Promise.resolve(files);
  return Promise.all(entries.map(filesUnder)).then((found) => found.flat());
}

// both have to be asked for while the drop or the paste is being handled, afterwards there is nothing to read
export function droppedFiles(data: DataTransfer, pageId: PageId | null): Promise<FileMeta[]> {
  const own = ownFiles(data);
  return own.length > 0 ? Promise.resolve(own) : newFilesIn(data).then((files) => storeFiles(files, pageId));
}

// null when what was pasted is no file
export function pastedFiles(data: DataTransfer, pageId: PageId | null): Promise<FileMeta[]> | null {
  const own = ownFiles(data);
  if (own.length > 0) return Promise.resolve(own);
  if (data.files.length > 0) return storePasted([...data.files], pageId);
  if (copiedNames(data).length === 0) return null;
  return desktop!.clipboardFiles!().then(
    (files) => storeFiles(files, pageId),
    () => [],
  );
}

// a picture, sound, video or pdf copied in the file manager reaches the page on windows as its name alone, and the
// system has to be asked for the file
const MEDIA_NAME =
  /^[^\\/:*?"<>|\n]+\.(png|jpe?g|gif|webp|bmp|svg|avif|mp3|wav|ogg|m4a|flac|mp4|webm|mov|m4v|pdf)$/i;
export function copiedNames(data: Pick<DataTransfer, 'getData'>): string[] {
  if (!desktop?.clipboardFiles || data.getData('text/html')) return [];
  const names = data.getData('text/plain').trim().split(/\r?\n/).filter(Boolean);
  return names.every((name) => MEDIA_NAME.test(name)) ? names : [];
}
