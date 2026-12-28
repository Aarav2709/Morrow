// pieces the files page and the popup that files are picked from both show
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { fileExtension, fileKind, filesOnPage } from '../../core/files';
import type { FileKind } from '../../core/files';
import type { FileId, FileMeta, PageMeta } from '../../core/model';
import { foldText } from '../../core/search';
import { livePages } from '../../core/tree';
import { newFilesIn, carriesNewFiles } from '../fileDrag';
import { t } from '../i18n';
import { formatBytes } from '../platform/attachments';
import { getSession, useWorkspace } from '../workspace';
import { FileIcon, useFileUrl } from './FileViewer';
import { relativeTime } from './primitives';

export type ShownFiles = 'all' | FileKind | 'unused';

// the files of the vault, the newest first, null until they are read. read again when pages change, and when a file
// arrives or goes, in the vault folder or from here
export function useVaultFiles(): FileMeta[] | null {
  const { docs, pages } = useWorkspace();
  const [files, setFiles] = useState<FileMeta[] | null>(null);
  const [listed, setListed] = useState(0);
  useEffect(() => getSession().onFilesChange(() => setListed((count) => count + 1)), []);
  useEffect(() => {
    let live = true;
    void getSession()
      .listFiles()
      .catch(() => [])
      .then((list) => live && setFiles([...list].sort((a, b) => b.createdAt - a.createdAt)));
    return () => {
      live = false;
    };
  }, [docs, pages, listed]);
  return files;
}

// the pages that show each file, by where the file is now: its folder may have been renamed with a page. looked up
// only while someone asks
export function useFileUses(wanted: boolean): Map<FileId, PageMeta[]> {
  const state = useWorkspace();
  return useMemo(() => {
    const uses = new Map<FileId, PageMeta[]>();
    if (!wanted) return uses;
    for (const page of livePages(state.pages))
      for (const fileId of new Set(filesOnPage(state, page.id))) {
        const id = getSession().currentFileId(fileId);
        uses.set(id, [...(uses.get(id) ?? []), page]);
      }
    return uses;
  }, [state, wanted]);
}

// the files of a kind whose name has every word that was typed
export function matchingFiles(
  files: FileMeta[],
  kind: ShownFiles,
  query: string,
  uses: ReadonlyMap<FileId, unknown>,
): FileMeta[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return files.filter(
    (file) =>
      (kind === 'all' || (kind === 'unused' ? !uses.has(file.id) : fileKind(file) === kind)) &&
      words.every((word) => foldText(file.name).includes(word)),
  );
}

export function FileKinds({ value, onChange }: { value: ShownFiles; onChange: (kind: ShownFiles) => void }) {
  const kinds: Array<[ShownFiles, string]> = [
    ['all', t('files.all')],
    ['pictures', t('files.pictures')],
    ['media', t('files.media')],
    ['documents', t('files.documents')],
    ['unused', t('files.unused')],
  ];
  return (
    <div className="segmented file-kinds" role="radiogroup" aria-label={t('files.kinds')}>
      {kinds.map(([kind, label]) => (
        <button
          key={kind}
          type="button"
          role="radio"
          aria-checked={value === kind}
          className={value === kind ? 'is-active' : ''}
          onClick={() => onChange(kind)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// what a file is, how large and from when: PNG · 1.5 MB · yesterday
export const fileInfo = (file: FileMeta): string =>
  [fileExtension(file.name), formatBytes(file.size), relativeTime(file.createdAt)]
    .filter(Boolean)
    .join(' · ');

// a picture as it looks, any other file as the icon of its kind
export function FileFace({ file }: { file: FileMeta }) {
  const url = useFileUrl(file.type.startsWith('image/') ? file.id : null);
  const [broken, setBroken] = useState(false);
  return url && !broken ? (
    <img src={url} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
  ) : (
    <FileIcon path={file.name} size={28} strokeWidth={1.5} />
  );
}

// takes files from outside that are let go over a part of the window. true while they are held above it
export function useFileDrop(place: RefObject<HTMLElement | null>, onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  useEffect(() => {
    take.current = onFiles;
  });
  useEffect(() => {
    // over a dialog the whole window is its place
    const element = place.current?.closest<HTMLElement>('.dialog-backdrop') ?? place.current;
    if (!element) return;
    const onOver = (event: DragEvent) => {
      if (!event.dataTransfer || !carriesNewFiles(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setOver(true);
    };
    const onLeave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) setOver(false);
    };
    const onDrop = (event: DragEvent) => {
      setOver(false);
      if (!event.dataTransfer || !carriesNewFiles(event.dataTransfer)) return;
      event.preventDefault();
      void newFilesIn(event.dataTransfer).then((files) => take.current(files));
    };
    element.addEventListener('dragover', onOver);
    element.addEventListener('dragleave', onLeave);
    element.addEventListener('drop', onDrop);
    return () => {
      element.removeEventListener('dragover', onOver);
      element.removeEventListener('dragleave', onLeave);
      element.removeEventListener('drop', onDrop);
    };
  }, [place]);
  return over;
}
