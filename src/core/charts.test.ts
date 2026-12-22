import { describe, expect, it } from 'vitest';
import {
  chartData,
  chartMeasure,
  chartPaints,
  chartTotalsFor,
  chartWithout,
  dateBucket,
  MAX_CHART_CATEGORIES,
  niceTicks,
  OTHER_CATEGORY,
} from './charts';
import { CREATED_PROP, dayNumber, defaultChart, newView, TITLE_PROP } from './database';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { ChartDef, DatabaseDef, PageMeta, PropValue, ViewDef } from './model';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const database: DatabaseDef = {
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'todo', name: 'To do', color: 'gray' },
        { id: 'doing', name: 'Doing', color: 'blue' },
        { id: 'done', name: 'Done', color: 'green' },
      ],
    },
    {
      id: 'tags',
      name: 'Tags',
      type: 'multiSelect',
      options: [
        { id: 'home', name: 'Home', color: 'orange' },
        { id: 'work', name: 'Work', color: 'purple' },
      ],
    },
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'due', name: 'Due', type: 'date', options: [] },
    { id: 'note', name: 'Note', type: 'text', options: [] },
    { id: 'flag', name: 'Flag', type: 'checkbox', options: [] },
  ],
  views: [],
};

const row = (id: string, properties: Record<string, PropValue>, title = id): PageMeta =>
  newPageMeta({ id, parentId: 'db', title, properties });

const rows = [
  row('a', { status: 'todo', tags: ['home'], hours: 2, due: '2026-01-05', flag: true }),
  row('b', { status: 'done', tags: ['home', 'work'], hours: 4, due: '2026-03-20' }),
  row('c', { status: 'done', tags: ['work'], hours: 6, due: '2026-03-02', note: 'later' }),
  row('d', { hours: 1 }),
];

const chart = (patch: Partial<ChartDef>): ChartDef => ({ kind: 'bar', x: 'status', y: 'count', ...patch });

describe('a chart', () => {
  it('counts the rows of each option in the order and colours of the options', () => {
    const data = chartData(rows, chart({}), database)!;
    expect(data.axis).toBe('option');
    expect(data.categories.map((category) => [category.key, category.color])).toEqual([
      ['todo', 'gray'],
      ['doing', 'blue'],
      ['done', 'green'],
      // rows without a value come last
      [null, 'gray'],
    ]);
    expect(data.series).toHaveLength(1);
    expect(data.series[0]!.values).toEqual([1, 0, 2, 1]);
  });

  it('leaves out the bars that come to nothing when asked', () => {
    const data = chartData(rows, chart({ omitEmpty: true }), database)!;
    expect(data.categories.map((category) => category.key)).toEqual(['todo', 'done', null]);
    expect(data.series[0]!.values).toEqual([1, 2, 1]);
  });

  it('counts a row in each of its multi-select values', () => {
    const data = chartData(rows, chart({ x: 'tags' }), database)!;
    expect(data.categories.map((category) => category.key)).toEqual(['home', 'work', null]);
    expect(data.series[0]!.values).toEqual([2, 2, 1]);
  });

  it('works out a total over a property for each bar', () => {
    const summed = chartData(rows, chart({ y: 'sum', yProp: 'hours' }), database)!;
    expect(summed.y).toBe('sum');
    expect(summed.series[0]!.values).toEqual([2, 0, 10, 1]);
    const averaged = chartData(rows, chart({ y: 'average', yProp: 'hours', omitEmpty: true }), database)!;
    expect(averaged.series[0]!.values).toEqual([2, 5, 1]);
  });

  it('counts the rows again when the total it picks no longer fits', () => {
    expect(chartMeasure(chart({ y: 'sum', yProp: 'gone' }), database)).toEqual({ y: 'count', yProp: null });
    expect(chartMeasure(chart({ y: 'sum', yProp: 'note' }), database)).toEqual({ y: 'count', yProp: null });
    expect(chartMeasure(chart({ y: 'filled', yProp: 'note' }), database)).toEqual({
      y: 'filled',
      yProp: 'note',
    });
    // a date's earliest day is no height for a bar
    expect(chartTotalsFor('date')).not.toContain('min');
    expect(chartTotalsFor('number')).toContain('median');
  });

  it('splits each bar into series by a second property', () => {
    const data = chartData(rows, chart({ series: 'tags', y: 'sum', yProp: 'hours' }), database)!;
    expect(data.split).toBe(true);
    expect(data.series.map((item) => [item.key, item.color])).toEqual([
      ['home', 'orange'],
      ['work', 'purple'],
      [null, 'gray'],
    ]);
    // to do, doing, done, no status
    expect(data.series[0]!.values).toEqual([2, 0, 4, 0]);
    expect(data.series[1]!.values).toEqual([0, 0, 10, 0]);
    expect(data.series[2]!.values).toEqual([0, 0, 0, 1]);
  });

  it('draws a donut as one ring, without series', () => {
    const data = chartData(rows, chart({ kind: 'donut', series: 'tags' }), database)!;
    expect(data.split).toBe(false);
    expect(data.series).toHaveLength(1);
  });

  it('splits a checkbox into not checked and checked', () => {
    const data = chartData(rows, chart({ x: 'flag' }), database)!;
    expect(data.axis).toBe('checkbox');
    expect(data.categories.map((category) => category.key)).toEqual(['false', 'true']);
    expect(data.series[0]!.values).toEqual([3, 1]);
  });

  it('puts dates together by month, with the months between drawn as nothing', () => {
    const data = chartData(rows, chart({ x: 'due', kind: 'line' }), database)!;
    expect(data.axis).toBe('date');
    // a row without a date has no place along the dates
    expect(data.categories.map((category) => category.key)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(data.series[0]!.values).toEqual([1, 0, 2]);
    const byYear = chartData(rows, chart({ x: 'due', dateUnit: 'year' }), database)!;
    expect(byYear.categories.map((category) => category.key)).toEqual(['2026']);
  });

  it('starts weeks on monday', () => {
    // 2026-03-02 is a monday, 2026-03-08 the sunday after it
    expect(dateBucket(dayNumber('2026-03-02')!, 'week')).toBe('2026-03-02');
    expect(dateBucket(dayNumber('2026-03-08')!, 'week')).toBe('2026-03-02');
    expect(dateBucket(dayNumber('2026-03-09')!, 'week')).toBe('2026-03-09');
    expect(dateBucket(dayNumber('1969-12-31')!, 'week')).toBe('1969-12-29');
    const data = chartData(rows, chart({ x: 'due', dateUnit: 'week' }), database)!;
    expect(data.categories[0]!.key).toBe('2026-01-05');
    expect(data.categories.at(-1)!.key).toBe('2026-03-16');
  });

  it('goes by when rows were made', () => {
    const made = [
      newPageMeta({ id: 'x', parentId: 'db', createdAt: new Date(2026, 4, 3, 12).getTime() }),
      newPageMeta({ id: 'y', parentId: 'db', createdAt: new Date(2026, 4, 30, 12).getTime() }),
    ];
    const data = chartData(made, chart({ x: CREATED_PROP, dateUnit: 'month' }), database)!;
    expect(data.categories.map((category) => category.key)).toEqual(['2026-05']);
    expect(data.series[0]!.values).toEqual([2]);
  });

  it('goes by text and numbers in their order, or by size', () => {
    const byHours = chartData(rows, chart({ x: 'hours' }), database)!;
    expect(byHours.axis).toBe('value');
    expect(byHours.categories.map((category) => category.key)).toEqual(['1', '2', '4', '6']);
    const named = [row('p', {}, 'Pear'), row('q', {}, 'apple'), row('r', {}, 'Pear'), row('s', {}, '')];
    // a row with no name goes by the name it is shown with
    const byName = chartData(named, chart({ x: TITLE_PROP }), database)!;
    expect(byName.categories.map((category) => category.key)).toEqual(['apple', 'Pear', 'Untitled']);
    const sorted = chartData(named, chart({ x: TITLE_PROP, sort: 'high' }), database)!;
    expect(sorted.categories.map((category) => category.key)).toEqual(['Pear', 'apple', 'Untitled']);
    expect(sorted.series[0]!.values).toEqual([2, 1, 1]);
    const low = chartData(rows, chart({ sort: 'low' }), database)!;
    expect(low.categories.map((category) => category.key)).toEqual(['doing', 'todo', null, 'done']);
  });

  it('puts too many values together as other', () => {
    const many = Array.from({ length: MAX_CHART_CATEGORIES + 5 }, (_item, index) =>
      row(`r${index}`, { note: `n${index}` }),
    );
    many.push(row('extra', { note: 'n3' }));
    const data = chartData(many, chart({ x: 'note' }), database)!;
    expect(data.categories).toHaveLength(MAX_CHART_CATEGORIES);
    expect(data.categories.at(-1)!.key).toBe(OTHER_CATEGORY);
    // the largest value is kept and the rows of the rest are counted together
    expect(data.categories.some((category) => category.key === 'n3')).toBe(true);
    const sum = data.series[0]!.values.reduce<number>((total, value) => total + (value ?? 0), 0);
    expect(sum).toBe(many.length);
  });

  it('puts the numbers of a formula in order of their size', () => {
    const formula: DatabaseDef = {
      ...database,
      properties: [
        ...database.properties,
        { id: 'f', name: 'F', type: 'formula', options: [], formula: 'prop("Hours")' },
      ],
    };
    const numbers = [
      row('p', { hours: 1.5 }),
      row('q', { hours: 1.25 }),
      row('r', { hours: -5 }),
      row('s', { hours: 3 }),
    ];
    const data = chartData(numbers, chart({ x: 'f' }), formula)!;
    expect(data.categories.map((category) => category.key)).toEqual(['-5', '1.25', '1.5', '3']);
  });

  it('draws a formula that comes to true or false as a checkbox', () => {
    const formula: DatabaseDef = {
      ...database,
      properties: [
        ...database.properties,
        { id: 'f', name: 'F', type: 'formula', options: [], formula: 'prop("Hours") > 2' },
      ],
    };
    const data = chartData(rows, chart({ x: 'f' }), formula)!;
    expect(data.axis).toBe('checkbox');
    expect(data.categories.map((category) => category.key)).toEqual(['false', 'true']);
    expect(data.series[0]!.values).toEqual([2, 2]);
  });

  it('lets go of a property once it is deleted', () => {
    const full = chart({ x: 'due', y: 'sum', yProp: 'hours', series: 'status', dateUnit: 'week' });
    expect(chartWithout(full, 'due')).toEqual({ ...full, x: null });
    expect(chartWithout(full, 'hours')).toEqual({
      kind: 'bar',
      x: 'due',
      y: 'count',
      series: 'status',
      dateUnit: 'week',
    });
    expect(chartWithout(full, 'status')).toEqual({
      kind: 'bar',
      x: 'due',
      y: 'sum',
      yProp: 'hours',
      dateUnit: 'week',
    });
    expect(chartWithout(full, 'note')).toEqual(full);
  });

  it('has nothing to draw until its x axis is picked', () => {
    expect(chartData(rows, chart({ x: null }), database)).toBeNull();
    expect(chartData(rows, chart({ x: 'gone' }), database)).toBeNull();
  });
});

describe('chart colours', () => {
  it('take the options own colours on auto, and one colour for bars that have none', () => {
    expect(chartPaints('auto', ['green', 'red'], false)).toEqual([
      { color: 'green', shade: 1 },
      { color: 'red', shade: 1 },
    ]);
    expect(chartPaints(undefined, [null, null], false)).toEqual([
      { color: 'blue', shade: 1 },
      { color: 'blue', shade: 1 },
    ]);
    expect(chartPaints('auto', [null, null], true).map((paint) => paint.color)).toEqual(['blue', 'orange']);
  });

  it('go round every colour when colourful, and give shades of one colour otherwise', () => {
    expect(chartPaints('colorful', ['gray', 'gray'], false).map((paint) => paint.color)).toEqual([
      'blue',
      'orange',
    ]);
    expect(chartPaints('purple', ['gray', 'red', 'blue'], true)).toEqual([
      { color: 'purple', shade: 1 },
      { color: 'purple', shade: 0.68 },
      { color: 'purple', shade: 0.35 },
    ]);
    expect(chartPaints('colorless', [null], false)).toEqual([{ color: 'gray', shade: 1 }]);
  });

  it('colour the series of a split chart rather than its bars', () => {
    const data = chartData(rows, chart({ series: 'status', x: 'tags', palette: 'red' }), database)!;
    expect(data.series.map((item) => item.color)).toEqual(['red', 'red', 'red']);
    expect(data.series[0]!.shade).toBe(1);
    expect(data.series.at(-1)!.shade).toBe(0.35);
  });
});

describe('chart axis marks', () => {
  it('are round numbers from zero past the largest value', () => {
    expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(0, 9)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(0, 7)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(niceTicks(-30, 45)).toEqual([-40, -20, 0, 20, 40, 60]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
    // a count of rows has no halves
    expect(niceTicks(0, 3)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3]);
    expect(niceTicks(0, 3, true)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0, 0.3)).toEqual([0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]);
  });
});

describe('a chart view', () => {
  const view: ViewDef = {
    id: 'v',
    name: 'Chart',
    type: 'chart',
    filters: [],
    sorts: [],
    groupBy: null,
    dateProp: null,
    hidden: [],
  };

  it('starts by counting the rows by the first select', () => {
    expect(defaultChart(database)).toEqual({ kind: 'bar', x: 'status', y: 'count' });
    expect(defaultChart({ properties: [database.properties[3]!], views: [] }).x).toBe('due');
    expect(newView('chart', database, () => 'n').chart).toEqual({ kind: 'bar', x: 'status', y: 'count' });
  });

  it('keeps its chart through the file', () => {
    const full: ChartDef = {
      kind: 'hbar',
      x: 'due',
      y: 'sum',
      yProp: 'hours',
      series: 'status',
      dateUnit: 'week',
      sort: 'high',
      palette: 'indigo',
      stacked: true,
      omitEmpty: true,
    };
    const saved: DatabaseDef = {
      ...database,
      views: [
        { ...view, chart: full },
        { ...view, id: 'w', chart: { kind: 'donut', x: null, y: 'count' } },
        { ...view, id: 'z' },
      ],
    };
    const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database: saved });
    const frontmatter = Object.fromEntries(managedFrontmatter(page, 'Tasks', null));
    const written = frontmatter.database as { views: Array<Record<string, unknown>> };
    expect(written.views[0]!.chart).toEqual(full);
    // what a chart does when a setting is missing is not written
    expect(written.views[1]!.chart).toEqual({ kind: 'donut', y: 'count' });
    expect('chart' in written.views[2]!).toBe(false);
    const read = readPageText(renderPageText(frontmatter, null, 'Body\n'));
    expect(read.database?.views).toEqual(saved.views);
  });

  it('drops from a file what morrow can not draw', () => {
    const read = normalizeDatabase({
      properties: [],
      views: [
        {
          id: 'v',
          name: 'Chart',
          type: 'chart',
          chart: {
            kind: 'pie',
            x: 7,
            y: 'sum',
            series: 'x'.repeat(65),
            dateUnit: 'decade',
            sort: 'up',
            palette: 'teal',
            stacked: 'yes',
            omitEmpty: 1,
          },
        },
        { id: 'w', name: 'Chart', type: 'chart', chart: { kind: 'line', x: 's', y: 'median', yProp: 'h' } },
      ],
    });
    // a sum with nothing to add up counts the rows
    expect(read?.views[0]!.chart).toEqual({ kind: 'bar', x: null, y: 'count' });
    expect(read?.views[1]!.chart).toEqual({ kind: 'line', x: 's', y: 'median', yProp: 'h' });
  });
});
