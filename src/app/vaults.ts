import { commitEditors } from './editor/commits';
import { COPY_LEGACY_KEY } from './legacy';
import { desktop } from './platform/desktop';
import { startPreferences } from './platform/preferences';
import { startWithVault } from './platform/vaultStorage';
import { placeLeftIn } from './tabs';
import { t } from './i18n';
import { toast } from './ui';
import { getSession } from './workspace';

// the window starts over in a vault just picked, with that vault's own settings and tabs, where its open tab
// was left. the address of a page in the vault it leaves means nothing there
export async function restartIn(dir: string): Promise<void> {
  const opening = (await desktop?.vault?.state().catch(() => null))?.current ?? dir;
  startPreferences(opening);
  startWithVault(opening);
  history.replaceState(null, '', placeLeftIn(opening) ?? '#/');
  window.location.reload();
}

// opens another folder: pending edits are saved, then the window starts over with the new vault
export async function switchVault(dir: string, options: { copyLegacy?: boolean } = {}): Promise<boolean> {
  const vault = desktop?.vault;
  if (!vault) return false;
  try {
    commitEditors();
    await getSession().flush();
  } catch {
    // no workspace is open yet when choosing the first vault
  }
  const result = await vault.select(dir);
  if (!result.ok) {
    toast(result.error ?? t('toasts.folderCouldNotOpen'), { tone: 'error' });
    return false;
  }
  if (options.copyLegacy) sessionStorage.setItem(COPY_LEGACY_KEY, '1');
  await restartIn(dir);
  return true;
}

// asks for a folder. a phone first asks to be allowed to read files outside the app, and says so when it is not
export async function chooseFolder(start?: string): Promise<string | null> {
  try {
    return (await desktop?.vault?.choose(start)) ?? null;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), { tone: 'error', durationMs: 8000 });
    return null;
  }
}

export async function chooseVaultFolder(options: { copyLegacy?: boolean } = {}): Promise<void> {
  const dir = await chooseFolder();
  if (dir) await switchVault(dir, options);
}

// makes a vault with this name in the folder given, or where new vaults go, and opens it. gives back what
// went wrong, for the dialog that asked for the name
export async function createVault(
  name: string,
  parent: string | null,
  options: { copyLegacy?: boolean } = {},
): Promise<string | null> {
  const vault = desktop?.vault;
  if (!vault) return null;
  let dir: string;
  try {
    dir = await vault.create(name, parent);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return reason === 'exists'
      ? t('newVault.taken', { name })
      : t('toasts.folderCouldNotCreate', { error: reason });
  }
  await switchVault(dir, options);
  return null;
}
