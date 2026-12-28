// the picture a value of a base stands for: a file of the vault, an address on the web, or only a colour
import { isPicture } from '../cards';
import { isFile, isImage, isLink, isUrl } from './values';
import type { Value } from './values';
import type { Vault } from './vault';

export type Picture = { path: string } | { url: string } | { colour: string };

const COLOUR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d.,%\s/]+\))$/i;

export function pictureOf(value: Value, vault: Vault): Picture | null {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pictureOf(item, vault);
      if (found) return found;
    }
    return null;
  }
  if (isImage(value)) return pictureOf(value.image, vault);
  if (isUrl(value)) return fromWeb(value.url);
  if (typeof value === 'string') {
    const text = value.trim();
    if (COLOUR.test(text)) return { colour: text };
    const embed = /^!\[[^\]]*\]\(<?([^()<>]+)>?\)$/.exec(text)?.[1];
    return fromWeb(embed ?? text) ?? inVault(embed ?? text, vault);
  }
  return isLink(value) || isFile(value) ? inVault(value, vault) : null;
}

const fromWeb = (address: string): Picture | null =>
  /^https:\/\/\S+$/i.test(address) ? { url: address } : null;

function inVault(value: Value, vault: Vault): Picture | null {
  const entry = vault.meant(value);
  if (entry) return !entry.page && isPicture(entry.path) ? { path: entry.path } : null;
  // the other files of the vault are listed a moment after its pages, a path is right before that too
  return typeof value === 'string' && value.includes('/') && isPicture(value) ? { path: value } : null;
}
