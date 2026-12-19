// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { EmojiPicker, rememberEmoji } from './EmojiPicker';

describe('EmojiPicker', () => {
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    document.body.innerHTML = '';
    localStorage.clear();
  });

  const render = async (ownEmoji: boolean, picked: Array<string | null>) => {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        createElement(EmojiPicker, {
          title: 'Icon',
          current: null,
          ownEmoji,
          onPick: (icon) => picked.push(icon),
          onClose: () => undefined,
        }),
      );
    });
    const tabs = [...document.querySelectorAll('.emoji-tabs button')].map((tab) => tab.textContent);
    const section = [...document.querySelectorAll('.emoji-section')].find((item) =>
      item.nextElementSibling?.classList.contains('emoji-grid'),
    );
    const recent = [...(section?.nextElementSibling?.querySelectorAll<HTMLElement>('.emoji-choice') ?? [])];
    return { tabs, recent };
  };

  // a vault's icon is shown while another vault is open, where a picture kept in this one could not be found
  it('leaves out pictures of the vault, also among the ones used lately', async () => {
    rememberEmoji('🌿');
    rememberEmoji('emoji:party_cat');
    const picked: Array<string | null> = [];
    const { tabs, recent } = await render(false, picked);
    expect(tabs).toHaveLength(2);
    expect(recent).toHaveLength(1);
    await act(async () => recent[0]!.click());
    expect(picked).toEqual(['🌿']);
  });

  it('offers them everywhere else', async () => {
    rememberEmoji('🌿');
    rememberEmoji('emoji:party_cat');
    const { tabs, recent } = await render(true, []);
    expect(tabs).toHaveLength(3);
    expect(recent).toHaveLength(2);
  });
});
