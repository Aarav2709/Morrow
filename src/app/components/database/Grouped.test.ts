// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewDef } from '../../../core/model';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { setSession } from '../../workspace';
import { DatabaseView } from './DatabaseView';

let host: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  document.body.innerHTML = '';
});

// a table of tasks grouped by status, two to do and one done, with hours to add up
async function tasks(extra: Partial<ViewDef> = {}) {
  let seq = 0;
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  const session = opened.value;
  setSession(session);
  const now = 1000;
  const row = (id: string, title: string, status: string, hours: number, due?: string) => ({
    type: 'page.create' as const,
    id,
    parentId: 'db1',
    title,
    now,
    properties: { status, hours, ...(due ? { due } : {}) },
  });
  const seeded = session.executeAll([
    {
      type: 'page.create',
      id: 'db1',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      now,
      database: {
        properties: [
          {
            id: 'status',
            name: 'Status',
            type: 'select',
            options: [
              { id: 'todo', name: 'To do', color: 'gray' },
              { id: 'done', name: 'Done', color: 'green' },
            ],
          },
          { id: 'hours', name: 'Hours', type: 'number', options: [] },
          { id: 'due', name: 'Due', type: 'date', options: [] },
        ],
        views: [
          {
            id: 'v1',
            name: 'Table',
            type: 'table',
            filters: [],
            sorts: [],
            hidden: [],
            groupBy: 'status',
            dateProp: null,
            hideEmptyGroups: true,
            ...extra,
          },
        ],
      },
    },
    row('row1', 'Alpha', 'todo', 2, '2026-05-01'),
    row('row2', 'Beta', 'todo', 3, '2026-05-04'),
    row('row3', 'Gamma', 'done', 10),
  ]);
  if (!seeded.ok) throw new Error(seeded.error);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const draw = async () => {
    await act(async () => {
      root!.render(createElement(DatabaseView, { page: session.getState().pages['db1']!, editable: true }));
    });
  };
  await draw();
  const heads = () => Array.from(host!.querySelectorAll('.db-group-calc')).map((item) => item.textContent);
  return { session, draw, heads };
}

const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
};
const menuItem = (label: string) =>
  Array.from(document.querySelectorAll('.menu-item')).find(
    (item) => item.querySelector('.menu-label')?.textContent === label,
  );

describe('the calculation at the head of each group', () => {
  it('counts the rows of each group until another is picked, then works that out for every group', async () => {
    const { session, draw, heads } = await tasks();
    expect(heads()).toEqual(['2', '1']);

    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Hours'));
    await click(menuItem('Sum'));
    expect(session.getState().pages['db1']!.database!.views[0]!.groupCalc).toEqual({
      total: 'sum',
      prop: 'hours',
    });
    await draw();
    expect(heads()).toEqual(['Sum 5', 'Sum 10']);
    expect(host!.querySelector('.db-group-calc')?.getAttribute('title')).toBe('Sum of Hours');

    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Hours'));
    await click(menuItem('Range'));
    await draw();
    expect(heads()).toEqual(['Range 1', 'Range 0']);

    // a count is what a group shows anyway, so picking it leaves nothing in the file
    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Count'));
    expect(session.getState().pages['db1']!.database!.views[0]).not.toHaveProperty('groupCalc');
    await draw();
    expect(heads()).toEqual(['2', '1']);

    // picking what is already picked leaves the database as it is
    const before = session.getState().pages['db1'];
    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Count'));
    expect(session.getState().pages['db1']).toBe(before);
  });

  it('offers only what can be worked out from text for a property that gives no numbers', async () => {
    await tasks();
    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Name'));
    expect(menuItem('Percent empty')).toBeTruthy();
    expect(menuItem('Median')).toBeUndefined();
  });

  it('works out the earliest and latest day of a date and the days between them', async () => {
    const { heads } = await tasks({ groupCalc: { total: 'range', prop: 'due' }, totals: { due: 'range' } });
    expect(heads()).toEqual(['Date range 3 days', 'Date range —']);
    const todo = host!.querySelector('section[aria-label="To do"]')!;
    expect(todo.querySelector('tfoot .db-total.is-set')?.textContent).toBe('Date range 3 days');
    await click(host!.querySelector('.db-group-calc'));
    await click(menuItem('Due'));
    expect(menuItem('Earliest date')).toBeTruthy();
    expect(menuItem('Sum')).toBeUndefined();
  });

  it('shows nothing but the word to pick one when none is picked', async () => {
    const { heads } = await tasks({ groupCalc: { total: 'none' } });
    expect(heads()).toEqual(['Calculate', 'Calculate']);
  });

  it('works out the foot of a group over all of its rows, the ones not shown yet among them', async () => {
    await tasks({ limit: 1, totals: { hours: 'sum' }, groupCalc: { total: 'average', prop: 'hours' } });
    const todo = host!.querySelector('section[aria-label="To do"]')!;
    expect(todo.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(todo.querySelector('.db-group-calc')?.textContent).toBe('Average 2.5');
    expect(todo.querySelector('tfoot .db-total.is-set')?.textContent).toBe('Sum 5');
  });
});
