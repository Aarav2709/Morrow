// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateInfo } from './platform/desktop';
import { setPreferences } from './platform/preferences';
import { getUi, setUi } from './ui';
import { startUpdateChecks } from './updates';

const { update, install } = vi.hoisted(() => ({
  update: { version: '9.0.0', notes: '', url: 'https://example.com', installable: true },
  install: vi.fn(),
}));
vi.mock('./editor/EditorMenus', () => ({ openHref: () => {} }));
vi.mock('./platform/desktop', () => ({
  desktop: {
    updates: {
      check: async () => ({ ok: true, update: update as UpdateInfo }),
      install,
      onProgress: () => () => {},
    },
  },
}));

describe('a new version offered in a notice', () => {
  let stop = () => {};
  beforeEach(async () => {
    vi.useFakeTimers();
    setPreferences({ checkUpdates: true });
    setUi({ toasts: [] });
    stop = startUpdateChecks();
    await vi.advanceTimersByTimeAsync(15_000);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('says so when it could not be installed', async () => {
    install.mockResolvedValue({ ok: false, error: 'The virus protection stopped it.' });
    const [offer] = getUi().toasts;
    expect(offer?.message).toContain('9.0.0');
    offer!.action!.run();
    await vi.advanceTimersByTimeAsync(0);
    expect(getUi().toasts.at(-1)).toMatchObject({
      message: 'The virus protection stopped it.',
      tone: 'error',
    });
  });
});
