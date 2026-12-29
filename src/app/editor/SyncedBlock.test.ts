// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { Editor } from '@tiptap/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { docToPlainText } from '../../core/doc';
import { MemoryVault } from '../../storage/memoryVault';
import { WorkspaceSession } from '../../storage/session';
import { VaultRepository } from '../../storage/vaultRepository';
import { getState, run, setSession } from '../workspace';
import { commitEditors } from './commits';
import { SyncedBlock } from './SyncedBlock';

const words = (text: string, blockId: string | null = null) => ({
  type: 'paragraph',
  attrs: { blockId },
  content: [{ type: 'text', text }],
});

describe('a synced block', () => {
  let root: Root | null = null;
  let editor: Editor;

  beforeEach(async () => {
    let seq = 0;
    const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
      delayMs: 0,
    });
    if (!opened.ok) throw new Error(opened.error);
    setSession(opened.value);
    run({ type: 'page.create', id: 'source', parentId: null, title: 'Source', now: 1000 });
    const doc = { type: 'doc', content: [words('Before.'), words('Shared', 'part')] };
    run({ type: 'page.setDoc', id: 'source', doc, now: 1000 });
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () =>
      root?.render(createElement(SyncedBlock, { sourceId: 'source', anchor: '^part', setAnchor: () => {} })),
    );
    editor = host.querySelector<HTMLElement & { editor: Editor }>('.ProseMirror')!.editor;
  });
  const leave = async () => {
    await act(async () => root?.unmount());
    root = null;
  };
  afterEach(async () => {
    await leave();
    document.body.innerHTML = '';
  });

  const source = () => docToPlainText(getState().docs.source!);

  it('saves the last words typed when the page is left', async () => {
    editor.commands.insertContentAt(7, ' words');
    // something else changes before they are saved, such as the page that was open last
    run({ type: 'page.create', id: 'other', parentId: null, title: 'Other', now: 2000 });
    expect(editor.getText()).toBe('Shared words');
    await leave();
    expect(source()).toContain('Shared words');
  });

  it('saves them when morrow closes, and shows what is written elsewhere from then on', () => {
    editor.commands.insertContentAt(7, ' words');
    commitEditors();
    expect(source()).toContain('Shared words');
    const doc = { type: 'doc', content: [words('Before.'), words('Written elsewhere', 'part')] };
    run({ type: 'page.setDoc', id: 'source', doc, now: 3000 });
    expect(editor.getText()).toBe('Written elsewhere');
  });
});
