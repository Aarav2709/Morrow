// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../../core/model';
import { MemoryVault } from '../../storage/memoryVault';
import { WorkspaceSession } from '../../storage/session';
import { VaultRepository } from '../../storage/vaultRepository';
import { getPreferences, setPreferences } from '../platform/preferences';
import type { WritingFont } from '../platform/preferences';
import { setSession } from '../workspace';
import { HistoryDialog } from './HistoryDialog';

describe('HistoryDialog', () => {
  let host: HTMLElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;
  const font = getPreferences().font;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    host?.remove();
    host = null;
    setPreferences({ font });
    document.body.innerHTML = '';
  });

  // the writing font rules in editor.css match a .prose inside an element with the font's class
  it.each<WritingFont>(['serif', 'sans', 'mono'])(
    'shows that version in the %s writing font',
    async (chosen) => {
      let seq = 0;
      const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
        delayMs: 0,
      });
      if (!opened.ok) throw new Error(opened.error);
      const session = opened.value;
      const created = session.executeAll([
        { type: 'page.create', id: 'p1', parentId: null, title: 'Notes', now: 1000 },
      ]);
      if (!created.ok) throw new Error(created.error);
      const version: Snapshot = {
        id: 's1',
        pageId: 'p1',
        title: 'Notes',
        createdAt: 1000,
        doc: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Earlier words' }] }],
        },
      };
      session.listSnapshots = () => Promise.resolve([version]);
      setSession(session);
      setPreferences({ font: chosen });

      host = document.createElement('div');
      document.body.append(host);
      root = createRoot(host);
      await act(async () => {
        root?.render(createElement(HistoryDialog, { pageId: 'p1' }));
      });
      const thatVersion = [
        ...document.querySelectorAll<HTMLButtonElement>('.history-mode [role="radio"]'),
      ][1];
      expect(thatVersion).toBeDefined();
      await act(async () => {
        thatVersion?.click();
      });

      const preview = document.querySelector<HTMLElement>('.history-preview .prose.preview');
      expect(preview?.textContent).toContain('Earlier words');
      for (const other of ['serif', 'sans', 'mono'] as const)
        expect(preview?.matches(`.font-${other} .prose`)).toBe(other === chosen);
    },
  );
});
