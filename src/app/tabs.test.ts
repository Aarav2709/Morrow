// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { closeMain, closeSide, getTabs, goBack, openSide, showInSide, startTabs, targetPane } from './tabs';

const tab = () => getTabs().tabs.find((item) => item.id === getTabs().active)!;

describe('closing a side of a split', () => {
  beforeEach(() => {
    closeSide();
    const stop = startTabs();
    window.location.hash = '#/page/first';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    openSide('#/page/second');
    showInSide('#/page/third');
    return stop;
  });

  it('leaves the first page when the second is closed', () => {
    closeSide();
    expect(tab()).toMatchObject({ hash: '#/page/first', side: null });
  });

  it('gives the second page the whole tab when the first is closed, with its way back', () => {
    closeMain();
    expect(tab()).toMatchObject({ hash: '#/page/third', side: null });
    expect(window.location.hash).toBe('#/page/third');
    expect(targetPane()).toBe('main');
    goBack();
    expect(window.location.hash).toBe('#/page/second');
    // there is nothing left to close
    closeMain();
    expect(tab().hash).toBe('#/page/second');
  });
});
