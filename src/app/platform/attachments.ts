import { mimeType } from '../../core/importer';
import type { FileId, FileMeta, PageId } from '../../core/model';
import { basename } from '../../core/vault/paths';
import type { StoredFile } from '../../storage/repository';
import { t } from '../i18n';
import { toast } from '../ui';
import { activeRoute } from '../router';
import { getSession } from '../workspace';
import { desktop } from './desktop';
import { newId, saveFile } from './files';
import { getPreferences } from './preferences';

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

const urls = new Map<FileId, Promise<string | null>>();

// files in a vault load straight from disk, browser storage hands out object urls created once per file
export function fileUrl(id: FileId): Promise<string | null> {
  const direct = getSession().fileUrl(id);
  if (direct) return Promise.resolve(direct);
  let url = urls.get(id);
  if (!url) {
    url = getSession()
      .getFile(id)
      .then((file) => (file ? URL.createObjectURL(new Blob([file.data], { type: file.meta.type })) : null))
      .catch(() => null);
    urls.set(id, url);
  }
  return url;
}

// the page files are being added to, the one open where the person is working
function activePageId(): PageId | null {
  const route = activeRoute();
  return route.name === 'page' ? route.id : null;
}

// a file as it is stored, null when it can't be read, such as one deleted since it was picked
const readFile = (file: File): Promise<StoredFile | null> =>
  file.arrayBuffer().then(
    (data) => ({
      meta: {
        id: newId(),
        name: file.name || 'file',
        type: file.type || mimeType(file.name),
        size: file.size,
        createdAt: Date.now(),
      },
      data,
    }),
    () => null,
  );

// a few files at a time, a folder of photos is never in memory as a whole
const TOGETHER = 8;
export function inParts(files: File[]): File[][] {
  const parts: File[][] = [];
  let room = 0;
  for (const file of files) {
    if (file.size > room || parts.at(-1)?.length === TOGETHER) {
      parts.push([]);
      room = MAX_FILE_BYTES;
    }
    parts.at(-1)!.push(file);
    room -= file.size;
  }
  return parts;
}

// reads and stores files, returns their metadata only once every file is safely saved. they go where the
// setting says for the page they belong to, the open page unless another is named
export async function storeFiles(
  files: File[],
  pageId: PageId | null = activePageId(),
  onProgress?: (done: number) => void,
): Promise<FileMeta[]> {
  const accepted = files.filter((file) => file.size <= MAX_FILE_BYTES);
  if (accepted.length < files.length) toast(t('toasts.filesTooLarge'), { tone: 'error' });
  const stored: FileMeta[] = [];
  let unread = false;
  for (const part of inParts(accepted)) {
    const read = await Promise.all(part.map(readFile));
    const found = read.filter((file) => file !== null);
    unread ||= found.length < read.length;
    const result = await getSession().addFiles(found, { pageId, layout: getPreferences().attachmentFolder });
    if (!result.ok) {
      toast(result.error, { tone: 'error' });
      break;
    }
    stored.push(...result.value);
    onProgress?.(stored.length);
  }
  if (unread) toast(t('toasts.filesNotRead'), { tone: 'error' });
  return stored;
}

export async function downloadFile(id: FileId): Promise<void> {
  const file = await getSession().getFile(id);
  if (!file) {
    toast(t('toasts.fileMissing'), { tone: 'error' });
    return;
  }
  saveFile(file.meta.name, file.data, file.meta.type);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

// what is known of a file of the vault from its place alone
export function fileAt(id: FileId): FileMeta {
  const name = basename(id);
  return { id, name, type: mimeType(name), size: 0, createdAt: 0 };
}

// the picture last put on the clipboard here, which may have been followed by something copied elsewhere
let copiedPicture: FileId | null = null;

// puts a picture from the vault on the clipboard
export async function copyImageFile(id: FileId): Promise<void> {
  const file = getSession().currentFileId(id);
  const copied = await (desktop?.vault?.copyImage(file) ?? Promise.resolve(false)).catch(() => false);
  if (copied) {
    copiedPicture = file;
    toast(t('toasts.imageCopied'));
  } else toast(t('toasts.couldNotCopyTheImage'), { tone: 'error' });
}

// the vault's picture that is on the clipboard, null when it is some other one
async function pictureOnClipboard(): Promise<FileMeta | null> {
  const file = copiedPicture && getSession().currentFileId(copiedPicture);
  if (!file) return null;
  const still = await (desktop?.vault?.imageCopied?.(file) ?? Promise.resolve(false)).catch(() => false);
  return still ? fileAt(file) : null;
}

// pasted files. a picture copied in morrow comes back as the file it is, not saved a second time
export async function storePasted(files: File[], pageId?: PageId | null): Promise<FileMeta[]> {
  const picture =
    files.length === 1 && files[0]!.type.startsWith('image/') ? await pictureOnClipboard() : null;
  return picture ? [picture] : storeFiles(files, pageId);
}
