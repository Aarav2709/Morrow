// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { byRecentUse, readRecentActions, rememberAction, splitRecent } from './recentActions';

describe('recently used actions', () => {
  beforeEach(() => localStorage.clear());

  it('are remembered newest first, each once', () => {
    rememberAction('page.new');
    rememberAction('view.focus');
    rememberAction('page.new');
    expect(readRecentActions()).toEqual(['page.new', 'view.focus']);
  });

  it('keep only the last few', () => {
    for (let index = 0; index < 20; index++) rememberAction(`action.${index}`);
    const recent = readRecentActions();
    expect(recent.length).toBe(12);
    expect(recent[0]).toBe('action.19');
  });

  it('read as none when what is stored is not a list of ids', () => {
    localStorage.setItem('morrow.recentActions', '{"broken"');
    expect(readRecentActions()).toEqual([]);
    localStorage.setItem('morrow.recentActions', JSON.stringify(['page.new', 3, null]));
    expect(readRecentActions()).toEqual(['page.new']);
  });

  it('come first in the list, newest first, while the rest keep their order', () => {
    const actions = ['page.new', 'page.duplicate', 'view.focus', 'view.zen', 'help.shortcuts'];
    expect(byRecentUse(actions, (id) => id, ['view.zen', 'gone.plugin', 'page.duplicate'])).toEqual([
      'view.zen',
      'page.duplicate',
      'page.new',
      'view.focus',
      'help.shortcuts',
    ]);
    expect(byRecentUse(actions, (id) => id, [])).toEqual(actions);
  });

  it('are set apart from the rest, only the few shown, while the others stay with the rest', () => {
    const actions = ['page.duplicate', 'view.focus', 'view.zen', 'help.shortcuts', 'tab.new'];
    const recent = ['tab.new', 'gone.plugin', 'view.zen', 'page.duplicate'];
    expect(splitRecent(actions, (id) => id, recent, 2)).toEqual({
      lately: ['tab.new', 'view.zen'],
      rest: ['page.duplicate', 'view.focus', 'help.shortcuts'],
    });
    expect(splitRecent(actions, (id) => id, [], 5)).toEqual({ lately: [], rest: actions });
  });
});
