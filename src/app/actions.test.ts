// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type * as Desktop from './platform/desktop';

const toggleFullscreen = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('./platform/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof Desktop>()),
  desktop: { platform: 'win32', toggleFullscreen },
  isMac: false,
}));

const { ACTION_SHORTCUTS, allActions, runAction } = await import('./actions');
const { matchesShortcut } = await import('./keys');

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('full screen', () => {
  it('is on f11, which is listed with the other shortcuts', () => {
    const action = allActions().find((candidate) => candidate.id === 'view.fullscreen');
    expect(action?.shortcut).toBe('F11');
    expect(ACTION_SHORTCUTS.fullscreen).toBe('F11');
  });

  it('takes f11 alone, not with ctrl, alt or shift', () => {
    expect(matchesShortcut(key({ key: 'F11', code: 'F11' }), 'F11')).toBe(true);
    expect(matchesShortcut(key({ key: 'F11', code: 'F11', ctrlKey: true }), 'F11')).toBe(false);
    expect(matchesShortcut(key({ key: 'F11', code: 'F11', altKey: true }), 'F11')).toBe(false);
    expect(matchesShortcut(key({ key: 'F11', code: 'F11', shiftKey: true }), 'F11')).toBe(false);
    expect(matchesShortcut(key({ key: 'F1', code: 'F1' }), 'F11')).toBe(false);
  });

  it('turns the window full screen', () => {
    runAction('view.fullscreen');
    expect(toggleFullscreen).toHaveBeenCalledTimes(1);
  });
});
