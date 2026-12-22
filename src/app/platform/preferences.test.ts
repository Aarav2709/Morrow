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
