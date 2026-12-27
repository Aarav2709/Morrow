// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe('the links at the bottom of the sidebar', () => {
  it('gain notifications after the trash in an order saved before it existed, which can be hidden', async () => {
    localStorage.setItem(
      'morrow.preferences',
      JSON.stringify({
        sidebarOrder: ['settings', 'trash', 'archive', 'import'],
        hiddenModules: ['notifications'],
      }),
    );
    const { getPreferences, SIDEBAR_GROUPS } = await import('./preferences');
    const bottom = getPreferences().sidebarOrder.filter((item) =>
      (SIDEBAR_GROUPS.bottom as readonly string[]).includes(item),
    );
    expect(bottom).toEqual(['settings', 'trash', 'notifications', 'archive', 'import']);
    expect(getPreferences().hiddenModules).toEqual(['notifications']);
  });

  it('list notifications between the trash and settings at first', async () => {
    const { getPreferences } = await import('./preferences');
    expect(getPreferences().sidebarOrder.slice(-5)).toEqual([
      'import',
      'archive',
      'trash',
      'notifications',
      'settings',
    ]);
  });
});

describe('the colours of light and dark mode', () => {
  it('are the one theme picked for both before each had its own', async () => {
    localStorage.setItem('morrow.preferences', JSON.stringify({ palette: 'nord' }));
    const { getPreferences } = await import('./preferences');
    expect(getPreferences()).toMatchObject({ palette: 'nord', darkPalette: 'nord' });
  });

  it('change over with the mode', async () => {
    const { getPreferences, resolvedPalette, setPreferences } = await import('./preferences');
    setPreferences({ palette: 'paper', darkPalette: 'midnight', theme: 'light' });
    expect(resolvedPalette(getPreferences())).toBe('paper');
    setPreferences({ theme: 'dark' });
    expect(resolvedPalette(getPreferences())).toBe('midnight');
  });
});

describe('how tags look', () => {
  it('is soft until another style is picked', async () => {
    localStorage.setItem('morrow.preferences', JSON.stringify({ colorful: true, tagStyle: 'neon' }));
    const { getPreferences, setPreferences } = await import('./preferences');
    expect(getPreferences().tagStyle).toBe('soft');
    setPreferences({ tagStyle: 'outlined' });
    vi.resetModules();
    expect((await import('./preferences')).getPreferences().tagStyle).toBe('outlined');
  });
});

describe('what the sidebar shows', () => {
  it('can leave out any section, and shows its links with their names at first', async () => {
    const { getPreferences, setPreferences } = await import('./preferences');
    expect(getPreferences().sidebarIcons).toEqual({ top: false, bottom: false });
    setPreferences({ hiddenModules: ['pages', 'custom', 'favorites'] });
    vi.resetModules();
    const again = await import('./preferences');
    expect(again.getPreferences().hiddenModules.toSorted()).toEqual(['custom', 'favorites', 'pages']);
  });

  it('reads which rows are icons and nothing else in their place', async () => {
    localStorage.setItem(
      'morrow.preferences',
      JSON.stringify({ sidebarIcons: { top: true, bottom: 'yes', left: true } }),
    );
    const { getPreferences } = await import('./preferences');
    expect(getPreferences().sidebarIcons).toEqual({ top: true, bottom: false });
  });

  it('knows which group each item belongs to', async () => {
    const { sidebarGroupOf } = await import('./preferences');
    expect(
      ['search', 'assistant', 'custom', 'pages', 'import', 'settings'].map((item) =>
        sidebarGroupOf(item as Parameters<typeof sidebarGroupOf>[0]),
      ),
    ).toEqual(['top', 'top', 'sections', 'sections', 'bottom', 'bottom']);
  });
});
