import { describe, expect, it } from 'vitest';
import { describeDateValue, readPattern } from './dateValues';
import type { PropDef } from '../core/model';

describe('a date property in a format of its own', () => {
  it('takes a pattern typed in small letters', () => {
    expect(readPattern('dd/mm/yyyy')).toBe('DD/MM/YYYY');
    expect(readPattern('d mmm yy')).toBe('D MMM YY');
    expect(readPattern('yyyymmdd')).toBe('YYYYMMDD');
    expect(readPattern('dddd, d mmmm')).toBe('dddd, D MMMM');
  });

  it('keeps minutes after the hour, and the words around the date', () => {
    expect(readPattern('dd/mm/yyyy hh:mm')).toBe('DD/MM/YYYY HH:mm');
    expect(readPattern('ddd D MMM YYYY HH:mm')).toBe('ddd D MMM YYYY HH:mm');
    expect(readPattern('D de MMMM [dd mm]')).toBe('D de MMMM [dd mm]');
  });

  it('shows the date the way the pattern says', () => {
    const prop: PropDef = { id: 'due', name: 'Due', type: 'date', options: [], dateStyle: 'custom' };
    expect(describeDateValue({ ...prop, datePattern: 'dd/mm/yyyy' }, '2027-01-06')).toBe('06/01/2027');
    expect(describeDateValue({ ...prop, datePattern: 'YYYY.MM.DD' }, '2027-01-06')).toBe('2027.01.06');
    // back to the pattern it starts with when there is nothing left of it
    expect(describeDateValue({ ...prop, datePattern: '' }, '2027-01-06')).toContain('2027');
  });
});
