// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true } }
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import nodeConsole from 'node:console';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PropDef } from '../../../core/model';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { clearPropertyHistory, setSession } from '../../workspace';
import { PlaceInput } from './PlaceInput';

const where: PropDef = { id: 'w', name: 'Where', type: 'place', options: [] };
const lisbon = 'Rua Augusta 10, Lisboa (geo:38.7101,-9.1368)';

let host: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let session: WorkspaceSession;
const fetchSpy = vi.fn();

async function seed(): Promise<void> {
  let seq = 0;
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(), () => `id${++seq}`), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  session = opened.value;
  setSession(session);
  clearPropertyHistory();
  const result = session.executeAll([
    {
      type: 'page.create',
      id: 'db',
      parentId: null,
      title: 'Trips',
      kind: 'database',
      now: 1,
      database: { properties: [where], views: [] },
    },
    { type: 'page.create', id: 'been', parentId: 'db', title: 'Been', now: 1, properties: { w: lisbon } },
    { type: 'page.create', id: 'next', parentId: 'db', title: 'Next', now: 1 },
  ]);
  if (!result.ok) throw new Error(result.error);
}

async function show(rowId: string): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(PlaceInput, {
        prop: where,
        row: session.getState().pages[rowId]!,
        label: 'Where',
        editable: true,
      }),
    );
  });
  await act(async () => {
    host!.querySelector<HTMLButtonElement>('button[aria-label="Where"]')!.click();
  });
}

const panel = () => document.body.querySelector<HTMLElement>('.place-picker')!;
const field = () => panel().querySelector<HTMLInputElement>('input')!;
const buttonNamed = (text: string) =>
  [...panel().querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes(text),
  );

async function typeInto(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(input: HTMLInputElement, key: string): Promise<void> {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

beforeEach(async () => {
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
  await seed();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  clearPropertyHistory();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await session.close();
});

describe('a place cell', () => {
  it('suggests the places already in the vault as it is typed, without contacting anyone', async () => {
    await show('next');
    await typeInto(field(), 'augusta');
    const options = [...panel().querySelectorAll('[role="option"]')].map((option) => option.textContent);
    expect(options).toEqual(['Use “augusta”', 'Rua Augusta 10, Lisboa']);
    expect(panel().textContent).toContain('Searching sends what you typed to OpenStreetMap.');
    // the second choice is the place already known, and it comes with its point
    await press(field(), 'ArrowDown');
    await press(field(), 'ArrowDown');
    await press(field(), 'Enter');
    expect(session.getState().pages['next']!.properties['w']).toBe(lisbon);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('keeps what is typed as the address when enter is pressed', async () => {
    await show('next');
    await typeInto(field(), '  Central   Park ');
    await press(field(), 'Enter');
    expect(session.getState().pages['next']!.properties['w']).toBe('Central Park');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('looks an address up on openstreetmap only when the search is clicked', async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => [{ display_name: 'Praça do Comércio, Lisboa', lat: '38.7075', lon: '-9.1364' }],
    });
    await show('next');
    await typeInto(field(), 'Praça do Comércio');
    expect(fetchSpy).not.toHaveBeenCalled();
    await act(async () => {
      buttonNamed('Search OpenStreetMap')!.click();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchSpy.mock.calls[0]![0]));
    expect(url.host).toBe('nominatim.openstreetmap.org');
    expect(url.searchParams.get('q')).toBe('Praça do Comércio');
    expect(panel().textContent).toContain('Found on OpenStreetMap');
    await act(async () => {
      buttonNamed('Praça do Comércio, Lisboa')!.click();
    });
    expect(session.getState().pages['next']!.properties['w']).toBe(
      'Praça do Comércio, Lisboa (geo:38.7075,-9.1364)',
    );
  });

  it('says so when openstreetmap can not be reached', async () => {
    fetchSpy.mockRejectedValue(new Error('offline'));
    await show('next');
    await typeInto(field(), 'Somewhere');
    await act(async () => {
      buttonNamed('Search OpenStreetMap')!.click();
    });
    expect(panel().textContent).toContain('OpenStreetMap could not be reached.');
    expect(session.getState().pages['next']!.properties['w']).toBeUndefined();
  });

  it('loads the map only once it is asked for', async () => {
    // the test's page never loads frames, it only says so on the console it was made with
    vi.spyOn(nodeConsole, 'error').mockImplementation(() => {});
    await show('been');
    expect(field().value).toBe('Rua Augusta 10, Lisboa');
    expect(document.querySelector('iframe')).toBeNull();
    await act(async () => {
      buttonNamed('Show map')!.click();
    });
    const map = document.querySelector<HTMLIFrameElement>('iframe.place-map');
    expect(map?.getAttribute('src')).toContain('https://www.openstreetmap.org/export/embed.html?');
    expect(map?.getAttribute('src')).toContain('marker=38.7101%2C-9.1368');
    expect(fetchSpy).not.toHaveBeenCalled();
    // enter on the address as it was keeps its point
    await press(field(), 'Enter');
    expect(session.getState().pages['been']!.properties['w']).toBe(lisbon);
  });

  it('keeps the point when only the spaces of the address change', async () => {
    await show('been');
    await typeInto(field(), ' Rua Augusta  10, Lisboa ');
    const options = [...panel().querySelectorAll('[role="option"]')].map((option) => option.textContent);
    expect(options.some((option) => option?.startsWith('Use'))).toBe(false);
    await press(field(), 'Enter');
    expect(session.getState().pages['been']!.properties['w']).toBe(lisbon);
    // a new address is a new place, its old point is not carried over to it
    await act(async () => {
      root!.render(
        createElement(PlaceInput, {
          prop: where,
          row: session.getState().pages['been']!,
          label: 'Where',
          editable: true,
        }),
      );
    });
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Where"]')!.click();
    });
    await typeInto(field(), 'Rua Augusta 12, Lisboa');
    await press(field(), 'Enter');
    expect(session.getState().pages['been']!.properties['w']).toBe('Rua Augusta 12, Lisboa');
  });

  it('is emptied with clear', async () => {
    await show('been');
    await act(async () => {
      buttonNamed('Clear')!.click();
    });
    expect(session.getState().pages['been']!.properties['w'] ?? null).toBeNull();
  });
});
