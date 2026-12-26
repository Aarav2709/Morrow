// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MenuEntry } from './components/Menu';
import { closeContextMenu, startContextMenus } from './contextMenu';
import * as contextMenu from './contextMenu';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entries: MenuEntry[] = [{ label: 'Open', onSelect: () => {} }];
let shown: contextMenu.ShownMenu | null = null;
let stop = () => {};
let root: ReturnType<typeof createRoot>;

function Watcher() {
  shown = contextMenu.useContextMenu();
  return null;
}

beforeEach(async () => {
  document.body.innerHTML = `
    <ul><li data-page-id="plans"><span id="link">Plans</span> <input id="title" value="Plans" /></li></ul>
    <p id="words">Some words</p>
    <div data-page-id="gone" id="gone">Gone</div>
    <div id="host"></div>`;
  stop = startContextMenus((id) => (id === 'gone' ? null : { label: `Menu of ${id}`, entries }));
  root = createRoot(document.getElementById('host')!);
  await act(async () => root.render(createElement(Watcher)));
});

afterEach(async () => {
  await act(async () => {
    closeContextMenu();
    root.unmount();
  });
  stop();
});

const rightClick = async (id: string, prevented = false) => {
  const target = document.getElementById(id)!;
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
  if (target instanceof HTMLInputElement) target.focus();
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 70 });
  if (prevented) event.preventDefault();
  await act(async () => void target.dispatchEvent(event));
  return event;
};

describe('right clicks', () => {
  it('open the menu of the page they are on, with its corner at the pointer', async () => {
    const event = await rightClick('link');
    expect(event.defaultPrevented).toBe(true);
    expect(shown?.label).toBe('Menu of plans');
    expect(shown?.at).toMatchObject({ x: 40, y: 70, width: 0, height: 0 });
  });

  it('leave everything else to the web view', async () => {
    expect((await rightClick('words')).defaultPrevented).toBe(false);
    expect((await rightClick('gone')).defaultPrevented).toBe(false);
    expect(shown).toBeNull();
  });

  it('do nothing more where something had a menu of its own', async () => {
    await rightClick('link', true);
    expect(shown).toBeNull();
  });

  // a title being written in needs copy and paste, one only shown stands for its page
  it('keep the menu of a field that is being written in', async () => {
    await rightClick('title');
    expect(shown?.label).toBe('Menu of plans');
    await act(async () => closeContextMenu());
    const event = await rightClick('title');
    expect(event.defaultPrevented).toBe(false);
    expect(shown).toBeNull();
  });
});
