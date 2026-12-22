import { describe, expect, it } from 'vitest';
import { convertValue, formatNumber, formatTotal, formatValue, matchesFilter, progressMax } from './database';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { DatabaseDef, PropDef } from './model';
import { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const prop = (extra: Partial<PropDef> = {}): PropDef => ({
  id: 'amount',
  name: 'Amount',
  type: 'number',
  options: [],
  ...extra,
});

// intl puts a no-break space between some currencies and their number, plain spaces read better in tests
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');

describe('number formats', () => {
  it('reads a number as typed, with commas, as a percent or as money', () => {
    expect(formatNumber(1234.5, {}, 'en-US')).toBe('1234.5');
    expect(formatNumber(1234.5, { format: 'number' }, 'en-US')).toBe('1234.5');
    expect(formatNumber(1234.5, { format: 'commas' }, 'en-US')).toBe('1,234.5');
    expect(formatNumber(1234.5, { format: 'dollar' }, 'en-US')).toBe('$1,234.50');
    expect(formatNumber(1234.5, { format: 'real' }, 'en-US')).toBe('R$1,234.50');
    expect(formatNumber(1234.5, { format: 'euro' }, 'en-US')).toBe('€1,234.50');
    expect(formatNumber(1234.5, { format: 'pound' }, 'en-US')).toBe('£1,234.50');
    expect(formatNumber(1234.5, { format: 'yen' }, 'en-US')).toBe('¥1,235');
  });

  it('reads a percent as a share of 1, as notion and spreadsheets do', () => {
    expect(formatNumber(0.5, { format: 'percent' }, 'en-US')).toBe('50%');
    expect(formatNumber(0.125, { format: 'percent' }, 'en-US')).toBe('12.5%');
    expect(formatNumber(1 / 3, { format: 'percent' }, 'en-US')).toBe('33.33%');
  });

  it('keeps as many decimal places as the property asks for', () => {
    expect(formatNumber(2.5, { decimals: 2 }, 'en-US')).toBe('2.50');
    expect(formatNumber(2.567, { format: 'commas', decimals: 1 }, 'en-US')).toBe('2.6');
    expect(formatNumber(1234.5, { format: 'real', decimals: 0 }, 'en-US')).toBe('R$1,235');
    expect(formatNumber(0.5, { format: 'percent', decimals: 1 }, 'en-US')).toBe('50.0%');
  });

  it('writes currencies the way the language does', () => {
    expect(plain(formatNumber(1234.5, { format: 'real' }, 'pt-BR'))).toBe('R$ 1.234,50');
    expect(plain(formatNumber(1234.5, { format: 'euro' }, 'es-ES'))).toBe('1234,50 €');
  });

  it('formats numbers and the numbers of formulas, and leaves plain numbers as they were', () => {
    expect(formatValue(prop(), 1234.5)).toBe('1234.5');
    expect(formatValue(prop({ format: 'dollar' }), 1234.5, 'en-US')).toBe('$1,234.50');
    const formula: PropDef = { ...prop({ format: 'percent' }), type: 'formula', formula: '1/4' };
    expect(formatValue(formula, 0.25, 'en-US')).toBe('25%');
    expect(formatValue({ ...formula, format: undefined }, 0.1 + 0.2)).toBe('0.3');
    expect(formatValue(formula, 'words')).toBe('words');
  });

  it('formats totals in the column’s own format', () => {
    expect(formatTotal(1234.567, undefined, 'en-US')).toBe('1,234.57');
    expect(formatTotal(1234.567, prop({ format: 'euro' }), 'en-US')).toBe('€1,234.57');
    expect(formatTotal(0.75, prop({ format: 'percent' }), 'en-US')).toBe('75%');
  });

  it('fills a bar out of 100, or out of 1 for a percent, unless told otherwise', () => {
    expect(progressMax(prop())).toBe(100);
    expect(progressMax(prop({ format: 'percent' }))).toBe(1);
    expect(progressMax(prop({ format: 'percent', max: 200 }))).toBe(200);
    expect(progressMax(prop({ max: 8 }))).toBe(8);
  });

  it('keeps the number itself when a formatted number becomes text or a choice', () => {
    const money = prop({ format: 'real' });
    expect(convertValue(money, { ...prop(), type: 'text' }, 1234.5)).toBe('1234.5');
    expect(convertValue(money, { ...prop(), type: 'number' }, 1234.5)).toBe(1234.5);
  });

  it('still filters numbers by their value, whatever they look like', () => {
    const database: DatabaseDef = { properties: [prop({ format: 'real' })], views: [] };
    const row = newPageMeta({ id: 'r', parentId: 'db', properties: { amount: 1234.5 } });
    expect(matchesFilter(row, { id: 'f', prop: 'amount', op: 'is', value: 1234.5 }, database)).toBe(true);
    expect(matchesFilter(row, { id: 'f', prop: 'amount', op: 'gt', value: 1000 }, database)).toBe(true);
  });
});

describe('number formats in files', () => {
  const roundTrip = (database: DatabaseDef) => {
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Budget', kind: 'database', database });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(page, 'Budget', null), {}, null),
      null,
      '',
    );
    return { text, database: readPageText(text).database };
  };

  it('keeps the format, decimals, ring, colour and maximum of a number', () => {
    const properties: PropDef[] = [
      prop({ format: 'real', decimals: 2, display: 'ring', color: 'green', max: 5000 }),
      {
        ...prop({ format: 'percent', display: 'bar', color: 'red' }),
        id: 'done',
        name: 'Done',
        type: 'formula',
      },
    ];
    properties[1]!.formula = 'prop("Amount") / 5000';
    const { text, database } = roundTrip({ properties, views: [] });
    expect(text).toContain('format: real');
    expect(text).toContain('display: ring');
    expect(text).toContain('color: green');
    expect(database?.properties).toEqual(properties);
  });

  it('writes nothing for the defaults, so older files stay as they were', () => {
    const { text, database } = roundTrip({
      properties: [prop({ display: 'bar' }), { ...prop({ display: 'bar', format: 'percent' }), id: 'p' }],
      views: [],
    });
    expect(text).not.toContain('max:');
    expect(text).not.toContain('color:');
    expect(text).not.toContain('decimals:');
    expect(database?.properties[0]).toEqual(prop({ display: 'bar' }));
    expect(database?.properties[1]).toEqual({ ...prop({ display: 'bar', format: 'percent' }), id: 'p' });
    expect(roundTrip(database!).text).toBe(text);
  });

  it('keeps a chosen total and colour while the number shows plainly, and a total equal to a default', () => {
    // 100 is the default for a plain number but not for a percent, so it has to be kept for a later change
    const properties = [prop({ max: 100, color: 'green' }), { ...prop({ max: 1 }), id: 'p' }];
    const { text, database } = roundTrip({ properties, views: [] });
    expect(text).toContain('max: 100');
    expect(database?.properties).toEqual(properties);
    const asPercent = { ...database!.properties[0]!, format: 'percent' as const, display: 'ring' as const };
    expect(progressMax(asPercent)).toBe(100);
  });

  it('drops formats a file gets wrong, or that a property of another type has', () => {
    const database = normalizeDatabase({
      properties: [
        {
          id: 'a',
          name: 'A',
          type: 'number',
          format: 'bitcoin',
          decimals: 12,
          display: 'pie',
          color: 'mauve',
        },
        { id: 'b', name: 'B', type: 'number', format: 'number', decimals: 1.5, max: -3 },
        {
          id: 'c',
          name: 'C',
          type: 'text',
          format: 'dollar',
          decimals: 2,
          display: 'ring',
          color: 'red',
          max: 5,
        },
        {
          id: 'd',
          name: 'D',
          type: 'number',
          format: 'yen',
          decimals: 0,
          display: 'ring',
          color: 'blue',
          max: 9,
        },
      ],
      views: [],
    });
    expect(
      database!.properties.map(({ id, name: _name, type: _type, options: _options, ...rest }) => ({
        id,
        ...rest,
      })),
    ).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
      { id: 'd', format: 'yen', decimals: 0, display: 'ring', color: 'blue', max: 9 },
    ]);
  });
});
