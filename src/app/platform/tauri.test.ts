// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  fullscreen: false,
  setFullscreen: vi.fn(async (value: boolean) => {
    native.fullscreen = value;
  }),
  startDragging: vi.fn(async () => undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isFullscreen: async () => native.fullscreen,
    setFullscreen: native.setFullscreen,
    toggleMaximize: async () => undefined,
    minimize: async () => undefined,
    close: async () => undefined,
    startDragging: native.startDragging,
  }),
}));

const { tauriBridge } = await import('./tauri');

const bridgeOn = (platform: string) => {
  window.__TAURI_INTERNALS__ = {};
  window.__MORROW_INFO__ = { version: '', dataPath: '', platform, capturesWindow: false };
  return tauriBridge()!;
};

// the listeners one window sets up, apart from those of the windows set up before it
const listenersOn = (platform: string) => {
  const found: Record<string, EventListener[]> = {};
  const keep = (type: string, listener: EventListenerOrEventListenerObject) =>
    (found[type] ??= []).push(listener as EventListener);
  const onWindow = vi.spyOn(window, 'addEventListener').mockImplementation(keep);
  const onDocument = vi.spyOn(document, 'addEventListener').mockImplementation(keep);
  try {
    bridgeOn(platform);
  } finally {
    onWindow.mockRestore();
    onDocument.mockRestore();
  }
  return found;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('full screen', () => {
  beforeEach(() => {
    native.fullscreen = false;
    native.setFullscreen.mockClear();
    native.startDragging.mockClear();
    document.documentElement.removeAttribute('data-fullscreen');
  });

  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
    delete window.__MORROW_INFO__;
  });

  it('puts the window in full screen and takes it back out', async () => {
    const bridge = bridgeOn('win32');
    await bridge.toggleFullscreen!();
    expect(native.setFullscreen).toHaveBeenLastCalledWith(true);
    await bridge.toggleFullscreen!();
    expect(native.setFullscreen).toHaveBeenLastCalledWith(false);
  });

  it('is there on every computer and not on a phone', () => {
    for (const platform of ['win32', 'linux', 'darwin'])
      expect(bridgeOn(platform).toggleFullscreen).toBeTypeOf('function');
    for (const platform of ['android', 'ios']) expect(bridgeOn(platform).toggleFullscreen).toBeUndefined();
  });

  it('marks the page while the window is full screen, so its own buttons step aside', async () => {
    const bridge = bridgeOn('linux');
    await settle();
    expect(document.documentElement.hasAttribute('data-fullscreen')).toBe(false);
    await bridge.toggleFullscreen!();
    window.dispatchEvent(new Event('resize'));
    await settle();
    expect(document.documentElement.hasAttribute('data-fullscreen')).toBe(true);
    await bridge.toggleFullscreen!();
    window.dispatchEvent(new Event('resize'));
    await settle();
    expect(document.documentElement.hasAttribute('data-fullscreen')).toBe(false);
  });

  it('marks the page on a mac too, where the room kept for its own buttons goes', async () => {
    const listeners = listenersOn('darwin');
    native.fullscreen = true;
    listeners.resize?.forEach((listener) => listener(new Event('resize')));
    await settle();
    expect(document.documentElement.hasAttribute('data-fullscreen')).toBe(true);
  });

  it('does not watch for it on a phone', () => {
    expect(listenersOn('android').resize).toBeUndefined();
  });

  it('keeps a full screen window from being dragged by its bars', async () => {
    const listeners = listenersOn('win32');
    document.body.innerHTML = '<div class="tab-bar"></div>';
    const press = () =>
      listeners.mousedown?.forEach((listener) => {
        const event = new MouseEvent('mousedown', { button: 0, detail: 1 });
        Object.defineProperty(event, 'target', { value: document.querySelector('.tab-bar') });
        listener(event);
      });
    press();
    expect(native.startDragging).toHaveBeenCalledTimes(1);
    native.fullscreen = true;
    listeners.resize?.forEach((listener) => listener(new Event('resize')));
    await settle();
    press();
    expect(native.startDragging).toHaveBeenCalledTimes(1);
  });
});
