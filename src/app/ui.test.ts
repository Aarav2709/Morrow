import { describe, expect, it } from 'vitest';
import { closeConfirm, confirmAction, getUi } from './ui';

describe('a question', () => {
  it('put over another one turns that one down, so a button waiting on it is not left waiting', () => {
    const heard: string[] = [];
    const ask = (name: string) => ({
      title: name,
      body: '',
      confirmLabel: 'OK',
      onConfirm: () => heard.push(`${name} yes`),
      onCancel: () => heard.push(`${name} no`),
    });
    confirmAction(ask('first'));
    confirmAction(ask('second'));
    expect(heard).toEqual(['first no']);
    expect(getUi().confirm?.title).toBe('second');
    closeConfirm();
    expect(heard).toEqual(['first no']);
  });
});
