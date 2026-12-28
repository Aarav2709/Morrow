// files to put somewhere: ones that are in the vault, or new ones, which are saved into it first
import { Check, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { FileId, FileMeta } from '../../core/model';
import { useTranslation } from '../i18n';
import { storeFiles } from '../platform/attachments';
import { isMobile } from '../platform/desktop';
import { pickFiles } from '../platform/files';
import type { FileRequest } from '../ui';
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
import { Dialog, useShowMore } from './primitives';

export function FilePicker({
  title,
  pictures = false,
  without,
  many = false,
  pageId,
  onPick,
  onClose,
}: FileRequest & { onClose: () => void }) {
  const { t, tp } = useTranslation();
  const files = useVaultFiles();
  const [kind, setKind] = useState<ShownFiles>(pictures ? 'pictures' : 'all');
  const [query, setQuery] = useState('');
  const uses = useFileUses(kind === 'unused');
  const [picked, setPicked] = useState<FileId[]>([]);
  const [adding, setAdding] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // new files take a moment to be saved, by then the popup may have been closed without any
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const offered = useMemo(
    () => matchingFiles(files ?? [], kind, query, uses).filter((file) => file.id !== without),
    [files, kind, query, uses, without],
  );
  const { shown, more } = useShowMore(offered, 60);

  const give = (chosen: FileMeta[]) => {
    if (chosen.length === 0) return;
    onClose();
    onPick(many ? chosen : chosen.slice(0, 1));
  };
  const add = async (added: File[]) => {
    const fitting = pictures ? added.filter((file) => file.type.startsWith('image/')) : added;
    if (fitting.length === 0) return;
    setAdding(true);
    const stored = await storeFiles(many ? fitting : fitting.slice(0, 1), pageId);
    if (!open.current) return;
    setAdding(false);
    give(stored);
  };
  const over = useFileDrop(shell, (added) => void add(added));

  const toggle = (id: FileId) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );
  // a click gives the file at once. with one ticked, or a key held down, it adds to the ones that are ticked
  const choose = (event: MouseEvent, file: FileMeta) => {
    if (many && (picked.length > 0 || event.ctrlKey || event.metaKey || event.shiftKey)) toggle(file.id);
    else give([file]);
  };
  const anyNew = many ? 'files.dropOrPick' : 'files.dropOrPickOne';
  // nothing is dropped on a phone
  const newOnes = isMobile ? (many ? 'files.fromDevice' : 'files.fromDeviceOne') : anyNew;
  const givePicked = () => give(picked.flatMap((id) => files?.find((file) => file.id === id) ?? []));

  // the arrows go from file to file, and up from the first row back to the search
  const onKeyDown = (event: KeyboardEvent) => {
    const cards = [...(shell.current?.querySelectorAll<HTMLElement>('.file-choice') ?? [])];
    if (event.target === search.current) {
      if (event.key === 'ArrowDown' && cards[0]) {
        event.preventDefault();
        cards[0].focus();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (picked.length > 0) givePicked();
        else if (query.trim() && shown[0]) give([shown[0]]);
      }
      return;
    }
    const at = cards.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const top = (card: HTMLElement) => card.getBoundingClientRect().top;
    const across = cards.filter((card) => top(card) === top(cards[0]!)).length;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[event.key];
    if (!step) return;
    event.preventDefault();
    if (at + step < 0) search.current?.focus();
    else cards[Math.min(at + step, cards.length - 1)]?.focus();
  };

  return (
    <Dialog
      title={title ?? t('files.title')}
      size="large"
      className="file-picker"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={`file-drop${over ? ' is-over' : ''}`}
            disabled={adding}
            onClick={() => void pickFiles(pictures ? 'image/*' : '', many).then(add)}
          >
            <Upload size={15} />
            {t(adding ? 'files.saving' : newOnes)}
          </button>
          {picked.length > 0 && (
            <button type="button" className="button primary" onClick={givePicked}>
              {tp('files.addPicked', picked.length)}
            </button>
          )}
        </>
      }
    >
      <div ref={shell} onKeyDown={onKeyDown}>
        <div className="file-picker-tools">
          <input
            ref={search}
            className="text-input"
            data-autofocus={isMobile ? undefined : true}
            placeholder={t('files.search')}
            aria-label={t('files.search')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {!pictures && <FileKinds value={kind} onChange={setKind} />}
        </div>
        {files !== null && offered.length === 0 && (
          <p className="muted file-picker-empty">{t(files.length > 0 ? 'files.noMatch' : 'files.empty')}</p>
        )}
        <ul className="file-grid is-small">
          {shown.map((file) => {
            const chosen = picked.includes(file.id);
            return (
              <li key={file.id} className={`file-card${chosen ? ' is-picked' : ''}`}>
                <button
                  type="button"
                  className="file-choice"
                  title={file.name}
                  {...(picked.length > 0 ? { 'aria-pressed': chosen } : {})}
                  onClick={(event) => choose(event, file)}
                >
                  <span className="file-card-preview">
                    <FileFace file={file} />
                  </span>
                  <span className="file-card-body">
                    <span className="file-card-name">{file.name}</span>
                    <span className="file-card-info muted small">{fileInfo(file)}</span>
                  </span>
                </button>
                {many && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={chosen}
                    aria-label={t('files.select', { name: file.name })}
                    title={t('files.select', { name: file.name })}
                    className="file-tick"
                    onClick={() => toggle(file.id)}
                  >
                    {chosen && <Check size={13} strokeWidth={3} />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {more}
      </div>
    </Dialog>
  );
}
