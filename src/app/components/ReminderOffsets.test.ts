// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ReminderOffsets } from './ReminderOffsets';

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

// the field in a page of its own, with what it was last given kept to look at
function mount(start: number[], allDay = false) {
  const seen = { value: start };
  function Field() {
    const [value, setValue] = useState(start);
    return createElement(ReminderOffsets, {
      value,
      allDay,
      onChange: (next: number[]) => {
        seen.value = next;
        setValue(next);
      },
    });
  }
  const host = document.createElement('main');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Field)));
  return { host, seen };
}

const open = (host: HTMLElement) =>
  act(() => host.querySelector<HTMLButtonElement>('.reminder-field')!.click());
const option = (label: string) =>
  [...document.querySelectorAll<HTMLLabelElement>('.reminder-option')].find(
    (row) => row.textContent === label,
  )!;
const tick = (label: string) => act(() => option(label).querySelector('input')!.click());

describe('the reminders field', () => {
  it('ticks as many reminders as you like at once and keeps the list open', () => {
    const { host, seen } = mount([]);
    expect(host.textContent).toContain('No reminder');
    open(host);
    tick('A day before');
    tick('3 days before');
    tick('7 days before');
    expect(seen.value).toEqual([1440, 4320, 10080]);
    expect(document.querySelector('.reminder-options')).not.toBeNull();
    expect(host.querySelectorAll('.task-remind-chip')).toHaveLength(3);
    // ticking one again takes it away
    tick('3 days before');
    expect(seen.value).toEqual([1440, 10080]);
    expect(option('3 days before').querySelector('input')!.checked).toBe(false);
  });

  it('adds a custom number of hours or days early, which can be unticked like the others', () => {
    const { host, seen } = mount([30]);
    open(host);
    const custom = [...document.querySelectorAll<HTMLButtonElement>('.reminder-options button')].find(
      (button) => button.textContent === 'Custom…',
    )!;
    act(() => custom.click());
    const amount = document.querySelector<HTMLInputElement>('.reminder-custom input')!;
    const unit = document.querySelector<HTMLSelectElement>('.reminder-custom select')!;
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setValue.call(amount, '10');
      amount.dispatchEvent(new Event('input', { bubbles: true }));
      unit.value = 'days';
      unit.dispatchEvent(new Event('change', { bubbles: true }));
    });
    act(() =>
      [...document.querySelectorAll<HTMLButtonElement>('.reminder-custom button')]
        .find((button) => button.textContent === 'Add')!
        .click(),
    );
    expect(seen.value).toEqual([30, 14400]);
    // the add button has gone, so the list keeps the keys and escape still closes only the list
    expect(document.activeElement?.closest('.reminder-options')).not.toBeNull();
    tick('10 days before');
    expect(seen.value).toEqual([30]);
  });

  it('offers whole days for something that lasts all day', () => {
    const { host } = mount([], true);
    open(host);
    const labels = [...document.querySelectorAll('.reminder-option')].map((row) => row.textContent);
    expect(labels).toEqual([
      'At 9:00 on the day',
      'A day before',
      '2 days before',
      '3 days before',
      '7 days before',
    ]);
  });
});
