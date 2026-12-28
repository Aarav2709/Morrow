import {
  ExternalLink,
  FilePlus,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  List,
  MoreHorizontal,
  Paperclip,
  Replace,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { fileKind } from '../../core/files';
import { displayTitle } from '../../core/model';
import type { FileMeta, PageMeta } from '../../core/model';
import { pointerPlace, showContextMenu } from '../contextMenu';
import { dragFiles } from '../fileDrag';
import { useTranslation } from '../i18n';
import type { TranslationKey } from '../i18n';
import { deleteFile, putFilesOn, replaceEverywhere, takesFiles } from '../operations';
import { storeFiles } from '../platform/attachments';
import { desktop } from '../platform/desktop';
import { pickFiles } from '../platform/files';
import { FILES_LAYOUTS, setPreferences, usePreferences } from '../platform/preferences';
import type { FilesLayout } from '../platform/preferences';
import { openPage } from '../router';
import { openDialog, toast } from '../ui';
import { getState } from '../workspace';
import {
  FileFace,
  fileInfo,
  FileKinds,
  matchingFiles,
  useFileDrop,
  useFileUses,
  useVaultFiles,
} from './FileParts';
import type { ShownFiles } from './FileParts';
import { fileEntries, openStoredFile, showFile } from './FileViewer';
import type { MenuEntry } from './Menu';
import { pageOptions } from './PageChoice';
import { useShowMore } from './primitives';
import { SearchPicker } from './SearchPicker';
import { TopBar } from './TopBar';

const LAYOUTS: Record<FilesLayout, [LucideIcon, TranslationKey]> = {
  large: [Grid2x2, 'files.large'],
  medium: [LayoutGrid, 'files.medium'],
  small: [Grid3x3, 'files.small'],
  list: [List, 'files.list'],
};
// how many pages a card names, the rest are in a menu
const NAMED = 3;
type MenuClick = Parameters<typeof showContextMenu>[0];
// a menu from a button opens under it
const under = (button: HTMLElement): MenuClick => {
  const { left, bottom } = button.getBoundingClientRect();
  return { clientX: left, clientY: bottom + 4, preventDefault: () => {} };
};

// every file in the vault's attachments folders, with the pages that use it
export function FilesView() {
  const { t, tp } = useTranslation();
  const { filesLayout, readingMode } = usePreferences();
  const files = useVaultFiles();
  const uses = useFileUses(true);
  const [kind, setKind] = useState<ShownFiles>('all');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState<{ done: number; all: number } | null>(null);
  // the file a page is being picked for, and where its list of pages opens
  const [placing, setPlacing] = useState<{ file: FileMeta; at: DOMRect } | null>(null);
  const view = useRef<HTMLDivElement>(null);

  const found = useMemo(() => matchingFiles(files ?? [], kind, query, uses), [files, kind, query, uses]);
  const { shown, more } = useShowMore(found, 60);

  const add = async (added: File[]) => {
    if (added.length === 0) return;
    setAdding({ done: 0, all: added.length });
    const stored = await storeFiles(added, null, (done) => setAdding({ done, all: added.length }));
    setAdding(null);
    if (stored.length === 0) return;
    // the new ones are the first of all, whatever was looked for before
    setKind('all');
    setQuery('');
    toast(tp('files.added', stored.length));
  };
  const over = useFileDrop(view, (added) => void add(added));

  const preview = (file: FileMeta) =>
    showFile(
      file.id,
      shown.map(({ id }) => id),
      !readingMode,
    );
  const entries = (file: FileMeta, at: DOMRect): MenuEntry[] => {
    const pages = uses.get(file.id) ?? [];
    return [
      ...fileEntries(file.id, () => preview(file)),
      { separator: true },
      { label: t('files.addToPage'), icon: FilePlus, onSelect: () => setPlacing({ file, at }) },
      ...(pages.length > 0
        ? [{ label: t('files.replace'), icon: Replace, onSelect: () => replace(file, pages) }]
        : [
            { separator: true as const },
            { label: t('files.delete'), icon: Trash2, danger: true, onSelect: () => void deleteFile(file) },
          ]),
    ];
  };
  const replace = (file: FileMeta, pages: PageMeta[]) =>
    openDialog({
      kind: 'files',
      title: t('files.replaceTitle', { name: file.name }),
      pictures: fileKind(file) === 'pictures',
      without: file.id,
      pageId: pages[0]?.id ?? null,
      onPick: ([next]) => next && replaceEverywhere(file, next),
    });
  const pagesFor = useMemo(
    () => (placing ? pageOptions(getState().pages, (page) => takesFiles(page.id)) : []),
    [placing],
  );
  const closePlacing = useCallback(() => setPlacing(null), []);

  return (
    <div ref={view} className={`view files-view${over ? ' is-over' : ''}`}>
      <TopBar>
        <span className="topbar-title">{t('files.title')}</span>
      </TopBar>
      <div className="page-scroll">
        <div className="collection">
          <header className="collection-header">
            <h1>{t('files.title')}</h1>
            <p className="muted">{t('files.subtitle')}</p>
            <div className="collection-bar">
              <label className="search-field">
                <Search size={18} strokeWidth={1.75} />
                <input
                  type="search"
                  placeholder={t('files.search')}
                  aria-label={t('files.search')}
                  value={query}
                  spellCheck={false}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => event.key === 'Escape' && setQuery('')}
                />
              </label>
              <button
                type="button"
                className="button primary"
                disabled={adding !== null}
                onClick={() => void pickFiles('', true).then(add)}
              >
                <Upload size={15} />
                {/* a handful is there before a number could be read */}
                {adding && adding.all > 8 ? t('files.adding', adding) : t('files.addFiles')}
              </button>
            </div>
            <div className="files-tools">
              <FileKinds value={kind} onChange={setKind} />
              <div className="segmented has-icons" role="radiogroup" aria-label={t('files.layout')}>
                {FILES_LAYOUTS.map((layout) => {
                  const [Icon, label] = LAYOUTS[layout];
                  return (
                    <button
                      key={layout}
                      type="button"
                      role="radio"
                      aria-checked={filesLayout === layout}
                      aria-label={t(label)}
                      title={t(label)}
                      className={filesLayout === layout ? 'is-active' : ''}
                      onClick={() => setPreferences({ filesLayout: layout })}
                    >
                      <Icon size={15} />
                    </button>
                  );
                })}
              </div>
            </div>
          </header>
          {files !== null && found.length === 0 ? (
            <div className="empty-state compact">
              <Paperclip size={24} strokeWidth={1.5} />
              <p>{t(files.length > 0 ? 'files.noMatch' : 'files.emptyAdd')}</p>
            </div>
          ) : (
            <ul className={`file-grid is-${filesLayout}`}>
              {shown.map((file) => (
                <FileCard
                  key={file.id}
                  file={file}
                  pages={uses.get(file.id) ?? []}
                  onShow={() => preview(file)}
                  onDelete={() => void deleteFile(file)}
                  onMenu={(event) =>
                    showContextMenu(
                      event,
                      t('database.fileOptions', { name: file.name }),
                      entries(file, pointerPlace(event)),
                    )
                  }
                />
              ))}
            </ul>
          )}
          {more}
        </div>
      </div>
      {placing && (
        <SearchPicker
          anchor={placing.at}
          label={t('files.addToPage')}
          placeholder={t('dialogs.move.placeholder')}
          value=""
          options={pagesFor}
          onPick={(id) => void putFilesOn(id, [placing.file])}
          onClose={closePlacing}
        />
      )}
    </div>
  );
}

function FileCard({
  file,
  pages,
  onShow,
  onDelete,
  onMenu,
}: {
  file: FileMeta;
  pages: PageMeta[];
  onShow: () => void;
  onDelete: () => void;
  onMenu: (event: MenuClick) => void;
}) {
  const { t, tp } = useTranslation();
  const vault = desktop?.vault;
  const open = (page: PageMeta) => openPage(page.id, null, `file:${file.id}`);
  return (
    <li
      className="file-card"
      draggable
      onDragStart={(event) => dragFiles(event.dataTransfer, [file])}
      onContextMenu={(event) => {
        // the name of a page has that page's menu
        if (!(event.target as Element).closest('[data-page-id]')) onMenu(event);
      }}
    >
      <button
        type="button"
        className="file-card-preview"
        aria-label={t('database.previewFileAria', { name: file.name })}
        onClick={onShow}
      >
        <FileFace file={file} />
      </button>
      <div className="file-card-body">
        <span className="file-card-name" title={file.name}>
          {file.name}
        </span>
        <span className="file-card-info muted small">{fileInfo(file)}</span>
        <span className="file-card-pages">
          {pages.length === 0 && <span className="muted small">{t('files.notUsed')}</span>}
          {pages.slice(0, NAMED).map((page) => (
            <button
              key={page.id}
              type="button"
              className="link-button small"
              data-page-id={page.id}
              onClick={() => open(page)}
            >
              {displayTitle(page)}
            </button>
          ))}
          {pages.length > NAMED && (
            <button
              type="button"
              className="link-button small"
              aria-label={tp('files.morePages', pages.length - NAMED)}
              title={tp('files.morePages', pages.length - NAMED)}
              onClick={(event) =>
                showContextMenu(
                  under(event.currentTarget),
                  file.name,
                  pages.map((page) => ({ label: displayTitle(page), onSelect: () => open(page) })),
                )
              }
            >
              +{pages.length - NAMED}
            </button>
          )}
        </span>
      </div>
      <div className="file-card-actions">
        {vault && (
          <>
            <button
              type="button"
              className="icon-button small"
              aria-label={t('editor.openInDefaultApp')}
              title={t('editor.openInDefaultApp')}
              onClick={() => openStoredFile(file.id)}
            >
              <ExternalLink size={14} />
            </button>
            <button
              type="button"
              className="icon-button small"
              aria-label={t('pageMenu.showInFolder')}
              title={t('pageMenu.showInFolder')}
              onClick={() => void vault.reveal(file.id)}
            >
              <FolderOpen size={14} />
            </button>
          </>
        )}
        {/* a file no page uses can be deleted right here */}
        {pages.length === 0 && (
          <button
            type="button"
            className="icon-button small"
            aria-label={t('files.delete')}
            title={t('files.delete')}
            onClick={onDelete}
          >
            <Trash2 size={14} />
          </button>
        )}
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.fileOptions', { name: file.name })}
          title={t('database.fileOptions', { name: file.name })}
          aria-haspopup="menu"
          onClick={(event) => onMenu(under(event.currentTarget))}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
    </li>
  );
}
