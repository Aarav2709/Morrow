// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenRowsIn } from '../core/model';
import { openRow } from './openRow';
import { activeRoute, openPage } from './router';
import { closeSide, getTabs, goBack, openSide, openTab, setActivePane, targetPane } from './tabs';

const place = vi.hoisted(() => ({ openIn: undefined as OpenRowsIn | undefined }));
vi.mock('./workspace', () => ({
  getState: () => ({
    pages: {
      db: { id: 'db', kind: 'database', parentId: null, database: { openIn: place.openIn } },
      row: { id: 'row', kind: 'page', parentId: 'db' },
    },
  }),
}));

const side = () => getTabs().tabs.find((tab) => tab.id === getTabs().active)?.side?.hash ?? null;

describe('opening a row of a database', () => {
  beforeEach(() => {
    closeSide();
    openPage('db');
    place.openIn = undefined;
  });

  it('goes to its page like to any other', () => {
    openRow('row');
    expect(window.location.hash).toBe('#/page/row');
    expect(targetPane()).toBe('main');
  });

  it('shows it beside the database, which stays in use', () => {
    place.openIn = 'side';
    openRow('row');
    expect(window.location.hash).toBe('#/page/db');
    expect(side()).toBe('#/page/row');
    expect(targetPane()).toBe('main');
    // a database that is on the side itself makes way
    closeSide();
    openSide('#/page/db');
    setActivePane('side');
    openRow('row');
    expect(side()).toBe('#/page/row');
    expect(window.location.hash).toBe('#/page/db');
  });

  it('shows it in a window over the database until something else opens', () => {
    place.openIn = 'center';
    openRow('row');
    expect(window.location.hash).toBe('#/page/db');
    expect(targetPane()).toBe('peek');
    expect(activeRoute()).toMatchObject({ name: 'page', id: 'row' });
    // a page opened in a tab behind this one leaves it
    openTab('#/page/other', { background: true });
    expect(targetPane()).toBe('peek');
    goBack();
    expect(targetPane()).toBe('main');
    expect(window.location.hash).toBe('#/page/db');
    openRow('row');
    openPage('row');
    expect(targetPane()).toBe('main');
    expect(window.location.hash).toBe('#/page/row');
  });
});
