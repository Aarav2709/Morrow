// a files and media property: files kept in the vault's attachments folder, shown as chips in a cell, in the
// order they were put in. pictures show small and open large, pdfs, sound and video play in morrow itself
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  MoreHorizontal,
  Music,
  Plus,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { fileList, fileName, moveKey, stepKey } from '../../../core/database';
import type { PageId, PropDef, PropValue } from '../../../core/model';
import { Lightbox } from '../../editor/Lightbox';
import type { LightboxPicture } from '../../editor/Lightbox';
import { mediaKind } from '../../editor/Media';
import type { PdfViewHandle } from '../../editor/PdfView';
import { t } from '../../i18n';
import { downloadFile, fileUrl, storeFiles } from '../../platform/attachments';
import { desktop } from '../../platform/desktop';
import { toast } from '../../ui';
import { getSession } from '../../workspace';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { Dialog } from '../primitives';
import { setValue } from './data';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
// the type a chip carries while it is dragged to another place in its cell, files from the system carry Files
const FILE_DRAG = 'application/x-morrow-file';

export function isPicture(path: string): boolean {
  return PICTURE.test(path);
}

// what morrow can show of a file itself: pictures over the window, pdfs, sound and video in a dialog
function previewKind(path: string): 'picture' | 'pdf' | 'audio' | 'video' | null {
  return isPicture(path) ? 'picture' : mediaKind(fileName(path));
}

// opens a file of a files property in the app the system has for it, or saves a copy where there is none.
// the file is asked for where it is now, its folder may have moved with a page since
function openStoredFile(path: string): void {
  const vault = desktop?.vault;
  if (!vault) {
    void downloadFile(path);
    return;
  }
  void vault.openFile(getSession().currentFileId(path)).then((opened) => {
    if (!opened) toast(t('toasts.fileMissing'), { tone: 'error' });
  });
}

// a picture's address, read once and kept while it is shown
function useFileUrl(path: string | null): string | null {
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

// a picture shows itself small in its chip, any other file the icon of its kind
function FileThumb({ path }: { path: string }) {
  const kind = previewKind(path);
  const url = useFileUrl(kind === 'picture' ? path : null);
  const [broken, setBroken] = useState(false);
  if (kind === 'picture' && url && !broken)
    return (
      <img
        className="file-chip-thumb"
        src={url}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setBroken(true)}
      />
    );
  const Icon =
    kind === 'picture'
      ? ImageIcon
      : kind === 'pdf'
        ? FileText
        : kind === 'audio'
          ? Music
          : kind === 'video'
            ? Video
            : FileIcon;
  return <Icon size={12} />;
}

type Shown =
  { kind: 'pictures'; pictures: LightboxPicture[]; start: number } | { kind: 'file'; path: string };

// a pdf, a sound or a video of a cell shown in morrow, with ways to keep a copy or open it elsewhere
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
    void import('../../editor/PdfView')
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
  const vault = desktop?.vault;
  return (
    <Dialog
      title={name}
      size="large"
      className="file-preview"
      onClose={onClose}
      footer={
        <>
          {vault && (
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

// the files of a files property as chips in their order. a click shows the file, and a menu, the right
// button or the chip's own button, keeps a copy, opens it in another app or shows it in its folder. where the
// cell can be changed the chips are dragged or moved with alt and the arrows into another order
export function FileChips({
  paths,
  onChange,
  editable = false,
}: {
  paths: string[];
  onChange?: (next: string[]) => void;
  editable?: boolean;
}) {
  const [menu, setMenu] = useState<{ path: string; anchor: HTMLElement | DOMRect } | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<{ path: string; after: boolean } | null>(null);
  const canChange = editable && !!onChange;
  const canMove = canChange && paths.length > 1;

  const change = (next: string[]) => onChange?.(next);
  const step = (path: string, by: -1 | 1) => {
    const next = stepKey(paths, path, by);
    if (next !== paths) change(next);
  };
  const remove = (path: string) => change(paths.filter((other) => other !== path));

  const show = (path: string) => {
    const kind = previewKind(path);
    if (kind === 'picture') {
      // the cell's pictures go through the window one after another, starting at this one
      const pictures = paths.filter(isPicture);
      void Promise.all(pictures.map(fileUrl)).then((urls) => {
        const found = pictures.flatMap((picture, index) =>
          urls[index]
            ? [{ src: urls[index], alt: fileName(picture), caption: fileName(picture), fileId: picture }]
            : [],
        );
        const start = found.findIndex((picture) => picture.fileId === path);
        if (start < 0) toast(t('toasts.fileMissing'), { tone: 'error' });
        else setShown({ kind: 'pictures', pictures: found, start });
      });
    } else if (kind) setShown({ kind: 'file', path });
    else openStoredFile(path);
  };

  const entries = (path: string): MenuEntry[] => {
    const vault = desktop?.vault;
    const at = paths.indexOf(path);
    const list: MenuEntry[] = [];
    if (previewKind(path))
      list.push({ label: t('database.previewFile'), icon: Eye, onSelect: () => show(path) });
    if (vault)
      list.push({
        label: t('editor.openInDefaultApp'),
        icon: ExternalLink,
        onSelect: () => openStoredFile(path),
      });
    list.push({ label: t('editor.saveACopy'), icon: Download, onSelect: () => void downloadFile(path) });
    if (vault)
      list.push({
        label: t('pageMenu.showInFolder'),
        icon: FolderOpen,
        onSelect: () => void vault.reveal(getSession().currentFileId(path)),
      });
    if (!canChange) return list;
    list.push({ separator: true });
    if (canMove)
      list.push(
        {
          label: t('database.moveFileEarlier'),
          icon: ArrowLeft,
          shortcut: 'Alt+←',
          disabled: at <= 0,
          onSelect: () => step(path, -1),
        },
        {
          label: t('database.moveFileLater'),
          icon: ArrowRight,
          shortcut: 'Alt+→',
          disabled: at >= paths.length - 1,
          onSelect: () => step(path, 1),
        },
      );
    list.push({ label: t('common.remove'), icon: Trash2, danger: true, onSelect: () => remove(path) });
    return list;
  };

  const drop = (over: string, after: boolean) => {
    if (!dragging) return;
    const before = after ? (paths[paths.indexOf(over) + 1] ?? '') : over;
    const next = moveKey(paths, dragging, before);
    if (next.some((path, index) => path !== paths[index])) change(next);
  };
  const endDrag = () => {
    setDragging(null);
    setTarget(null);
  };
  // the menu and the windows a chip opens are drawn elsewhere, but their clicks would still reach the card
  // or the cell around the chips, which would open the row
  const keep = (event: SyntheticEvent) => event.stopPropagation();

  return (
    <>
      {paths.map((path) => {
        const name = fileName(path);
        const place = target?.path === path ? (target.after ? ' is-drop-after' : ' is-drop-before') : '';
        return (
          <span
            key={path}
            className={`file-chip${dragging === path ? ' is-dragging' : ''}${place}`}
            title={path}
            draggable={canMove}
            onDragStart={(event) => {
              if (!canMove) return;
              event.stopPropagation();
              event.dataTransfer.setData(FILE_DRAG, path);
              event.dataTransfer.effectAllowed = 'move';
              setDragging(path);
            }}
            onDragOver={(event) => {
              // only a chip of this cell is taken, other drags pass on to the cell or the row
              if (!dragging) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = 'move';
              const box = event.currentTarget.getBoundingClientRect();
              const after = event.clientX > box.left + box.width / 2;
              if (target?.path !== path || target.after !== after) setTarget({ path, after });
            }}
            onDrop={(event) => {
              if (!dragging) return;
              event.preventDefault();
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              drop(path, event.clientX > box.left + box.width / 2);
            }}
            onDragEnd={endDrag}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenu({ path, anchor: new DOMRect(event.clientX, event.clientY, 0, 0) });
            }}
          >
            <span
              role="link"
              tabIndex={0}
              className="file-chip-name"
              aria-label={
                previewKind(path)
                  ? t('database.previewFileAria', { name })
                  : t('database.openFileAria', { name })
              }
              onClick={(event) => {
                event.stopPropagation();
                show(path);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.stopPropagation();
                  show(path);
                } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault();
                  event.stopPropagation();
                  setMenu({ path, anchor: event.currentTarget });
                } else if (
                  canMove &&
                  event.altKey &&
                  (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  // the chip keeps the focus in its new place, where it is drawn again
                  const chip = event.currentTarget;
                  step(path, event.key === 'ArrowLeft' ? -1 : 1);
                  requestAnimationFrame(() => chip.isConnected && chip.focus());
                }
              }}
            >
              <FileThumb path={path} />
              <span className="file-chip-label">{name}</span>
            </span>
            {canChange && (
              <>
                <button
                  type="button"
                  className="file-chip-button file-chip-more"
                  aria-label={t('database.fileOptions', { name })}
                  title={t('database.fileOptions', { name })}
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenu({ path, anchor: event.currentTarget });
                  }}
                >
                  <MoreHorizontal size={11} />
                </button>
                <button
                  type="button"
                  className="file-chip-button"
                  aria-label={t('database.removeFileAria', { name })}
                  onClick={(event) => {
                    event.stopPropagation();
                    remove(path);
                  }}
                >
                  <X size={11} />
                </button>
              </>
            )}
          </span>
        );
      })}
      {(menu || shown) && (
        <span
          className="file-chips-layer"
          onClick={keep}
          onDoubleClick={keep}
          onMouseDown={keep}
          onKeyDown={keep}
        >
          {menu && (
            <Menu
              anchor={menu.anchor}
              entries={entries(menu.path)}
              label={t('database.fileOptions', { name: fileName(menu.path) })}
              onClose={() => setMenu(null)}
            />
          )}
          {shown?.kind === 'pictures' && (
            <Lightbox pictures={shown.pictures} start={shown.start} onClose={() => setShown(null)} />
          )}
          {shown?.kind === 'file' && (
            <FilePreview path={shown.path} editable={editable} onClose={() => setShown(null)} />
          )}
        </span>
      )}
    </>
  );
}

// a files property's cell: its files, a button that picks more, and files dropped on it saved with the row
export function FilesInput({
  rowId,
  prop,
  value,
  label,
  editable,
}: {
  rowId: PageId;
  prop: PropDef;
  value: PropValue;
  label: string;
  editable: boolean;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const paths = fileList(value);
  const add = async (files: File[]) => {
    if (!files.length) return;
    const stored = await storeFiles(files, rowId);
    if (stored.length) setValue(rowId, prop.id, [...new Set([...paths, ...stored.map((file) => file.id)])]);
  };
  // files from the system, not a chip of the cell being put in another place
  const fromSystem = (types: readonly string[]) => types.includes('Files') && !types.includes(FILE_DRAG);
  return (
    <span
      className={`prop-files${over ? ' is-over' : ''}`}
      aria-label={label}
      onDragOver={(event) => {
        if (!editable || !fromSystem(event.dataTransfer.types)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!editable || !fromSystem(event.dataTransfer.types) || !event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void add([...event.dataTransfer.files]);
      }}
    >
      {paths.length === 0 && editable && (
        <span className="prop-empty">{over ? t('database.dropFiles') : t('database.empty')}</span>
      )}
      <FileChips
        paths={paths}
        editable={editable}
        onChange={(next) => setValue(rowId, prop.id, next.length ? next : null)}
      />
      {editable && (
        <>
          <button
            type="button"
            className="icon-button tiny prop-files-add"
            aria-label={t('database.addFiles')}
            title={t('database.addFile')}
            onClick={(event) => {
              event.stopPropagation();
              input.current?.click();
            }}
          >
            <Plus size={13} />
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void add(files);
            }}
          />
        </>
      )}
    </span>
  );
}
