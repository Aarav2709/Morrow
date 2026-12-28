// a files and media property: files kept in the vault's attachments folder, shown as chips in a cell, in the
// order they were put in. pictures show small and open large, pdfs, sound and video play in morrow itself
import { ArrowLeft, ArrowRight, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { fileList, fileName, moveKey, stepKey } from '../../../core/database';
import type { FileMeta, PageId, PropDef, PropValue } from '../../../core/model';
import { carriesFiles, droppedFiles } from '../../fileDrag';
import { t } from '../../i18n';
import { storeFiles } from '../../platform/attachments';
import { fileEntries, FileIcon, previewKind, showFile, useFileUrl } from '../FileViewer';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { setValue } from './data';

// the type a chip carries while it is dragged to another place in its cell, files from the system carry Files
const FILE_DRAG = 'application/x-morrow-file';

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
  return <FileIcon path={path} size={12} />;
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

  const show = (path: string) => showFile(path, paths, editable);

  const entries = (path: string): MenuEntry[] => {
    const at = paths.indexOf(path);
    const list = fileEntries(path, () => show(path));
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
  // the menu of a chip is drawn elsewhere, but its clicks would still reach the card or the cell around the
  // chips, which would open the row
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
      {menu && (
        <span
          className="file-chips-layer"
          onClick={keep}
          onDoubleClick={keep}
          onMouseDown={keep}
          onKeyDown={keep}
        >
          <Menu
            anchor={menu.anchor}
            entries={entries(menu.path)}
            label={t('database.fileOptions', { name: fileName(menu.path) })}
            onClose={() => setMenu(null)}
          />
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
  const add = async (adding: Promise<FileMeta[]>) => {
    const files = await adding;
    if (files.length) setValue(rowId, prop.id, [...new Set([...paths, ...files.map((file) => file.id)])]);
  };
  // files from elsewhere, not a chip of the cell being put in another place
  const takes = (data: DataTransfer) => editable && carriesFiles(data) && !data.types.includes(FILE_DRAG);
  return (
    <span
      className={`prop-files${over ? ' is-over' : ''}`}
      aria-label={label}
      onDragOver={(event) => {
        if (!takes(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!takes(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void add(droppedFiles(event.dataTransfer, rowId));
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
              void add(storeFiles(files, rowId));
            }}
          />
        </>
      )}
    </span>
  );
}
