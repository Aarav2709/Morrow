// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChartDef } from '../../../core/model';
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

// a chart of tasks by status, two to do and one done, with hours to add up and a tag to split them by
async function tasks(chart?: ChartDef) {
  let seq = 0;
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  const session = opened.value;
  setSession(session);
  const now = 1000;
  const row = (id: string, title: string, status: string, hours: number, kind: string, due: string) => ({
    type: 'page.create' as const,
    id,
    parentId: 'db1',
    title,
    now,
    properties: { status, hours, kind, due },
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
          {
            id: 'kind',
            name: 'Kind',
            type: 'select',
            options: [
              { id: 'home', name: 'Home', color: 'orange' },
              { id: 'work', name: 'Work', color: 'purple' },
            ],
          },
          { id: 'due', name: 'Due', type: 'date', options: [] },
        ],
        views: [
          {
            id: 'v1',
            name: 'Chart',
            type: 'chart',
            filters: [],
            sorts: [],
            hidden: [],
            groupBy: null,
            dateProp: null,
            ...(chart ? { chart } : {}),
          },
        ],
      },
    },
    row('row1', 'Alpha', 'todo', 2, 'home', '2026-05-01'),
    row('row2', 'Beta', 'todo', 3, 'work', '2026-07-04'),
    row('row3', 'Gamma', 'done', 10, 'work', '2026-07-20'),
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
  const chartOf = () => session.getState().pages['db1']!.database!.views[0]!.chart;
  return { session, draw, chartOf };
}

const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
};
const pick = async (label: string, value: string) => {
  const field = Array.from(document.querySelectorAll('.db-chart-settings label.field')).find(
    (item) => item.querySelector('span')?.textContent === label,
  );
  const select = field?.querySelector('select');
  expect(select).toBeTruthy();
  await act(async () => {
    select!.value = value;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const titles = (selector: string) =>
  Array.from(host!.querySelectorAll(`${selector} > title`)).map((item) => item.textContent);
const openSettings = () =>
  click(Array.from(host!.querySelectorAll('.text-tool')).find((item) => item.textContent?.includes('Chart')));

describe('a chart view', () => {
  it('counts the rows by the first select until its chart is set', async () => {
    const { chartOf } = await tasks();
    expect(chartOf()).toBeUndefined();
    expect(host!.querySelector('.db-chart-caption')?.textContent).toBe('Count of rows by Status');
    expect(titles('rect')).toEqual(['To do: 2', 'Done: 1']);
    // a chart shows no rows of its own to add to
    expect(host!.querySelector('.db-new-row')).toBeNull();
  });

  it('draws what is picked in its settings and keeps it in the database', async () => {
    const { draw, chartOf } = await tasks();
    await openSettings();
    await pick('Y axis', 'hours');
    await draw();
    expect(chartOf()).toEqual({ kind: 'bar', x: 'status', y: 'sum', yProp: 'hours' });
    await pick('Calculation', 'average');
    await pick('Group by', 'kind');
    await draw();
    expect(titles('rect')).toEqual(['To do · Home: 2', 'To do · Work: 3', 'Done · Work: 10']);
    expect(Array.from(host!.querySelectorAll('.db-chart-legend li')).map((item) => item.textContent)).toEqual(
      ['Home', 'Work'],
    );

    await click(document.querySelector('[role="radio"][aria-label="Line"]'));
    await pick('X axis', 'due');
    await draw();
    await pick('Dates by', 'year');
    await click(document.querySelector('[role="radio"][aria-label="Purple"]'));
    expect(chartOf()).toEqual({
      kind: 'line',
      x: 'due',
      y: 'average',
      yProp: 'hours',
      series: 'kind',
      dateUnit: 'year',
      palette: 'purple',
    });
    await draw();
    expect(titles('circle')).toEqual(['2026 · Home: 2', '2026 · Work: 6.5']);

    // picking what is already picked leaves the database as it is
    const before = chartOf();
    await click(document.querySelector('[role="radio"][aria-label="Purple"]'));
    expect(chartOf()).toBe(before);
  });

  it('draws a donut of the parts of the whole', async () => {
    await tasks({ kind: 'donut', x: 'kind', y: 'sum', yProp: 'hours' });
    expect(titles('circle')).toEqual(['Home: 2 (13.3%)', 'Work: 13 (86.7%)']);
    expect(host!.querySelector('.db-chart-donut-total')?.textContent).toBe('15');
  });

  it('asks for an x axis when it has none', async () => {
    await tasks({ kind: 'bar', x: null, y: 'count' });
    expect(host!.querySelector('.db-chart .db-hint')?.textContent).toContain('X axis');
  });
});
