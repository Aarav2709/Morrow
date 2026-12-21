import { useEffect, useRef, useState } from 'react';
import { safeFileName } from '../../core/vault/paths';
import { useTranslation } from '../i18n';
import { canOpenFolders, desktop } from '../platform/desktop';
import { chooseFolder, createVault } from '../vaults';
import { Dialog } from './primitives';

// a folder inside another, written with the slashes that computer uses
export function pathInside(parent: string, name: string): string {
  const slash = parent.includes('\\') ? '\\' : '/';
  return parent.endsWith(slash) ? `${parent}${name}` : `${parent}${slash}${name}`;
}

// a new vault gets its name and its place before anything is made on the disk
export function NewVaultDialog({
  suggested = '',
  copyLegacy = false,
  onClose,
}: {
  suggested?: string;
  copyLegacy?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(suggested);
  const [parent, setParent] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.select();
    void desktop?.vault?.newPlace().then(setParent, () => undefined);
  }, []);

  const place = picked ?? parent;
  const folder = name.trim() ? safeFileName(name) : '';
  const submit = async () => {
    if (!folder || busy) return;
    setBusy(true);
    const problem = await createVault(folder, picked, { copyLegacy });
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  };
  const choose = async () => {
    const dir = await chooseFolder(place ?? undefined);
    if (!dir) return;
    setPicked(dir);
    setError(null);
  };

  return (
    <Dialog
      title={t('newVault.title')}
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!folder || busy}
            onClick={() => void submit()}
          >
            {busy ? t('newVault.creating') : t('newVault.create')}
          </button>
        </>
      }
    >
      <form
        className="new-vault"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('newVault.name')}</span>
          <input
            ref={input}
            className="text-input"
            data-autofocus
            maxLength={60}
            placeholder={t('newVault.namePlaceholder')}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        </label>
        <div className="field">
          <span>{t('newVault.folder')}</span>
          <div className="new-vault-place">
            <span className="new-vault-path">
              {place ? pathInside(place, folder || '…') : t('newVault.documents')}
            </span>
            {canOpenFolders && (
              <button type="button" className="button small" onClick={() => void choose()}>
                {t('newVault.choose')}
              </button>
            )}
          </div>
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
