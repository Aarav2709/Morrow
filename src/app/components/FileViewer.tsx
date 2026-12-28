// a file of the vault shown in morrow itself: pictures over the window one after another, pdfs, sound and video in
// a dialog. anything else opens in the app the system has for it
import {
  Download,
  ExternalLink,
  Eye,
  File as AnyFile,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Music,
  Video,
} from 'lucide-react';
import type { LucideProps } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isPicture } from '../../core/cards';
import { fileName } from '../../core/database';
import { mimeType } from '../../core/importer';
import { Lightbox } from '../editor/Lightbox';
import type { LightboxPicture } from '../editor/Lightbox';
import { mediaKind } from '../editor/Media';
import type { PdfViewHandle } from '../editor/PdfView';
import { t } from '../i18n';
import { copyImageFile, downloadFile, fileUrl } from '../platform/attachments';
import { desktop } from '../platform/desktop';
import { openDialog, toast } from '../ui';
import { getSession } from '../workspace';
import type { MenuEntry } from './Menu';
import { Dialog } from './primitives';

// what morrow can show of a file itself
export function previewKind(path: string): 'picture' | 'pdf' | 'audio' | 'video' | null {
  return isPicture(path) ? 'picture' : mediaKind(fileName(path));
}

// the icon of a file's kind
export function FileIcon({ path, ...look }: { path: string } & LucideProps) {
  const kind = previewKind(path);
  if (kind === 'picture') return <ImageIcon {...look} />;
  if (kind === 'audio') return <Music {...look} />;
  if (kind === 'video') return <Video {...look} />;
  if (kind === 'pdf' || mimeType(path).startsWith('text/')) return <FileText {...look} />;
  return <AnyFile {...look} />;
}

// a file's address, read once and kept while it is shown
export function useFileUrl(path: string | null): string | null {
  const [found, setFound] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (path) void fileUrl(path).then((url) => live && setFound({ path, url }));
    return () => {
      live = false;
    };
  }, [path]);
  return found && found.path === path ? found.url : null;
}

// the file is asked for where it is now, its folder may have moved with a page since
export function openStoredFile(path: string): void {
  const vault = desktop?.vault;
  if (!vault) {
    void downloadFile(path);
    return;
  }
  void vault.openFile(getSession().currentFileId(path)).then((opened) => {
    if (!opened) toast(t('toasts.fileMissing'), { tone: 'error' });
  });
}

// shows a file. `among` is what it was picked from, a picture is followed by the other pictures there
export function showFile(path: string, among: string[], editable: boolean): void {
  if (previewKind(path)) openDialog({ kind: 'file', path, among, editable });
  else openStoredFile(path);
}

// what can be done with a file wherever it shows
export function fileEntries(path: string, onShow: () => void): MenuEntry[] {
  const vault = desktop?.vault;
  return [
    ...(previewKind(path) ? [{ label: t('database.previewFile'), icon: Eye, onSelect: onShow }] : []),
    ...(vault
      ? [{ label: t('editor.openInDefaultApp'), icon: ExternalLink, onSelect: () => openStoredFile(path) }]
      : []),
    ...(vault && isPicture(path)
      ? [{ label: t('editor.copyImage'), icon: ImageIcon, onSelect: () => void copyImageFile(path) }]
      : []),
    { label: t('editor.saveACopy'), icon: Download, onSelect: () => void downloadFile(path) },
    ...(vault
      ? [
          {
            label: t('pageMenu.showInFolder'),
            icon: FolderOpen,
            onSelect: () => void vault.reveal(getSession().currentFileId(path)),
          },
        ]
      : []),
  ];
}

export function FileViewer({
  path,
  among,
  editable,
  onClose,
}: {
  path: string;
  among: string[];
  editable: boolean;
  onClose: () => void;
}) {
  return previewKind(path) === 'picture' ? (
    <PictureViewer path={path} among={among} onClose={onClose} />
  ) : (
    <FilePreview path={path} editable={editable} onClose={onClose} />
  );
}

function PictureViewer({ path, among, onClose }: { path: string; among: string[]; onClose: () => void }) {
  const [pictures, setPictures] = useState<LightboxPicture[] | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // what is gone through is what was there when it opened, whatever changes behind it
  const [paths] = useState(() => (among.includes(path) ? among.filter(isPicture) : [path]));
  useEffect(() => {
    let live = true;
    void Promise.all(paths.map(fileUrl)).then((urls) => {
      if (!live) return;
      const found = paths.flatMap((picture, index) =>
        urls[index]
          ? [{ src: urls[index], alt: fileName(picture), caption: fileName(picture), fileId: picture }]
          : [],
      );
      if (found.some((picture) => picture.fileId === path)) return setPictures(found);
      toast(t('toasts.fileMissing'), { tone: 'error' });
      close.current();
    });
    return () => {
      live = false;
    };
  }, [paths, path]);
  if (!pictures) return null;
  return (
    <Lightbox
      pictures={pictures}
      start={pictures.findIndex((picture) => picture.fileId === path)}
      onClose={onClose}
    />
  );
}

// a pdf, a sound or a video with ways to keep a copy or open it elsewhere
function FilePreview({ path, editable, onClose }: { path: string; editable: boolean; onClose: () => void }) {
  const name = fileName(path);
  const kind = previewKind(path);
  const shell = useRef<HTMLDivElement>(null);
  const url = useFileUrl(kind === 'audio' || kind === 'video' ? path : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = shell.current;
    if (kind !== 'pdf' || !element) return;
    let handle: PdfViewHandle | null = null;
    let gone = false;
    // pdf.js only loads once a pdf is shown
    void import('../editor/PdfView')
      .then(({ mountPdf }) => mountPdf(element, path, editable))
      .then((mounted) => {
        element.classList.remove('is-loading');
        if (gone) void mounted.destroy();
        else handle = mounted;
      })
      .catch(() => {
        element.classList.remove('is-loading');
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      void handle?.destroy();
    };
  }, [kind, path, editable]);
  return (
    <Dialog
      title={name}
      size="large"
      className="file-preview"
      onClose={onClose}
      footer={
        <>
          {desktop?.vault && (
            <button
              type="button"
              className="button"
              onClick={() => {
                onClose();
                openStoredFile(path);
              }}
            >
              <ExternalLink size={14} /> {t('editor.openInDefaultApp')}
            </button>
          )}
          <button type="button" className="button primary" onClick={() => void downloadFile(path)}>
            <Download size={14} /> {t('editor.saveACopy')}
          </button>
        </>
      }
    >
      <div aria-label={t('database.previewOf', { name })}>
        {failed && <p className="muted">{t('database.previewFailed')}</p>}
        {kind === 'pdf' && !failed && <div ref={shell} className="media-block media-pdf is-loading" />}
        {kind === 'audio' && url && (
          <audio
            className="file-preview-player"
            src={url}
            controls
            autoPlay
            onError={() => setFailed(true)}
          />
        )}
        {kind === 'video' && url && (
          <video
            className="file-preview-player"
            src={url}
            controls
            autoPlay
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </Dialog>
  );
}
