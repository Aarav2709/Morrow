// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Popover } from './Popover';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('a panel', () => {
  it('lets a field being typed in save before a click outside closes it', async () => {
    const anchor = document.body.appendChild(document.createElement('button'));
    const outside = document.body.appendChild(document.createElement('div'));
    const said: string[] = [];
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    const onClose = vi.fn(() => said.push('closed'));
    await act(async () =>
      root.render(
        createElement(
          Popover,
          { anchor, label: 'Options', onClose, children: null },
          createElement('input', { onBlur: () => said.push('saved') }),
        ),
      ),
    );
    document.querySelector('input')!.focus();
    act(() => void outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(said).toEqual(['saved', 'closed']);
    act(() => root.unmount());
  });
});
