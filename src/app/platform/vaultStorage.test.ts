// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'C:/Notes/Home';
const B = 'C:/Notes/Work';

// each window starts by reading what was kept, so the modules are loaded again for each one
async function openWindow() {
  vi.resetModules();
  const preferences = await import('./preferences');
  const storage = await import('./vaultStorage');
  const tabs = await import('../tabs');
  return { ...preferences, ...storage, ...tabs };
}

describe('what each vault keeps for itself', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '';
  });

  it('keeps the theme, language and settings of one vault out of another', async () => {
    const first = await openWindow();
    first.openPreferences(A, [A]);
    first.setPreferences({ theme: 'dark', locale: 'es', startPage: 'home' });
    // the other vault starts from what was in use, and goes its own way after
    first.startPreferences(B);
    first.startWithVault(B);
    const second = await openWindow();
    second.openPreferences(B, [A, B]);
    expect(second.getPreferences()).toMatchObject({ theme: 'dark', locale: 'es', startPage: 'home' });
    second.setPreferences({ theme: 'light', locale: 'pt' });
    second.startPreferences(A);
    second.startWithVault(A);
    const third = await openWindow();
    // its own theme and language are there before the vault is even open
    expect(third.getPreferences()).toMatchObject({ theme: 'dark', locale: 'es' });
    third.openPreferences(A, [A, B]);
    expect(third.getPreferences()).toMatchObject({ theme: 'dark', locale: 'es', startPage: 'home' });
  });

  it('leaves what is about the pages of one vault behind when another starts from its settings', async () => {
    const window = await openWindow();
    window.openPreferences(A, [A]);
    window.setPreferences({ expanded: ['a page here'], pageWidths: { page: 'full' }, palette: 'nord' });
    window.startPreferences(B);
    window.openPreferences(B, [A, B]);
    expect(window.getPreferences()).toMatchObject({ expanded: [], pageWidths: {}, palette: 'nord' });
  });

  it('shares what is about morrow on the computer rather than a vault', async () => {
    const window = await openWindow();
    window.openPreferences(A, [A]);
    window.startPreferences(B);
    window.setPreferences({ onboarded: true, checkUpdates: true, theme: 'dark' });
    window.openPreferences(B, [A, B]);
    expect(window.getPreferences()).toMatchObject({ onboarded: true, checkUpdates: true, theme: 'system' });
  });

  it('still greets someone opening morrow for the first time', async () => {
    const first = await openWindow();
    first.startPreferences(A);
    first.startWithVault(A);
    const second = await openWindow();
    second.openPreferences(A, [A]);
    expect(second.getPreferences().onboarded).toBe(false);
  });

  it('gives every known vault the settings they shared before, and the tabs to the one that was open', async () => {
    localStorage.setItem('morrow.preferences', JSON.stringify({ theme: 'dark', expanded: ['x'] }));
    localStorage.setItem(
      'morrow.tabs',
      JSON.stringify({ tabs: [{ id: 't1', hash: '#/page/x', pinned: true }], active: 't1' }),
    );
    const window = await openWindow();
    window.openPreferences(A, [A, B]);
    expect(window.getPreferences()).toMatchObject({ theme: 'dark', expanded: ['x'], onboarded: true });
    window.setPreferences({ theme: 'light' });
    expect(window.placeLeftIn(A)).toBe('#/page/x');
    expect(window.placeLeftIn(B)).toBeNull();
    window.openPreferences(B, [A, B]);
    expect(window.getPreferences()).toMatchObject({ theme: 'dark', expanded: ['x'] });
  });

  it('keeps the tabs of each vault, pinned ones and their order too', async () => {
    const first = await openWindow();
    first.openPreferences(A, [A]);
    first.openTab('#/page/one');
    first.openTab('#/page/two');
    first.setTabPinned(first.getTabs().active, true);
    const order = first.getTabs().tabs.map((tab) => tab.hash);
    first.startWithVault(B);
    window.history.replaceState(null, '', first.placeLeftIn(B) ?? '#/');

    const second = await openWindow();
    second.openPreferences(B, [A, B]);
    expect(second.getTabs().tabs.map((tab) => tab.hash)).toEqual(['#/']);
    second.openTab('#/page/elsewhere');
    second.startWithVault(A);
    window.history.replaceState(null, '', second.placeLeftIn(A) ?? '#/');

    const third = await openWindow();
    third.openPreferences(A, [A, B]);
    expect(window.location.hash).toBe('#/page/two');
    expect(third.getTabs().tabs.map((tab) => tab.hash)).toEqual(order);
    expect(third.getTabs().tabs[0]).toMatchObject({ hash: '#/page/two', pinned: true });
  });

  it('writes what one vault saves on its way out under its own name', async () => {
    const window = await openWindow();
    window.openPreferences(A, [A]);
    window.startPreferences(B);
    window.startWithVault(B);
    window.setPreferences({ theme: 'dark' });
    const next = await openWindow();
    next.openPreferences(B, [A, B]);
    expect(next.getPreferences().theme).toBe('system');
  });
});
