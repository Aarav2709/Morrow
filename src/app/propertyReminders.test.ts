// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyWorkspace, newPageMeta } from '../core/model';
import type { PageMeta, PropDef, WorkspaceState } from '../core/model';
import { describeDateValue } from './dateValues';
import { dueDateReminders } from './propertyReminders';

const due: PropDef = { id: 'due', name: 'Due', type: 'date', options: [], remind: [0, 60] };

function workspace(values: Record<string, string>, prop: PropDef = due): WorkspaceState {
  const pages: Record<string, PageMeta> = {
    db: newPageMeta({
      id: 'db',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      database: { properties: [prop], views: [] },
    }),
  };
  Object.entries(values).forEach(([id, value], order) => {
    pages[id] = newPageMeta({ id, parentId: 'db', title: id, order, properties: { due: value } });
  });
  return { ...emptyWorkspace(), pages };
}

describe('reminders of a date property', () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 0, day, hour, minute).getTime();

  it('go off between the last look and now, an hour before and when the date starts', () => {
    const state = workspace({ Call: '2026-01-05T14:30', Trip: '2026-01-07' });
    const soon = dueDateReminders(state, at(5, 13, 0), at(5, 13, 31), null);
    expect(soon.map((item) => [item.pageId, item.at])).toEqual([['Call', at(5, 13, 30)]]);
    expect(soon[0]!.body).toContain('Due');
    expect(dueDateReminders(state, at(5, 13, 31), at(5, 14, 30), null).map((item) => item.at)).toEqual([
      at(5, 14, 30),
    ]);
    // a date without a time reminds from 9:00 on its day
    expect(dueDateReminders(state, at(7, 7, 0), at(7, 9, 0), null).map((item) => item.at)).toEqual([
      at(7, 8, 0),
      at(7, 9, 0),
    ]);
  });

  it('go off late when morrow was closed, but not for a date that is over', () => {
    const state = workspace({ Call: '2026-01-05T14:30', Trip: '2026-01-07/2026-01-09' });
    const opened = dueDateReminders(state, at(1, 9), at(8, 12), null);
    expect(opened.map((item) => item.pageId)).toEqual(['Trip', 'Trip']);
  });

  it('follow the row when its date changes and stop with a property that has none', () => {
    expect(dueDateReminders(workspace({ Call: '2026-01-06T14:30' }), at(5, 13), at(5, 15), null)).toEqual([]);
    const quiet = { ...due, remind: undefined } as PropDef;
    expect(
      dueDateReminders(workspace({ Call: '2026-01-05T14:30' }, quiet), at(5, 13), at(5, 15), null),
    ).toEqual([]);
  });
});

describe('date reminders of more than one vault', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('./workspace');
    vi.resetModules();
    delete (window as { morrow?: unknown }).morrow;
    localStorage.clear();
  });

  it('that come due while another vault is open go off when their own opens, and stay in the notifications', async () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    (window as { morrow?: unknown }).morrow = { notify };
    // each vault opens in a window started again, as switching between them does
    const openVault = async (vault: string, state: WorkspaceState, hour: number, minute: number) => {
      vi.setSystemTime(new Date(2026, 0, 5, hour, minute));
      vi.resetModules();
      vi.doMock('./workspace', () => ({ getState: () => state }));
      (await import('./platform/vaultStorage')).openVaultStorage(vault);
      (await import('./propertyReminders')).startDateReminders()();
      return (await import('./notifications')).getNotifications();
    };
    const home = workspace({ Call: '2026-01-05T14:30' });
    await openVault('C:/Home', home, 13, 0);
    await openVault('C:/Work', workspace({}), 13, 45);
    expect(notify).not.toHaveBeenCalled();
    const kept = await openVault('C:/Home', home, 14, 0);
    expect(notify.mock.calls).toEqual([['Call', expect.stringContaining('Due'), 'Call']]);
    expect(kept).toMatchObject([
      { kind: 'reminder', title: 'Call', missed: true, read: false, target: { pageId: 'Call' } },
    ]);
    expect(await openVault('C:/Home', home, 14, 1)).toEqual([]);
  });
});

describe('a date property in a cell', () => {
  const prop: PropDef = { id: 'due', name: 'Due', type: 'date', options: [] };

  it('reads in the format picked for the property', () => {
    expect(describeDateValue({ ...prop, dateStyle: 'ymd' }, '2026-01-05')).toBe('2026/01/05');
    expect(describeDateValue({ ...prop, dateStyle: 'dmy' }, '2026-01-05/2026-01-08')).toBe(
      '05/01/2026 → 08/01/2026',
    );
    expect(
      describeDateValue({ ...prop, dateStyle: 'custom', datePattern: 'YYYY [week of] D' }, '2026-01-05'),
    ).toBe('2026 week of 5');
    expect(describeDateValue(prop, 'whenever')).toBe('whenever');
  });

  it('shows its times on the clock picked, a range within a day naming the day once', () => {
    expect(
      describeDateValue({ ...prop, dateStyle: 'ymd', timeStyle: '24h' }, '2026-01-05T09:00/2026-01-05T17:30'),
    ).toBe('2026/01/05 09:00 → 17:30');
    expect(describeDateValue({ ...prop, dateStyle: 'ymd', timeStyle: '12h' }, '2026-01-05T17:30')).toMatch(
      /^2026\/01\/05 5:30\s?PM$/i,
    );
    expect(
      describeDateValue({ ...prop, dateStyle: 'custom', datePattern: 'D/M HH:mm' }, '2026-01-05T17:30'),
    ).toBe('5/1 17:30');
  });

  it('names the time zone its times are in', () => {
    expect(
      describeDateValue({ ...prop, dateStyle: 'ymd', timeStyle: '24h', timeZone: 'UTC' }, '2026-01-05T09:00'),
    ).toBe('2026/01/05 09:00 UTC');
    expect(describeDateValue({ ...prop, dateStyle: 'ymd', timeZone: 'UTC' }, '2026-01-05')).toBe(
      '2026/01/05',
    );
    // a zone written by hand that this computer doesn't know shows by its name instead of breaking the cell
    expect(
      describeDateValue(
        { ...prop, dateStyle: 'ymd', timeStyle: '24h', timeZone: 'Mars/Olympus_Mons' },
        '2026-01-05T09:00',
      ),
    ).toBe('2026/01/05 09:00 Mars/Olympus_Mons');
  });
});
