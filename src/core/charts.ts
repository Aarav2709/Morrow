// what a chart view draws: its rows put into a bar, point or slice for each value of one property, a number
// worked out over the rows of each, split again into series by a second property, in the colours picked
import {
  aggregate,
  CREATED_PROP,
  DATE_TOTALS,
  dayKey,
  dayNumber,
  formatValue,
  groupRows,
  isDayType,
  TITLE_PROP,
  totalsFor,
  UPDATED_PROP,
  valueOf,
} from './database';
import type {
  ChartDef,
  ChartPalette,
  ColorName,
  DatabaseDef,
  DateUnit,
  PageMeta,
  PropDef,
  PropType,
  Total,
} from './model';

// how many bars a chart over text or numbers draws, the rest go together into one called other
export const MAX_CHART_CATEGORIES = 50;
export const OTHER_CATEGORY = '__other';
// dates with no rows between the first and the last are drawn as nothing, while there are not too many
const MAX_DATE_GAPS = 400;

// the colours colourful goes round, and the first of them is what a chart of one colour takes when auto
const SEQUENCE: readonly ColorName[] = [
  'blue',
  'orange',
  'green',
  'purple',
  'pink',
  'yellow',
  'red',
  'cyan',
  'brown',
  'indigo',
  'lime',
  'gray',
];

// option and checkbox keep the order and colours of their values, a date is a day, week, month or year
// written as a date is, value is any other text or number
export type ChartAxis = 'option' | 'checkbox' | 'date' | 'value';

export interface ChartPaint {
  color: ColorName;
  // how strong the colour is, from 1 down, so shades of one colour still tell bars apart
  shade: number;
}

export interface ChartCategory extends ChartPaint {
  // the option id, checkbox true or false, the date's first day as yyyy-mm-dd, yyyy-mm or yyyy, the value as
  // text, OTHER_CATEGORY, or null for rows without a value
  key: string | null;
  label: string;
}

export interface ChartSeries extends ChartPaint {
  key: string | null;
  label: string;
  // one for each category, null where there was nothing to work it out from
  values: Array<number | null>;
}

export interface ChartData {
  axis: ChartAxis;
  // what was worked out, a count when what the chart picks no longer fits
  y: Total;
  yProp: string | null;
  // whether the rows were split into series by a second property
  split: boolean;
  categories: ChartCategory[];
  series: ChartSeries[];
}

const DATE_TYPES: ReadonlySet<string> = new Set(['date', 'createdTime', 'editedTime']);
const OPTION_TYPES: ReadonlySet<string> = new Set(['select', 'multiSelect', 'status']);
// the kinds of property a chart can split its bars by, the ones whose values are a few known choices
export const SERIES_TYPES: readonly PropType[] = ['select', 'multiSelect', 'checkbox', 'status'];

// the properties a chart's x axis can go by: any with a value to tell rows apart, not files or buttons
export function chartXProps(database: DatabaseDef): PropDef[] {
  return database.properties.filter((prop) => prop.type !== 'files' && prop.type !== 'button');
}

// what a chart can work out over a property: counts for any, and the number totals for numbers. a date's
// earliest or latest day is not a height a bar can have
export function chartTotalsFor(type: PropType | 'title'): Total[] {
  return totalsFor(type).filter((total) => !isDayType(type) || !DATE_TOTALS.includes(total));
}

// the property the chart's x axis goes by, and how its values are put together, null when it is not picked
// or no longer there
export function chartAxis(
  chart: ChartDef,
  database: DatabaseDef,
): { id: string; prop: PropDef | undefined; axis: ChartAxis } | null {
  if (!chart.x) return null;
  if (chart.x === CREATED_PROP || chart.x === UPDATED_PROP)
    return { id: chart.x, prop: undefined, axis: 'date' };
  if (chart.x === TITLE_PROP) return { id: chart.x, prop: undefined, axis: 'value' };
  const prop = chartXProps(database).find((candidate) => candidate.id === chart.x);
  if (!prop) return null;
  const axis: ChartAxis =
    prop.type === 'checkbox'
      ? 'checkbox'
      : OPTION_TYPES.has(prop.type)
        ? 'option'
        : DATE_TYPES.has(prop.type)
          ? 'date'
          : 'value';
  return { id: prop.id, prop, axis };
}

// what the chart works out over each bar's rows: a count unless it picks a total that still fits its property
export function chartMeasure(chart: ChartDef, database: DatabaseDef): { y: Total; yProp: string | null } {
  if (chart.y === 'count' || !chart.yProp) return { y: 'count', yProp: null };
  const type =
    chart.yProp === TITLE_PROP
      ? 'title'
      : database.properties.find((prop) => prop.id === chart.yProp && prop.type !== 'button')?.type;
  if (!type || !chartTotalsFor(type).includes(chart.y)) return { y: 'count', yProp: null };
  return { y: chart.y, yProp: chart.yProp };
}

// the property that splits each bar into series, null when it has none that fits. a donut has one ring only
export function chartSeriesProp(chart: ChartDef, database: DatabaseDef): PropDef | null {
  if (!chart.series || chart.kind === 'donut' || chart.series === chart.x) return null;
  const prop = database.properties.find((candidate) => candidate.id === chart.series);
  return prop && SERIES_TYPES.includes(prop.type) ? prop : null;
}

// a chart once a property is deleted: an x axis waits to be picked again, a total over it goes back to a
// count and a split by it is dropped
export function chartWithout(chart: ChartDef, propId: string): ChartDef {
  const { yProp, series, ...rest } = chart;
  const lost = yProp === propId;
  return {
    ...rest,
    x: chart.x === propId ? null : chart.x,
    y: lost ? 'count' : chart.y,
    ...(yProp && !lost ? { yProp } : {}),
    ...(series && series !== propId ? { series } : {}),
  };
}

// the day a date or a moment falls on, as days since 1970. a moment is taken on this computer's own day
function dayOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const at = new Date(value);
    return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000;
  }
  return typeof value === 'string' ? dayNumber(value) : null;
}

// the key of the day, week, month or year a day is in. weeks start on monday, 1970-01-01 was a thursday
export function dateBucket(day: number, unit: DateUnit): string {
  if (unit === 'week') return dayKey(day - ((((day + 3) % 7) + 7) % 7));
  const key = dayKey(day);
  return unit === 'year' ? key.slice(0, 4) : unit === 'month' ? key.slice(0, 7) : key;
}

// the key after one, for filling the dates between the first and the last
function nextBucket(key: string, unit: DateUnit): string {
  if (unit === 'year') return String(Number(key) + 1).padStart(4, '0');
  if (unit === 'month') {
    const year = Number(key.slice(0, 4));
    const month = Number(key.slice(5, 7));
    return month === 12
      ? `${String(year + 1).padStart(4, '0')}-01`
      : `${key.slice(0, 5)}${String(month + 1).padStart(2, '0')}`;
  }
  return dayKey(dayNumber(key)! + (unit === 'week' ? 7 : 1));
}

interface Bucket {
  key: string | null;
  label: string;
  color: ColorName | null;
  rows: PageMeta[];
}

// the rows of each value of the x axis, in the axis' own order
function bucketRows(
  rows: PageMeta[],
  chart: ChartDef,
  database: DatabaseDef,
): { axis: ChartAxis; buckets: Bucket[] } | null {
  const x = chartAxis(chart, database);
  if (!x) return null;
  if (x.axis === 'option' || x.axis === 'checkbox') {
    const groups = groupRows(rows, x.id, database);
    // rows without a value come after the values, and only when there are some
    const none = groups.filter((group) => group.key === null && group.rows.length > 0);
    return { axis: x.axis, buckets: [...groups.filter((group) => group.key !== null), ...none] };
  }
  const byKey = new Map<string | null, PageMeta[]>();
  const put = (key: string | null, row: PageMeta) => {
    const list = byKey.get(key);
    if (list) list.push(row);
    else byKey.set(key, [row]);
  };
  if (x.axis === 'date') {
    const unit = chart.dateUnit ?? 'month';
    for (const row of rows) {
      const day = dayOf(valueOf(row, x.id, database));
      // a row without a date has no place along the dates
      if (day !== null) put(dateBucket(day, unit), row);
    }
    const keys = [...byKey.keys()].filter((key): key is string => key !== null).sort();
    const filled: string[] = [];
    if (keys.length > 0) {
      for (let key = keys[0]!; filled.length <= MAX_DATE_GAPS; key = nextBucket(key, unit)) {
        filled.push(key);
        if (key >= keys[keys.length - 1]!) break;
      }
    }
    const order = filled.length > MAX_DATE_GAPS ? keys : filled;
    return {
      axis: 'date',
      buckets: order.map((key) => ({ key, label: key, color: null, rows: byKey.get(key) ?? [] })),
    };
  }
  const values = rows.map((row) => valueOf(row, x.id, database));
  // a formula that comes to true or false is drawn as a checkbox is, so its two bars are named in the
  // chosen language rather than as yes and no
  if (
    x.prop?.type === 'formula' &&
    values.some((value) => typeof value === 'boolean') &&
    values.every((value) => value === null || typeof value === 'boolean')
  ) {
    return {
      axis: 'checkbox',
      buckets: [false, true].map((checked) => ({
        key: String(checked),
        label: '',
        color: checked ? 'green' : 'gray',
        rows: rows.filter((_row, index) => (values[index] === true) === checked),
      })),
    };
  }
  for (const [index, row] of rows.entries()) {
    const value = values[index] ?? null;
    const texts = Array.isArray(value) ? value.map(String) : [formatValue(x.prop, value)];
    // a row naming the same value twice is counted in it once
    const keys = new Set(texts.map((text) => text.trim()).filter(Boolean));
    if (keys.size === 0) put(null, row);
    for (const key of keys) put(key, row);
  }
  const keys = [...byKey.keys()].filter((key): key is string => key !== null);
  // numbers go by their size, also a formula's, which text order would put as 1.5 before 1.25 and -5 after 3
  const numeric = keys.every((key) => Number.isFinite(Number(key)));
  keys.sort((a, b) =>
    numeric ? Number(a) - Number(b) : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
  );
  return {
    axis: 'value',
    buckets: [
      ...keys.map((key) => ({ key, label: key, color: null, rows: byKey.get(key)! })),
      ...(byKey.has(null) ? [{ key: null, label: '', color: null, rows: byKey.get(null)! }] : []),
    ],
  };
}

// the colours of things told apart by colour, bars or slices or series. distinct is whether each needs its
// own: auto gives them their option's colour, or one after another when they have none
export function chartPaints(
  palette: ChartPalette | undefined,
  own: Array<ColorName | null>,
  distinct: boolean,
): ChartPaint[] {
  return own.map((color, index) => {
    const next = SEQUENCE[index % SEQUENCE.length]!;
    if (!palette || palette === 'auto') return { color: color ?? (distinct ? next : SEQUENCE[0]!), shade: 1 };
    if (palette === 'colorful') return { color: next, shade: 1 };
    const shade = distinct && own.length > 1 ? 1 - (index / (own.length - 1)) * 0.65 : 1;
    return { color: palette === 'colorless' ? 'gray' : palette, shade: Math.round(shade * 100) / 100 };
  });
}

// what a chart view draws for its rows, null when it has nothing on its x axis to go by
export function chartData(rows: PageMeta[], chart: ChartDef, database: DatabaseDef): ChartData | null {
  const bucketed = bucketRows(rows, chart, database);
  if (!bucketed) return null;
  const { y, yProp } = chartMeasure(chart, database);
  const work = (part: PageMeta[]) => aggregate(y, part, yProp ?? TITLE_PROP, database);
  let buckets = bucketed.buckets;
  // too many values of text or numbers to draw, the largest are kept and the rest go together as other
  if (bucketed.axis === 'value' && buckets.length > MAX_CHART_CATEGORIES) {
    const ranked = [...buckets].sort((a, b) => (work(b.rows) ?? 0) - (work(a.rows) ?? 0));
    const kept = ranked.slice(0, MAX_CHART_CATEGORIES - 1);
    const rest = [...new Set(ranked.slice(MAX_CHART_CATEGORIES - 1).flatMap((bucket) => bucket.rows))];
    buckets = [
      ...buckets.filter((bucket) => kept.includes(bucket)),
      { key: OTHER_CATEGORY, label: '', color: null, rows: rest },
    ];
  }
  const seriesProp = chartSeriesProp(chart, database);
  const seriesGroups = seriesProp
    ? (() => {
        const groups = groupRows(rows, seriesProp.id, database);
        return [
          ...groups.filter((group) => group.key !== null),
          ...groups.filter((group) => group.key === null),
        ].filter((group) => group.rows.length > 0);
      })()
    : [];
  let series = seriesProp
    ? seriesGroups.map((group) => ({
        key: group.key,
        label: group.label,
        color: group.color as ColorName | null,
        values: (() => {
          const own = new Set(group.rows);
          return buckets.map((bucket) => work(bucket.rows.filter((row) => own.has(row))));
        })(),
      }))
    : [{ key: null, label: '', color: null, values: buckets.map((bucket) => work(bucket.rows)) }];
  let categories = buckets.map((bucket, index) => ({
    key: bucket.key,
    label: bucket.label,
    color: bucket.color,
    total: series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0),
    index,
  }));
  if (chart.omitEmpty) {
    const empty = (value: number | null) => value === null || value === 0;
    categories = categories.filter(
      (category) => !series.every((item) => empty(item.values[category.index]!)),
    );
    series = series.filter((item) => !categories.every((category) => empty(item.values[category.index]!)));
  }
  // a line goes along its axis in order, bars and slices can go by their size
  if (chart.sort && chart.kind !== 'line') {
    const by = chart.sort === 'high' ? -1 : 1;
    categories = [...categories].sort((a, b) => by * (a.total - b.total) || a.index - b.index);
  }
  const categoryPaints = chartPaints(
    chart.palette,
    categories.map((category) => category.color),
    chart.kind === 'donut',
  );
  const seriesPaints = chartPaints(
    chart.palette,
    series.map((item) => item.color),
    !!seriesProp,
  );
  return {
    axis: bucketed.axis,
    y,
    yProp,
    split: !!seriesProp,
    categories: categories.map((category, index) => ({
      key: category.key,
      label: category.label,
      ...categoryPaints[index]!,
    })),
    series: series.map((item, index) => ({
      key: item.key,
      label: item.label,
      ...seriesPaints[index]!,
      values: categories.map((category) => item.values[category.index]!),
    })),
  };
}

// round numbers for the marks along a chart's value axis, from zero or below it to the largest value or above.
// whole keeps them whole numbers, as a count of rows has no halves
export function niceTicks(low: number, high: number, whole = false, count = 5): number[] {
  const min = Math.min(0, low);
  const max = Math.max(0, high);
  if (min === max) return [0, 1];
  const raw = (max - min) / count;
  const size = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / size;
  const nice = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * size;
  const step = whole ? Math.max(1, nice) : nice;
  const ticks: number[] = [];
  for (let at = Math.floor(min / step) * step; at < max + step / 2; at += step)
    ticks.push(Number(at.toPrecision(12)));
  if (ticks[ticks.length - 1]! < max) ticks.push(Number((ticks[ticks.length - 1]! + step).toPrecision(12)));
  return ticks;
}
