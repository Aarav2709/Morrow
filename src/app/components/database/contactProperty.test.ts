// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { clearPropertyHistory, setSession } from '../../workspace';
import { DatabaseView } from './DatabaseView';

describe('email and phone cells', () => {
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
    clearPropertyHistory();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('open the mail and call apps for a usable value and mark one that is not', async () => {
    let seq = 0;
    const newId = () => `id${++seq}`;
    const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), newId), { delayMs: 0 });
    if (!opened.ok) throw new Error(opened.error);
    const session = opened.value;
    setSession(session);
    const seeded = session.executeAll([
      {
        type: 'page.create',
        id: 'db',
        parentId: null,
        title: 'People',
        kind: 'database',
        now: 1,
        database: {
          properties: [
            { id: 'mail', name: 'Email', type: 'email', options: [] },
            { id: 'tel', name: 'Phone', type: 'phone', options: [] },
          ],
          views: [
            {
              id: 'v',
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
      {
        type: 'page.create',
        id: 'ada',
        parentId: 'db',
        title: 'Ada',
        now: 1,
        properties: { mail: 'ada@example.com', tel: '+44 20 7946 0000' },
      },
      {
        type: 'page.create',
        id: 'bo',
        parentId: 'db',
        title: 'Bo',
        now: 1,
        properties: { mail: 'bo at home' },
      },
    ]);
    if (!seeded.ok) throw new Error(seeded.error);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(DatabaseView, { page: session.getState().pages.db!, editable: true }));
    });

    const mail = host.querySelector<HTMLButtonElement>('button[aria-label="Email ada@example.com"]');
    const call = host.querySelector<HTMLButtonElement>('button[aria-label="Call +44 20 7946 0000"]');
    expect(mail).not.toBeNull();
    expect(call).not.toBeNull();
    await act(async () => {
      mail!.click();
      call!.click();
    });
    expect(open.mock.calls.map((args) => args[0])).toEqual(['mailto:ada@example.com', 'tel:+442079460000']);

    // a typo is kept and marked, with nothing to open
    const typo = host.querySelector<HTMLInputElement>('input[aria-label="Email of Bo"]');
    expect(typo?.value).toBe('bo at home');
    expect(typo?.getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector('button[aria-label="Email bo at home"]')).toBeNull();
    expect(host.querySelector('input[aria-label="Email of Ada"]')?.getAttribute('aria-invalid')).toBeNull();
    await session.close();
  });
});
