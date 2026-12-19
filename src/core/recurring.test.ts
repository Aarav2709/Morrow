import { describe, expect, it } from 'vitest';
import { emptyWorkspace, newPageMeta } from './model';
import type { PageMeta, WorkspaceState } from './model';
import {
  currentPeriod,
  dueRecurrences,
  pageAtPath,
  parseTimeOfDay,
  parseWeekdays,
  periodKey,
  recurrenceOf,
  repeatDatabase,
  timeOfDayText,
  withRecurrence,
} from './recurring';
import { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

function workspace(templateExtra: Record<string, unknown>): WorkspaceState {
  const pages: Record<string, PageMeta> = {};
  const add = (page: Partial<PageMeta> & { id: string; title: string }) => {
    pages[page.id] = { ...newPageMeta({ ...page, parentId: page.parentId ?? null, createdAt: 1 }), ...page };
  };
  add({ id: 'templates', title: 'Templates', kind: 'templates' });
  add({ id: 'review', title: 'Weekly review', parentId: 'templates', extra: templateExtra });
  add({ id: 'work', title: 'Work' });
  add({ id: 'meetings', title: 'Meetings', parentId: 'work' });
  add({ id: 'other', title: 'Meetings' });
  add({
    id: 'tasks',
    title: 'Tasks',
    parentId: 'work',
    kind: 'database',
    database: { properties: [], views: [] },
  });
  return { ...emptyWorkspace(), pages };
}

describe('recurring templates', () => {
  it('names the period a day falls in', () => {
    const wednesday = new Date(2026, 9, 21);
    expect(periodKey('daily', wednesday)).toBe('2026-10-21');
    expect(periodKey('weekly', wednesday)).toBe('2026-10-19');
    expect(periodKey('weekly', new Date(2026, 9, 25))).toBe('2026-10-19');
    expect(periodKey('monthly', wednesday)).toBe('2026-10');
    expect(periodKey('weekdays', new Date(2026, 9, 24))).toBeNull();
  });

  it('is due once per period, into the page it names', () => {
    const now = new Date(2026, 9, 21);
    const state = workspace({ Repeat: 'Weekly', 'repeat-into': '[[Work/Meetings]]' });
    const due = dueRecurrences(state, now);
    expect(due.map((item) => [item.template.id, item.key, item.recurrence.into])).toEqual([
      ['review', '2026-10-19', 'meetings'],
    ]);
    const done = workspace(withRecurrence(state.pages.review!.extra, { 'repeat-last': '2026-10-19' }));
    expect(done.pages.review!.extra).toEqual({
      Repeat: 'Weekly',
      'repeat-into': '[[Work/Meetings]]',
      'repeat-last': '2026-10-19',
    });
    expect(dueRecurrences(done, now)).toEqual([]);
    expect(dueRecurrences(done, new Date(2026, 9, 26))).toHaveLength(1);
  });

  it('finds a page by its path first and its name second', () => {
    const state = workspace({});
    expect(pageAtPath(state, '[[Work/Meetings]]')).toBe('meetings');
    expect(pageAtPath(state, 'meetings')).not.toBeNull();
    expect(pageAtPath(state, '[[Nowhere]]')).toBeNull();
  });

  it('ignores templates without a repeat it understands', () => {
    expect(dueRecurrences(workspace({ repeat: 'hourly' }), new Date())).toEqual([]);
    expect(dueRecurrences(workspace({}), new Date())).toEqual([]);
  });
});

describe('recurring templates on chosen days and from a time', () => {
  it('reads the days and the time however they are written', () => {
    expect(parseWeekdays(['Monday', 'thu', 5])).toEqual([1, 4, 5]);
    expect(parseWeekdays('mon, wednesday')).toEqual([1, 3]);
    expect(parseWeekdays(['7', 'Moonday', 'm', null])).toEqual([0]);
    expect(parseTimeOfDay('09:00')).toBe(540);
    expect(parseTimeOfDay('9:30 pm')).toBe(21 * 60 + 30);
    expect(parseTimeOfDay('12am')).toBe(0);
    expect(parseTimeOfDay(540)).toBe(540);
    expect(parseTimeOfDay('25:00')).toBeNull();
    expect(parseTimeOfDay('soon')).toBeNull();
    expect(timeOfDayText(545)).toBe('09:05');
  });

  it('makes a weekly page on its day, once the time has come', () => {
    const monday = { repeat: 'weekly' as const, on: [1], at: 9 * 60 };
    // monday 19 october 2026, before and after nine
    expect(currentPeriod(monday, new Date(2026, 9, 19, 8, 59))).toBeNull();
    expect(currentPeriod(monday, new Date(2026, 9, 19, 9, 0))).toEqual({
      key: '2026-10-19',
      day: new Date(2026, 9, 19),
    });
    // a monday missed while morrow was closed is still made later that week, but not the next week early
    expect(currentPeriod(monday, new Date(2026, 9, 22, 7))?.key).toBe('2026-10-19');
    expect(currentPeriod(monday, new Date(2026, 9, 26, 8))).toBeNull();
    const twice = { repeat: 'weekly' as const, on: [1, 4], at: null };
    expect(currentPeriod(twice, new Date(2026, 9, 21))?.key).toBe('2026-10-19');
    expect(currentPeriod(twice, new Date(2026, 9, 22))?.key).toBe('2026-10-22');
    expect(currentPeriod(twice, new Date(2026, 9, 25, 23))?.key).toBe('2026-10-22');
    // without days a week is due on its first day morrow is open, and a day from its time
    expect(currentPeriod({ repeat: 'weekly', on: [], at: null }, new Date(2026, 9, 21))?.key).toBe(
      '2026-10-19',
    );
    expect(currentPeriod({ repeat: 'daily', on: [], at: 600 }, new Date(2026, 9, 21, 9))).toBeNull();
    expect(currentPeriod({ repeat: 'daily', on: [], at: 600 }, new Date(2026, 9, 21, 10))?.key).toBe(
      '2026-10-21',
    );
  });

  it('is due on its days from its time, and not again for the same day', () => {
    const extra = { repeat: 'weekly', 'repeat-on': ['monday', 'thursday'], 'repeat-at': '09:00' };
    const state = workspace(extra);
    expect(recurrenceOf(state, state.pages.review!)).toMatchObject({ on: [1, 4], at: 540 });
    expect(dueRecurrences(state, new Date(2026, 9, 22, 8))).toEqual(
      dueRecurrences(state, new Date(2026, 9, 21)),
    );
    const due = dueRecurrences(state, new Date(2026, 9, 22, 9, 30));
    expect(due.map((item) => [item.key, item.day])).toEqual([['2026-10-22', new Date(2026, 9, 22)]]);
    const done = workspace(withRecurrence(extra, { 'repeat-last': '2026-10-22' }));
    expect(dueRecurrences(done, new Date(2026, 9, 23))).toEqual([]);
    // the days only mean something for a weekly template
    const daily = workspace({ ...extra, repeat: 'daily' });
    expect(recurrenceOf(daily, daily.pages.review!)).toMatchObject({ on: [] });
  });

  it('keeps the days and the time through a save and a load of the template', () => {
    const extra = withRecurrence(
      { repeat: 'weekly' },
      { 'repeat-on': ['monday', 'thursday'], 'repeat-at': '09:00' },
    );
    const template = newPageMeta({ id: 'review', parentId: 'templates', title: 'Weekly review', extra });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(template, 'Weekly review', null), extra, null),
      null,
      '',
    );
    const read = readPageText(text);
    expect(read.extra).toEqual(extra);
    const state = workspace(read.extra);
    expect(recurrenceOf(state, state.pages.review!)).toMatchObject({ repeat: 'weekly', on: [1, 4], at: 540 });
  });

  it('makes rows of the database a template is for, unless told to put them elsewhere', () => {
    const forTasks = workspace({ templateFor: '[[Work/Tasks]]', repeat: 'daily' });
    const template = forTasks.pages.review!;
    expect(repeatDatabase(forTasks, template, recurrenceOf(forTasks, template)!)).toBe('tasks');
    const intoTasks = workspace({
      templateFor: '[[Work/Tasks]]',
      repeat: 'daily',
      'repeat-into': '[[Work/Tasks]]',
    });
    expect(repeatDatabase(intoTasks, template, recurrenceOf(intoTasks, intoTasks.pages.review!)!)).toBe(
      'tasks',
    );
    const elsewhere = workspace({
      templateFor: '[[Work/Tasks]]',
      repeat: 'daily',
      'repeat-into': '[[Work/Meetings]]',
    });
    expect(repeatDatabase(elsewhere, template, recurrenceOf(elsewhere, elsewhere.pages.review!)!)).toBeNull();
    const plain = workspace({ repeat: 'daily' });
    expect(repeatDatabase(plain, plain.pages.review!, recurrenceOf(plain, plain.pages.review!)!)).toBeNull();
  });
});
