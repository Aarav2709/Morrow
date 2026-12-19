// what this computer remembers for each vault on its own: its settings, its tabs and how its views were left.
// each is kept under the vault's folder, so nothing done in one vault shows up in another

// the vault open now, or the one open last while the window is still starting, so its theme and language are
// there from the first paint
export const OPEN_VAULT_KEY = 'morrow.vault';

function lastOpened(): string | null {
  try {
    return localStorage.getItem(OPEN_VAULT_KEY);
  } catch {
    return null;
  }
}

let root = lastOpened();

export function vaultKey(key: string, vault: string | null = root): string {
  return vault ? `${key}:${vault}` : key;
}

// the vault whose things are read and written from now on
export function openVaultStorage(vault: string): void {
  root = vault;
  startWithVault(vault);
}

// the vault the window starts with next. what the one still open saves on its way out stays its own
export function startWithVault(vault: string): void {
  try {
    localStorage.setItem(OPEN_VAULT_KEY, vault);
  } catch {
    // it is known once the vault opens
  }
}

// another window opened another vault, such as the main one while the quick capture box waits hidden
export function followOpenVault(): void {
  root = lastOpened();
}

// something kept for the open vault, or from before each vault had its own
export function vaultItem(key: string): string | null {
  return localStorage.getItem(vaultKey(key)) ?? localStorage.getItem(key);
}

export function setVaultItem(key: string, value: string): void {
  localStorage.setItem(vaultKey(key), value);
}

// before each vault had its own settings and tabs, one set was shared by them all. every vault known then
// starts from those settings, and the tabs stay with the one that was open, whose pages they show
export function splitSharedStorage(vaults: string[], open: string, settings: string, tabs: string): void {
  try {
    if (localStorage.getItem(OPEN_VAULT_KEY) !== null) return;
    const shared = localStorage.getItem(settings);
    if (shared)
      for (const vault of new Set([...vaults, open])) {
        const key = vaultKey(settings, vault);
        if (localStorage.getItem(key) === null) localStorage.setItem(key, shared);
      }
    const kept = localStorage.getItem(tabs);
    if (kept && localStorage.getItem(vaultKey(tabs, open)) === null)
      localStorage.setItem(vaultKey(tabs, open), kept);
    localStorage.removeItem(tabs);
  } catch {
    // without storage there is nothing shared to split
  }
}
