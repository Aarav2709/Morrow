// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { PropDef } from '../../../core/model';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { setSession } from '../../workspace';
import { DatabaseView } from './DatabaseView';
import { PropertyDisplay } from './PropertyValue';

const big: PropDef = { id: 'big', name: 'Big', type: 'formula', options: [], formula: 'prop("Count") > 2' };

describe('a formula that gives true or false', () => {
  let host: HTMLElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    host?.remove();
    host = null;
    document.body.innerHTML = '';
  });

  const mount = async (element: ReturnType<typeof createElement>) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(element);
    });
    return host;
  };

  it('shows a tick box in a table, ticked for true and empty for false, that a click does not change', async () => {
    let seq = 0;
    const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
      delayMs: 0,
    });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    setSession(session);
    const seeded = session.executeAll([
      {
        type: 'page.create',
        id: 'db1',
        parentId: null,
        title: 'Orders',
        kind: 'database',
        now: 1000,
        database: {
          properties: [{ id: 'count', name: 'Count', type: 'number', options: [] }, big],
          views: [
            {
              id: 'v1',
              name: 'Table',
              type: 'table',
              filters: [],
              sorts: [],
              hidden: [],
              groupBy: null,
              dateProp: null,
            },
          ],
        },
      },
      { type: 'page.create', id: 'r1', parentId: 'db1', title: 'Alpha', now: 1000, properties: { count: 5 } },
      { type: 'page.create', id: 'r2', parentId: 'db1', title: 'Beta', now: 1000, properties: { count: 1 } },
    ]);
    if (!seeded.ok) throw new Error(seeded.error);

    const view = await mount(
      createElement(DatabaseView, { page: session.getState().pages['db1']!, editable: true }),
    );
    const alpha = view.querySelector<HTMLInputElement>('input.formula-check[aria-label*="Alpha"]');
    const beta = view.querySelector<HTMLInputElement>('input.formula-check[aria-label*="Beta"]');
    expect(alpha?.type).toBe('checkbox');
    expect([alpha?.checked, beta?.checked]).toEqual([true, false]);
    // the words it used to show in place of the box
    expect(view.querySelector('.db-table')?.textContent).not.toMatch(/Yes|No/);

    await act(async () => {
      alpha!.click();
    });
    expect(alpha!.checked).toBe(true);
    expect(session.getState().pages['r1']!.properties['big']).toBeUndefined();
  });

  it('is ticked with its name on a card when true and left off when false', async () => {
    const ticked = await mount(createElement(PropertyDisplay, { prop: big, value: true }));
    expect(ticked.querySelector('.prop-check')?.textContent).toContain('Big');
    expect(ticked.textContent).not.toContain('Yes');
    await act(async () => {
      root!.render(createElement(PropertyDisplay, { prop: big, value: false }));
    });
    expect(ticked.textContent).toBe('');
    await act(async () => {
      root!.render(createElement(PropertyDisplay, { prop: big, value: 'words' }));
    });
    expect(ticked.textContent).toBe('words');
  });
});
