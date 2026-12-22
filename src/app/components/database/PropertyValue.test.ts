// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WrappedText } from './PropertyValue';

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function show(singleLine: boolean) {
  const onCommit = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(WrappedText, { label: 'Notes', value: 'old', editable: true, onCommit, singleLine }),
    ),
  );
  const box = host.querySelector('textarea')!;
  return { box, onCommit };
}

function type(box: HTMLTextAreaElement, text: string) {
  act(() => {
    box.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function press(box: HTMLTextAreaElement, key: string, shiftKey = false) {
  act(() => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  });
}

describe('wrapped text in a view that wraps', () => {
  it('saves once with enter', () => {
    const { box, onCommit } = show(true);
    type(box, 'new');
    press(box, 'Enter');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('new');
  });

  it('drops what was typed with escape', () => {
    const { box, onCommit } = show(true);
    type(box, 'new');
    press(box, 'Escape');
    expect(onCommit).not.toHaveBeenCalled();
    expect(box.value).toBe('old');
  });

  it('keeps a single line to one line', () => {
    const single = show(true);
    type(single.box, 'one\ntwo');
    expect(single.box.value).toBe('one two');
    press(single.box, 'Enter', true);
    expect(single.onCommit).toHaveBeenCalledWith('one two');
  });

  it('lets text start a new line with shift and enter', () => {
    const text = show(false);
    type(text.box, 'one\ntwo');
    press(text.box, 'Enter', true);
    expect(text.onCommit).not.toHaveBeenCalled();
    act(() => text.box.blur());
    expect(text.onCommit).toHaveBeenCalledTimes(1);
    expect(text.onCommit).toHaveBeenCalledWith('one\ntwo');
  });
});
