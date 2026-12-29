import { readdirSync, readFileSync } from 'node:fs';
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

const { invoke } = await import('@tauri-apps/api/core');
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

describe('installing an update', () => {
  afterEach(() => {
    vi.mocked(invoke).mockImplementation(async () => undefined);
    delete window.__TAURI_INTERNALS__;
    delete window.__MORROW_INFO__;
  });

  const install = async (answer: { ok: true } | { ok: false; error: string }) => {
    const bridge = bridgeOn('win32');
    const steps: string[] = [];
    bridge.onCommand(async (id) => {
      await settle();
      steps.push(id);
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      steps.push(command);
      return answer;
    });
    return { result: await bridge.updates!.install(), steps };
  };

  it('saves what was written before the new version ends this one', async () => {
    const { result, steps } = await install({ ok: true });
    expect(result).toEqual({ ok: true });
    expect(steps).toEqual(['update_download', 'app.prepareToClose', 'update_install']);
  });

  it('starts nothing when the download failed', async () => {
    const { result, steps } = await install({ ok: false, error: 'The download failed (404).' });
    expect(result).toEqual({ ok: false, error: 'The download failed (404).' });
    expect(steps).toEqual(['update_download']);
  });
});

describe('moving the window by its bars', () => {
  beforeEach(() => {
    native.fullscreen = false;
    native.startDragging.mockClear();
    document.documentElement.removeAttribute('data-fullscreen');
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete window.__TAURI_INTERNALS__;
    delete window.__MORROW_INFO__;
  });

  const drags = (html: string): boolean => {
    const listeners = listenersOn('win32');
    document.body.innerHTML = html;
    native.startDragging.mockClear();
    listeners.mousedown?.forEach((listener) => {
      const event = new MouseEvent('mousedown', { button: 0, detail: 1 });
      Object.defineProperty(event, 'target', { value: document.querySelector('[data-press]') });
      listener(event);
    });
    return native.startDragging.mock.calls.length > 0;
  };

  it('moves it by the empty parts of every bar', () => {
    for (const bar of ['topbar', 'sidebar-header', 'tab-bar', 'assistant-header'])
      expect(drags(`<div class="${bar}"><span data-press></span></div>`), bar).toBe(true);
  });

  it('leaves buttons and the bars of what floats over the page alone', () => {
    for (const html of [
      '<div class="topbar"><button data-press></button></div>',
      '<div class="peek"><div class="topbar" data-press></div></div>',
      '<div class="acp-floating-window"><div class="assistant-header" data-press></div></div>',
      '<div class="pane"><div class="assistant-header acp-header" data-press></div></div>',
      '<div class="acp-embedded-chat"><div class="assistant-header acp-header" data-press></div></div>',
      '<div class="sidebar-peeking"><div class="sidebar"><div class="sidebar-header" data-press></div></div></div>',
    ])
      expect(drags(html), html).toBe(false);
  });

  // windows moves windows of its own over the page for these, again on every change, which froze morrow
  it('never marks the bars in the styles', () => {
    const files = readdirSync('src/app/styles').filter((file) => file.endsWith('.css'));
    expect(files).toContain('app.css');
    for (const file of files)
      expect(readFileSync(`src/app/styles/${file}`, 'utf8'), file).not.toContain('app-region');
  });
});
