// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { FolderOpen, Vault } from 'lucide-react';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { vaultIcon } from '../platform/vault';
import { Menu } from './Menu';
import type { MenuEntry } from './Menu';

describe('Menu', () => {
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    document.body.innerHTML = '';
  });

  const render = async (entries: MenuEntry[]) => {
    const anchor = document.createElement('button');
    const host = document.createElement('div');
    document.body.append(anchor, host);
    root = createRoot(host);
    await act(async () => {
      root?.render(createElement(Menu, { anchor, entries, label: 'Vaults', onClose: () => undefined }));
    });
    return [...document.querySelectorAll<HTMLElement>('.menu-item')];
  };

  // the vault menu lists each vault with its own icon or a plain one, so its name starts where the names of
  // the rows below it do
  it('shows an emoji or an icon in the same cell before every label', async () => {
    const rows = await render([
      { heading: 'Vaults' },
      { label: 'Work', icon: Vault, emoji: vaultIcon(' 🌿 '), checked: true, onSelect: () => undefined },
      { label: 'Notes', icon: Vault, emoji: vaultIcon(null), onSelect: () => undefined },
      { label: 'Plain', icon: Vault, emoji: 'icon:folder:fill:blue', onSelect: () => undefined },
      { separator: true },
      { label: 'Open another folder', icon: FolderOpen, onSelect: () => undefined },
      { label: 'Nothing', onSelect: () => undefined },
    ]);
    expect(rows.map((row) => row.querySelector('.menu-label')?.textContent)).toEqual([
      'Work',
      'Notes',
      'Plain',
      'Open another folder',
      'Nothing',
    ]);
    for (const row of rows) expect(row.firstElementChild?.className).toBe('menu-icon');
    const cell = (index: number) => rows[index]!.querySelector('.menu-icon')!;
    expect(cell(0).querySelector('img.emoji-img')?.getAttribute('alt')).toBe('🌿');
    expect(cell(0).querySelector('svg')).toBeNull();
    expect(cell(1).querySelector('svg.lucide-vault')).not.toBeNull();
    expect(cell(2).querySelector('svg.flat-icon.is-filled')).not.toBeNull();
    expect(cell(3).querySelector('svg.lucide-folder-open')).not.toBeNull();
    // a row with no icon keeps the cell empty, so its label still lines up
    expect(cell(4).childElementCount).toBe(0);
  });
});

describe('vaultIcon', () => {
  it('keeps emoji and flat icons and leaves out a picture kept in one vault', () => {
    expect(vaultIcon('🌿')).toBe('🌿');
    expect(vaultIcon(' icon:briefcase ')).toBe('icon:briefcase');
    expect(vaultIcon('emoji:party_cat')).toBeNull();
    expect(vaultIcon('  ')).toBeNull();
    expect(vaultIcon(undefined)).toBeNull();
    expect(vaultIcon(null)).toBeNull();
  });
});
