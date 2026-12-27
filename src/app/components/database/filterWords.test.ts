import { describe, expect, it } from 'vitest';
import { CREATED_PROP, TITLE_PROP } from '../../../core/database';
import type { DatabaseDef, FilterOp, PropValue } from '../../../core/model';
import { groupValueOf } from '../../../core/status';
import { describeFilter, describeFilters, propName } from './filterWords';

const database: DatabaseDef = {
  titleName: 'Dish',
  properties: [
    {
      id: 'stage',
      name: 'Stage',
      type: 'status',
      options: [
        { id: 'idea', name: 'Idea', color: 'gray', group: 'todo' },
        { id: 'made', name: 'Made', color: 'green', group: 'done' },
      ],
    },
    { id: 'price', name: 'Price', type: 'number', options: [], format: 'dollar' },
    { id: 'day', name: 'Day', type: 'date', options: [], dateStyle: 'custom', datePattern: 'YYYY/MM/DD' },
    { id: 'ready', name: 'Ready', type: 'checkbox', options: [] },
  ],
  views: [],
};
const words = (prop: string, op: FilterOp, value: PropValue) =>
  describeFilter({ id: 'f', prop, op, value }, database);

describe('what a filter says on its button', () => {
  it('names the options, any of which will do', () => {
    expect(words('stage', 'is', 'idea')).toBe('Idea');
    expect(words('stage', 'is', ['idea', 'made'])).toBe('Idea or Made');
    expect(words('stage', 'isNot', ['made'])).toBe('is not Made');
    expect(words('stage', 'is', [groupValueOf('done')])).toBe('Complete');
  });

  it('writes values the way their property does', () => {
    expect(words(TITLE_PROP, 'contains', 'soup')).toBe('contains soup');
    expect(words('price', 'gt', 5)).toMatch(/^is greater than .*\$.*5/);
    expect(words('day', 'lt', '2027-01-05')).toBe('is before 2027/01/05');
    expect(words('day', 'between', ['2027-01-05', '2027-01-09'])).toBe('2027/01/05 – 2027/01/09');
    expect(words('ready', 'checked', null)).toBe('is checked');
  });

  it('counts from today in words', () => {
    expect(words('day', 'relative', 'past 2 week')).toBe('2 weeks ago – today');
    expect(words('day', 'relative', 'next 1 month')).toBe('today – in 1 month');
    expect(words('day', 'relative', 'this week')).toBe('this week');
  });

  it('says nothing while it waits, and what it does with no value to compare with', () => {
    expect(words('stage', 'is', [])).toBe('');
    expect(words(TITLE_PROP, 'contains', '')).toBe('');
    expect(words('stage', 'is', null)).toBe('is empty');
    expect(words('price', 'isNot', '')).toBe('is not empty');
  });

  it('writes a group in one line', () => {
    expect(
      describeFilters(
        [
          { id: 'a', prop: 'stage', op: 'is', value: ['idea'] },
          {
            id: 'b',
            match: 'all',
            rules: [
              { id: 'c', prop: 'ready', op: 'checked', value: null },
              { id: 'd', prop: TITLE_PROP, op: 'contains', value: '' },
            ],
          },
        ],
        'any',
        database,
      ),
    ).toBe('Stage: Idea or (Ready: is checked and Dish)');
  });

  it('goes by the name of its property', () => {
    expect(propName(database, TITLE_PROP)).toBe('Dish');
    expect(propName(database, 'stage')).toBe('Stage');
    expect(propName(database, CREATED_PROP)).toBe('Created');
  });
});
