import type { VaultScan } from '../../core/vault/load';
import { encodePathForUrl } from '../../core/vault/paths';
import type { VaultOp, VaultOpResult } from '../../core/vault/plan';
import type { VaultBridge, VaultChange } from '../../storage/vaultBridge';
import { useEffect, useState } from 'react';
import { CUSTOM_PREFIX } from '../customEmoji';
import { desktop, nativeFileUrl } from './desktop';
import type { DesktopVaultApi } from './desktop';

// the vault as the desktop shell exposes it, every call goes through the shell's path checks
export function desktopVaultBridge(api: DesktopVaultApi, root: string): VaultBridge {
  return {
    root,
    scan: async () => (await api.scan()) as VaultScan,
    apply: async (ops: VaultOp[]) => (await api.apply(ops)) as VaultOpResult[],
    readText: (path) => api.readText(path),
    readBytes: async (path) => {
      const bytes = await api.readBytes(path);
      return bytes ? (bytes.slice().buffer as ArrayBuffer) : null;
    },
    createFile: (path, data) => api.createFile(path, data),
    ...(api.replaceFile
      ? { replaceFile: (path: string, data: ArrayBuffer) => api.replaceFile!(path, data) }
      : {}),
    exists: (path) => api.exists(path),
    listFiles: (dir) => api.list(dir),
    onChange: (listener) => api.onChanges((changes) => listener(changes as VaultChange[])),
    fileUrl: (path) => nativeFileUrl('vault', encodePathForUrl(path)),
  };
}

export function vaultName(root: string): string {
  return root.split(/[\\/]/).filter(Boolean).pop() ?? root;
}

// sent when the open vault is given a new name or icon, so the sidebar shows it straight away
export const VAULT_RENAMED = 'morrow:vault-renamed';

// the icon a vault shows, an emoji or a flat icon. a picture of a vault's own is kept inside that vault, so the
// vault menu could not show it while another vault is open, and morrow's own icon is shown instead
export function vaultIcon(icon: string | null | undefined): string | null {
  const shown = icon?.trim();
  return shown && !shown.startsWith(CUSTOM_PREFIX) ? shown : null;
}

export interface VaultLook {
  name: string;
  icon: string | null;
}

// the name and icon a vault shows: the ones it was given, kept in the vault, or else its folder's name and
// no icon of its own
export function useVaultLook(root: string | null): VaultLook {
  const [given, setGiven] = useState<{ root: string; name: string; icon: string | null } | null>(null);
  useEffect(() => {
    if (!root) return;
    let live = true;
    const load = () =>
      void desktop?.vault
        ?.state()
        .then((vaults) => {
          const item = vaults.recent.find((vault) => vault.path === root);
          if (live) setGiven(item ? { root, name: item.name, icon: vaultIcon(item.icon) } : null);
        })
        .catch(() => undefined);
    load();
    window.addEventListener(VAULT_RENAMED, load);
    return () => {
      live = false;
      window.removeEventListener(VAULT_RENAMED, load);
    };
  }, [root]);
  if (given && given.root === root) return { name: given.name, icon: given.icon };
  return { name: root ? vaultName(root) : '', icon: null };
}

export function useVaultName(root: string | null): string {
  return useVaultLook(root).name;
}
