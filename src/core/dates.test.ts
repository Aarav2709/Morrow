import { describe, expect, it } from 'vitest';
import { formulaAs } from './automations';
import { computeFormula } from './formula';
import { convertValue, inferType, matchesFilter, parseCellValue, sortRows } from './database';
import {
  cleanReminds,
  dateDays,
  dateEnd,
  dateOver,
  dateStart,
  formatDateValue,
  moveDateValue,
  parseDateValue,
  parseLooseDate,
  readDateText,
  remindMoments,
  withDateDays,
} from './dates';
import { eventsToIcs } from './ics';
import { newPageMeta } from './model';
import type { DatabaseDef, PageMeta, PropDef, PropValue } from './model';
import { inferFrontmatterType } from './properties';

const prop: PropDef = { id: 'due', name: 'Due', type: 'date', options: [] };
const database: DatabaseDef = { properties: [prop], views: [] };
const row = (id: string, due: PropValue): PageMeta =>
  newPageMeta({ id, parentId: 'db', title: id, properties: due === null ? {} : { due } });

describe('date values', () => {
  it('read a day, a day and a time, and ranges of them', () => {
    expect(parseDateValue('2026-01-05')).toEqual({
      start: '2026-01-05',
      startTime: null,
      end: null,
      endTime: null,
    });
    expect(parseDateValue('2026-01-05T14:30')).toMatchObject({ start: '2026-01-05', startTime: '14:30' });
    expect(parseDateValue('2026-01-05 14:30:15')).toMatchObject({ startTime: '14:30' });
    expect(parseDateValue('2026-01-05T09:00/2026-01-05T10:30')).toEqual({
      start: '2026-01-05',
      startTime: '09:00',
      end: '2026-01-05',
      endTime: '10:30',
    });
    expect(parseDateValue('2026-01-05/2026-01-08')).toMatchObject({ end: '2026-01-08', endTime: null });
  });

  it('are not read from words, days that do not exist or times with a zone', () => {
    for (const text of ['next tuesday', '2026-02-31', '2026-01-05T25:00', '2026-01-05T09:00Z', 'a/b/c', ''])
      expect(parseDateValue(text)).toBeNull();
    expect(parseDateValue(5)).toBeNull();
  });

  it('are written back the same way, an end that is the start left out', () => {
    for (const text of [
      '2026-01-05',
      '2026-01-05T14:30',
      '2026-01-05/2026-01-08',
      '2026-01-05T09:00/2026-01-06T10:00',
    ])
      expect(formatDateValue(parseDateValue(text)!)).toBe(text);
    expect(formatDateValue({ start: '2026-01-05', startTime: null, end: '2026-01-05', endTime: null })).toBe(
      '2026-01-05',
    );
  });

  it('are kept from a file exactly as written', () => {
    expect(readDateText(' 2026-01-05 09:00:00 ')).toBe('2026-01-05 09:00:00');
    expect(readDateText(new Date(Date.UTC(2026, 0, 5)))).toBe('2026-01-05');
    expect(readDateText(20260105)).toBeNull();
  });

  it('with a time zone are read as the time here, midnight as the day that is written', () => {
    const here = new Date(Date.UTC(2026, 0, 5, 9, 30));
    const pad = (n: number) => String(n).padStart(2, '0');
    const local = `2026-01-${pad(here.getDate())}T${pad(here.getHours())}:${pad(here.getMinutes())}`;
    for (const text of [
      '2026-01-05T09:30Z',
      '2026-01-05T09:30:00.000Z',
      '2026-01-05T15:00:00+05:30',
      '2026-01-05 07:30:15 -0200',
    ])
      expect(readDateText(text)).toBe(local);
    for (const text of ['2026-01-05T00:00:00Z', '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00+05:30'])
      expect(readDateText(text)).toBe('2026-01-05');
    for (const text of ['2026-02-31T09:30Z', '2026-01-05T25:00Z', '2026-01-05Z', '2026-01-05T09:30 CET'])
      expect(readDateText(text)).toBeNull();
  });

  it('know the days they start and end on and every day between', () => {
    expect(dateStart('2026-01-05T09:00/2026-01-07T10:00')).toBe('2026-01-05');
    expect(dateEnd('2026-01-05T09:00/2026-01-07T10:00')).toBe('2026-01-07');
    expect(dateEnd('2026-01-05T09:00')).toBe('2026-01-05');
    expect(dateDays('2026-01-30/2026-02-02')).toEqual([
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
    ]);
    expect(dateDays('2026-01-05T09:00')).toEqual(['2026-01-05']);
    expect(dateDays('2026-01-01/2027-01-01', 10)).toHaveLength(10);
    // a calendar month shows the days of a range begun long before it
    expect(dateDays('2025-06-01/2026-03-02', 42, '2026-02-23')).toEqual([
      '2026-02-23',
      '2026-02-24',
      '2026-02-25',
      '2026-02-26',
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
    expect(dateDays('2026-01-05', 42, '2026-01-26')).toEqual([]);
    expect(dateDays('2026-02-01', 42, '2026-01-26')).toEqual(['2026-02-01']);
    expect(dateDays('soon')).toEqual([]);
  });

  it('move to another day keeping their times and length', () => {
    expect(moveDateValue('2026-01-05T09:00', '2026-01-09')).toBe('2026-01-09T09:00');
    expect(moveDateValue('2026-01-05/2026-01-07', '2026-03-30')).toBe('2026-03-30/2026-04-01');
    // picked up by its second day, it moves by as many days as it was dragged
    expect(moveDateValue('2026-01-05/2026-01-07', '2026-01-10', '2026-01-06')).toBe('2026-01-09/2026-01-11');
    expect(moveDateValue(null, '2026-01-05')).toBe('2026-01-05');
  });

  it('get new days for their start and end keeping their times', () => {
    expect(withDateDays('2026-01-05T09:00', '2026-01-06', '2026-01-06')).toBe('2026-01-06T09:00');
    expect(withDateDays('2026-01-05T09:00', '2026-01-06', '2026-01-08')).toBe(
      '2026-01-06T09:00/2026-01-08T09:00',
    );
    expect(withDateDays('2026-01-05/2026-01-07', '2026-01-05', '2026-01-10')).toBe('2026-01-05/2026-01-10');
    expect(withDateDays(null, '2026-01-05', '2026-01-04')).toBe('2026-01-05');
  });

  it('are read from what spreadsheets and notion write', () => {
    expect(parseLooseDate('2026-01-05T14:30')).toBe('2026-01-05T14:30');
    expect(parseLooseDate('January 5, 2026')).toBe('2026-01-05');
    expect(parseLooseDate('January 5, 2026 2:30 PM')).toBe('2026-01-05T14:30');
    expect(parseLooseDate('January 5, 2026 → January 8, 2026')).toBe('2026-01-05/2026-01-08');
    expect(parseLooseDate('whenever')).toBeNull();
    expect(parseCellValue(prop, 'January 5, 2026 9:00 AM → January 5, 2026 10:30 AM')).toBe(
      '2026-01-05T09:00/2026-01-05T10:30',
    );
    expect(inferType(['January 5, 2026 → January 8, 2026', '2026-02-01'])).toBe('date');
  });
});

describe('date properties', () => {
  it('filter a date by the day it is on, whatever its time, and a range by every day it covers', () => {
    const timed = row('a', '2026-01-05T14:30');
    const range = row('b', '2026-01-04/2026-01-06');
    const rule = (op: 'is' | 'gt' | 'lt', value: string) => ({ id: 'f', prop: 'due', op, value });
    expect(matchesFilter(timed, rule('is', '2026-01-05'), database)).toBe(true);
    expect(matchesFilter(range, rule('is', '2026-01-05'), database)).toBe(true);
    expect(matchesFilter(range, rule('is', '2026-01-07'), database)).toBe(false);
    expect(matchesFilter(timed, rule('gt', '2026-01-05'), database)).toBe(false);
    expect(matchesFilter(timed, rule('lt', '2026-01-06'), database)).toBe(true);
    expect(matchesFilter(timed, rule('gt', '2026-01-04'), database)).toBe(true);
  });

  it('sort a day before its times and those by their time', () => {
    const rows = [
      row('c', '2026-01-05T14:30'),
      row('b', '2026-01-05T09:00/2026-01-09'),
      row('a', '2026-01-05'),
    ];
    expect(sortRows(rows, [{ prop: 'due', dir: 'asc' }], database).map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('keep a time and an end when another type becomes a date', () => {
    const text: PropDef = { id: 'due', name: 'Due', type: 'text', options: [] };
    expect(convertValue(text, prop, '2026-01-05T09:00/2026-01-05T10:00')).toBe(
      '2026-01-05T09:00/2026-01-05T10:00',
    );
    expect(convertValue(text, prop, '2026-01-05 and more')).toBe('2026-01-05');
  });

  it('take a formula date with its time', () => {
    expect(formulaAs(prop, '2026-01-05T14:30')).toBe('2026-01-05T14:30');
    expect(formulaAs(prop, '2026-01-05 is a monday')).toBe('2026-01-05');
    expect(formulaAs(prop, 'soon')).toBeUndefined();
  });

  it('give formulas the start and the end of a range', () => {
    const value = '2026-01-05T09:00/2026-01-08T10:30';
    const run = (formula: string) => computeFormula(formula, () => value).value;
    expect(run('dateStart(prop("Due"))')).toBe('2026-01-05T09:00');
    expect(run('dateEnd(prop("Due"))')).toBe('2026-01-08T10:30');
    expect(run('dateBetween(dateEnd(prop("Due")), dateStart(prop("Due")), "days")')).toBe(3);
  });

  it('are found among frontmatter values, also with a zone', () => {
    expect(inferFrontmatterType(['2026-01-05T09:00', '2026-01-05/2026-01-08'])).toBe('date');
    expect(inferFrontmatterType(['2026-01-05T09:00:00Z', '2026-01-06T09:00:00+02:00'])).toBe('date');
  });

  it('go out to a calendar file with their time, end and zone', () => {
    const text = eventsToIcs(
      'Plans',
      [
        {
          uid: 'a',
          date: '2026-01-05',
          time: '09:00',
          end: '2026-01-05',
          endTime: '10:30',
          timeZone: 'Europe/Lisbon',
          title: 'Talk',
          description: '',
        },
        { uid: 'b', date: '2026-01-05', time: null, end: '2026-01-08', title: 'Trip', description: '' },
      ],
      new Date(Date.UTC(2026, 0, 1)),
    );
    expect(text).toContain(
      'DTSTART;TZID=Europe/Lisbon:20260105T090000\r\nDTEND;TZID=Europe/Lisbon:20260105T103000',
    );
    expect(text).toContain('DTSTART;VALUE=DATE:20260105\r\nDTEND;VALUE=DATE:20260109');
  });
});

describe('date reminders', () => {
  // a clock with no zone of its own, so the moments are easy to read
  const moment = (year: number, month: number, day: number, hour: number, minute: number) =>
    Date.UTC(year, month, day, hour, minute);
  const reminding: PropDef = { ...prop, remind: [0, 60, 1440] };

  it('go off before the time a date starts, or before 9:00 on a day without one', () => {
    expect(remindMoments(reminding, '2026-01-05T14:30', moment, null)).toEqual([
      Date.UTC(2026, 0, 5, 14, 30),
      Date.UTC(2026, 0, 5, 13, 30),
      Date.UTC(2026, 0, 4, 14, 30),
    ]);
    expect(remindMoments(reminding, '2026-01-05/2026-01-08', moment, null)[0]).toBe(Date.UTC(2026, 0, 5, 9));
    expect(remindMoments(prop, '2026-01-05', moment, null)).toEqual([]);
    expect(remindMoments(reminding, 'soon', moment, null)).toEqual([]);
  });

  it('use the zone of the property before the one given', () => {
    const zones: Array<string | null> = [];
    const spy = (y: number, m: number, d: number, h: number, min: number, zone: string | null) => {
      zones.push(zone);
      return moment(y, m, d, h, min);
    };
    remindMoments({ ...reminding, timeZone: 'Asia/Tokyo' }, '2026-01-05', spy, 'Europe/Lisbon');
    remindMoments(reminding, '2026-01-05', spy, 'Europe/Lisbon');
    expect(zones).toEqual(['Asia/Tokyo', 'Europe/Lisbon']);
  });

  it('know when a date is over', () => {
    expect(dateOver(prop, '2026-01-05', moment, null)).toBe(Date.UTC(2026, 0, 5, 23, 59));
    expect(dateOver(prop, '2026-01-05T09:00/2026-01-06T10:00', moment, null)).toBe(Date.UTC(2026, 0, 6, 10));
  });

  it('are whole minutes before, each once, in order', () => {
    expect(cleanReminds([1440, 0, 0, -5, 1.5, 'x', 10_000_000, 60])).toEqual([0, 60, 1440]);
    expect(cleanReminds('60')).toEqual([]);
  });
});
