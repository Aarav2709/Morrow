import {
  Check,
  Cloud,
  FolderOpen,
  FolderPlus,
  Laptop,
  Link2,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { commitEditors } from '../editor/commits';
import { useTranslation } from '../i18n';
import { copyText, desktop, isMobile } from '../platform/desktop';
import type { CloudFolder, SyncStatus } from '../platform/desktop';
import { copyVaultFrom, noteSyncProblem, syncDiagnostics, syncWith } from '../sync';
import { switchVault } from '../vaults';
import { getSession } from '../workspace';
import { closeDialog, confirmAction, openDialog, toast } from '../ui';
import { Dialog, relativeTime, Switch } from './primitives';
import { SettingRow, SettingsGroup } from './SettingsRows';
import { Menu } from './Menu';

function useSyncStatus(poll = 3000): [SyncStatus | null, () => void] {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const refresh = useCallback(() => {
    void desktop?.sync
      ?.status()
      .then(setStatus)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, poll);
    const stop = desktop?.sync?.onEvent(() => refresh());
    return () => {
      clearInterval(timer);
      stop?.();
    };
  }, [refresh, poll]);
  return [status, refresh];
}

// keeps this vault the same on your own computers on the same network, with no server in between
// the vault's .morrowignore, made with a note on how to write it the first time, and shown
const IGNORE_TEMPLATE = `# Files sync between your computers leaves alone, one pattern a line, the way a .gitignore is written.
# *.blend         every file ending in .blend, in any folder
# renders/        every folder called renders, with what is in it
# /exports/*.mp4  videos in the exports folder at the top of the vault
# !keep.blend     takes a file back that a line above left out
`;

async function openIgnoreFile(): Promise<void> {
  const vault = desktop?.vault;
  if (!vault) return;
  if (!(await vault.exists('.morrowignore').catch(() => false)))
    await vault.apply([{ op: 'write', path: '.morrowignore', text: IGNORE_TEMPLATE }]).catch(() => undefined);
  await vault.reveal('.morrowignore');
}

export function NetworkSettings() {
  const { t, tp } = useTranslation();
  const [status, refresh] = useSyncStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [copyMenu, setCopyMenu] = useState<{ peerId: string; anchor: HTMLElement } | null>(null);
  if (!desktop?.sync || !status) return null;

  const syncNow = async (peerId: string, peerName: string) => {
    setBusy(peerId);
    const result = await syncWith(peerId);
    setBusy(null);
    refresh();
    if (result.ok)
      toast(
        result.received === 0
          ? t('settings.sync.upToDate', { name: peerName })
          : tp('settings.sync.receivedChanges', result.received, { name: peerName }),
      );
    else {
      noteSyncProblem(`Syncing with ${peerName} failed: ${result.error ?? 'no answer'}`);
      toast(result.error ?? t('settings.sync.syncFailed'), { tone: 'error', durationMs: 10_000 });
    }
  };

  // a phone asks where the copy goes: a new vault in its documents folder, or a folder picked there
  const copyTo = async (peerId: string, pick: boolean) => {
    const dir = pick ? await desktop?.vault?.choose() : await desktop?.vault?.createDefault();
    if (!dir) return;
    const result = await copyVaultFrom(peerId, dir);
    if (!result.ok) toast(result.error ?? t('settings.sync.vaultCopyFailed'), { tone: 'error' });
  };
  const copyHere = async (peerId: string, anchor: HTMLElement) => {
    if (isMobile) setCopyMenu({ peerId, anchor });
    else await copyTo(peerId, true);
  };

  return (
    <SettingsGroup title={t('settings.sync.networkTitle')} help={t('settings.sync.networkHelp')}>
      <SettingRow label={t('settings.sync.networkSync')} help={t('settings.sync.networkSyncHelp')}>
        <Switch
          label={t('settings.sync.networkSync')}
          checked={status.enabled}
          onChange={(enabled) => void desktop?.sync?.enable(enabled).then(refresh)}
        />
      </SettingRow>
      <SettingRow label={t('settings.sync.computerName')}>
        <input
          className="text-input small settings-input"
          aria-label={t('settings.sync.computerNameAria')}
          value={name ?? status.name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => {
            if (name !== null && name.trim()) void desktop?.sync?.setName(name).then(refresh);
            setName(null);
          }}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
      </SettingRow>
      {status.peers.map((peer) => (
        <SettingRow
          key={peer.id}
          label={
            <span className="settings-peer">
              <Laptop size={14} /> {peer.name}
            </span>
          }
          help={
            <>
              {`${peer.online ? t('settings.sync.onNetwork') : t('settings.sync.notSeenLately')}, ${
                peer.lastSync
                  ? t('settings.sync.synced', { time: relativeTime(peer.lastSync) })
                  : t('settings.sync.neverSynced')
              }`}
              {peer.seen && versionWarning(t, status.version, peer.name, peer.version) && (
                <span className="settings-warning">
                  <TriangleAlert size={13} /> {versionWarning(t, status.version, peer.name, peer.version)}
                </span>
              )}
            </>
          }
        >
          <button
            type="button"
            className="button small"
            disabled={!peer.reachable || !status.enabled || busy !== null}
            onClick={() => void syncNow(peer.id, peer.name)}
          >
            <RefreshCw size={13} className={busy === peer.id ? 'spin' : ''} /> {t('settings.sync.syncNow')}
          </button>
          <button
            type="button"
            className="button small"
            disabled={!peer.reachable || !status.enabled}
            title={t('settings.sync.copyVaultTitle')}
            onClick={(event) => void copyHere(peer.id, event.currentTarget)}
          >
            {t('settings.sync.copyVault')}
          </button>
          <button
            type="button"
            className="icon-button small"
            aria-label={t('settings.sync.forgetComputer', { name: peer.name })}
            title={t('settings.sync.forgetTitle')}
            onClick={() => void desktop?.sync?.forget(peer.id).then(refresh)}
          >
            <Trash2 size={14} />
          </button>
        </SettingRow>
      ))}
      <SettingRow label={t('settings.sync.ignore')} help={t('settings.sync.ignoreHelp')}>
        <button type="button" className="button small" onClick={() => void openIgnoreFile()}>
          {t('settings.sync.ignoreButton')}
        </button>
      </SettingRow>
      <SettingRow label={t('settings.sync.diagnostics')} help={t('settings.sync.diagnosticsHelp')}>
        <button
          type="button"
          className="button small"
          onClick={() =>
            void syncDiagnostics()
              .then((text) => copyText(text))
              .then((copied) =>
                copied
                  ? toast(t('settings.sync.diagnosticsCopied'))
                  : toast(t('editor.couldNotCopy'), { tone: 'error' }),
              )
          }
        >
          {t('settings.sync.copyDiagnostics')}
        </button>
      </SettingRow>
      <SettingRow label={t('settings.sync.addComputer')} help={t('settings.sync.addComputerHelp')}>
        <button type="button" className="button small" onClick={() => openDialog({ kind: 'pair' })}>
          <Link2 size={13} /> {t('settings.sync.pairButton')}
        </button>
      </SettingRow>
      {copyMenu && (
        <Menu
          anchor={copyMenu.anchor}
          label={t('settings.sync.copyVault')}
          onClose={() => setCopyMenu(null)}
          entries={[
            {
              label: t('settings.sync.copyToDocuments'),
              icon: FolderPlus,
              onSelect: () => void copyTo(copyMenu.peerId, false),
            },
            {
              label: t('settings.sync.copyToPicked'),
              icon: FolderOpen,
              onSelect: () => void copyTo(copyMenu.peerId, true),
            },
          ]}
        />
      )}
    </SettingsGroup>
  );
}

// a vault is a plain folder, so dropbox, icloud, google drive, onedrive or syncthing can carry it between
// computers. morrow only finds their folders and copies the vault in, their own apps do the syncing
export function CloudSettings() {
  return isMobile ? null : <CloudFolders />;
}

function CloudFolders() {
  const { t } = useTranslation();
  const [cloud, setCloud] = useState<{ folders: CloudFolder[]; inside: CloudFolder | null } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void desktop?.vault
      ?.cloud()
      .then(setCloud)
      .catch(() => undefined);
  }, []);
  if (!desktop?.vault || !cloud) return null;

  const copyInto = (dir: string | null | undefined, where?: string) => {
    if (!dir) return;
    const dest = where ?? t('settings.sync.thatFolder');
    confirmAction({
      title: t('settings.sync.moveConfirmTitle', { where: dest }),
      body: t('settings.sync.moveConfirmBody', { dir }),
      confirmLabel: t('settings.sync.copyAndOpenButton'),
      onConfirm: () => void copyAndOpen(dir),
    });
  };
  const copyAndOpen = async (dir: string) => {
    setBusy(true);
    try {
      commitEditors();
      await getSession().flush();
      const result = await desktop!.vault!.copyInto(dir);
      if (result.ok && result.path) await switchVault(result.path);
      else toast(result.error ?? t('settings.sync.vaultCopyFailed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup title={t('settings.sync.cloudTitle')} help={t('settings.sync.cloudHelp')}>
      {cloud.inside ? (
        <SettingRow
          label={
            <span className="settings-peer">
              <Check size={14} className="settings-ok" />{' '}
              {t('settings.sync.syncingThrough', { provider: cloud.inside.provider })}
            </span>
          }
          help={t('settings.sync.openSameFolder')}
        />
      ) : (
        cloud.folders.map((folder) => (
          <SettingRow
            key={folder.path}
            label={
              <span className="settings-peer">
                <Cloud size={14} /> {folder.provider}
              </span>
            }
            help={<span className="settings-path">{folder.path}</span>}
          >
            <button
              type="button"
              className="button small"
              disabled={busy}
              onClick={() => copyInto(folder.path, folder.provider)}
            >
              {t('settings.sync.moveVaultHere')}
            </button>
          </SettingRow>
        ))
      )}
      {!cloud.inside && (
        <SettingRow
          label={cloud.folders.length ? t('settings.sync.anotherFolder') : t('settings.sync.syncedFolder')}
          help={
            cloud.folders.length ? t('settings.sync.anotherFolderHelp') : t('settings.sync.syncedFolderHelp')
          }
        >
          <button
            type="button"
            className="button small"
            disabled={busy}
            onClick={() => void desktop?.vault?.choose().then((dir) => copyInto(dir))}
          >
            {t('settings.sync.chooseFolder')}
          </button>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

// an address typed by hand, with the port after a colon when the other computer shows one
function typedTarget(text: string): { address: string; port?: number } | null {
  const typed = text
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!typed) return null;
  const match = /^(.*):(\d{1,5})$/.exec(typed);
  const host = match?.[1];
  if (match && host && !host.includes(':')) return { address: host, port: Number(match[2]) };
  return { address: typed };
}

// two computers on different versions of morrow may not sync, so the person is told before they wonder why
function versionWarning(
  t: ReturnType<typeof useTranslation>['t'],
  mine: string | undefined,
  name: string,
  theirs: string | null | undefined,
): string | null {
  if (!mine || theirs === mine) return null;
  return theirs
    ? t('settings.sync.versionMismatch', { name, theirs, mine })
    : t('settings.sync.versionOlder', { name, mine });
}

export function PairDialog() {
  const { t } = useTranslation();
  const [status] = useSyncStatus(1500);
  const [code, setCode] = useState<string | null>(null);
  const [entered, setEntered] = useState('');
  const [target, setTarget] = useState<{ id?: string; address: string; port?: number } | null>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void desktop?.sync?.startPairing().then(setCode);
    return () => void desktop?.sync?.stopPairing();
  }, []);

  useEffect(() => {
    const stop = desktop?.sync?.onEvent((event) => {
      if (event.type === 'paired') closeDialog();
    });
    return () => stop?.();
  }, []);

  const pair = async () => {
    const chosen = target ?? typedTarget(address);
    if (!chosen || !entered.trim()) return;
    setBusy(true);
    setError(null);
    const result = await desktop?.sync?.pair(chosen, entered);
    setBusy(false);
    if (result?.ok) {
      toast(t('toasts.pairedWithTurnSync', { name: result.name ?? '' }));
      closeDialog();
    } else {
      setError(result?.error ?? 'Pairing failed.');
      noteSyncProblem(
        `Pairing with ${chosen.address}:${chosen.port ?? ''} failed: ${result?.error ?? 'no answer'}`,
      );
    }
  };

  return (
    <Dialog title={t('pairing.pairAComputer')} onClose={closeDialog}>
      <div className="pair-columns">
        <section>
          <h4>{t('pairing.enterThisCode')}</h4>
          <p className="pair-code" aria-label={t('pairing.pairingCode')}>
            {code ?? '…'}
          </p>
          <p className="muted small">{t('pairing.howTo')}</p>
          {status?.addresses && status.addresses.length > 0 && (
            <p className="muted small pair-address">
              {t('pairing.thisAddress')}{' '}
              <code>
                {status.addresses
                  .map((item) => (status.port && status.port !== 47610 ? `${item}:${status.port}` : item))
                  .join(', ')}
              </code>
            </p>
          )}
        </section>
        <section>
          <h4>{t('pairing.orPairWithCode')}</h4>
          {status && status.waiting.length > 0 ? (
            <ul className="pair-waiting">
              {status.waiting.map((item) => (
                <li key={item.id}>
                  <label className="checkbox-row">
                    <input
                      type="radio"
                      name="pair-target"
                      checked={target?.id === item.id}
                      onChange={() => setTarget({ id: item.id, address: item.address, port: item.port })}
                    />
                    {item.name}
                  </label>
                  {versionWarning(t, status.version, item.name, item.version) && (
                    <p className="settings-warning">
                      <TriangleAlert size={13} /> {versionWarning(t, status.version, item.name, item.version)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">{t('pairing.looking')}</p>
          )}
          {!target && (
            <input
              className="text-input small"
              placeholder={t('pairing.addressPlaceholder')}
              aria-label={t('pairing.addressAria')}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          )}
          <input
            className="text-input"
            placeholder="XXXX-XXXX-XXXX-XXXX"
            aria-label={t('pairing.codeAria')}
            value={entered}
            onChange={(event) => setEntered(event.target.value.toUpperCase())}
            onKeyDown={(event) => event.key === 'Enter' && void pair()}
          />
          {error && <p className="field-error">{error}</p>}
          <button
            type="button"
            className="button primary"
            disabled={busy || !entered.trim() || (!target && !address.trim())}
            onClick={() => void pair()}
          >
            {busy ? t('pairing.pairing') : t('settings.sync.pairButton')}
          </button>
        </section>
      </div>
    </Dialog>
  );
}
