import { ChartBar, ChartColumn, ChartLine, ChartPie } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  chartAxis,
  chartData,
  chartMeasure,
  chartSeriesProp,
  chartTotalsFor,
  chartXProps,
  niceTicks,
  OTHER_CATEGORY,
  SERIES_TYPES,
} from '../../../core/charts';
import type { ChartAxis, ChartData, ChartPaint } from '../../../core/charts';
import {
  CREATED_PROP,
  defaultChart,
  formatAggregate,
  TITLE_PROP,
  UPDATED_PROP,
} from '../../../core/database';
import { CHART_KINDS, CHART_PALETTES, COLORS, DATE_UNITS } from '../../../core/model';
import type {
  ChartDef,
  ChartKind,
  ChartPalette,
  ColorName,
  DatabaseDef,
  DateUnit,
  PageId,
  PageMeta,
  PropType,
  Total,
  ViewDef,
} from '../../../core/model';
import { dateLocale, t } from '../../i18n';
import { colorLabel } from '../../i18n/labels';
import { Switch } from '../primitives';
import { updateView } from './data';
import { totalLabel } from './Grouped';

const KIND_ICONS: Record<ChartKind, LucideIcon> = {
  bar: ChartColumn,
  hbar: ChartBar,
  line: ChartLine,
  donut: ChartPie,
};

const kindLabel = (kind: ChartKind) => t(`database.chart.${kind}`);
const unitLabel = (unit: DateUnit) => t(`database.chart.${unit}`);
const paletteLabel = (palette: ChartPalette) =>
  palette === 'auto' || palette === 'colorful' || palette === 'colorless'
    ? t(`database.chart.${palette}`)
    : colorLabel(palette);

// a chart's own settings, or the ones a new chart starts with when the view has none yet
const chartOf = (view: ViewDef, database: DatabaseDef): ChartDef => view.chart ?? defaultChart(database);

// the name of a property a chart can go by, the name column, created and edited among them
function propName(id: string, database: DatabaseDef): string {
  if (id === TITLE_PROP) return database.titleName || t('database.name');
  if (id === CREATED_PROP) return t('database.created');
  if (id === UPDATED_PROP) return t('database.edited');
  return database.properties.find((prop) => prop.id === id)?.name ?? '';
}

function propTypeOf(id: string, database: DatabaseDef): PropType | 'title' {
  return id === TITLE_PROP ? 'title' : (database.properties.find((prop) => prop.id === id)?.type ?? 'text');
}

// what the value axis stands for, a count of rows or a total over a property
function measureLabel(y: Total, yProp: string | null, database: DatabaseDef): string {
  if (y === 'count' || !yProp) return t('database.chart.countRows');
  return t('database.groupCalcOf', {
    total: totalLabel(y, propTypeOf(yProp, database)),
    name: propName(yProp, database),
  });
}

// a day, week, month or year as it reads in the chosen language, with its year only when the chart has more
// than one. a week is called by its first day, along the axis without saying it is a week
function dateLabel(key: string, unit: DateUnit, years: boolean, brief = false): string {
  if (unit === 'year') return key;
  const at = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10) || 1));
  if (unit === 'month')
    return at.toLocaleDateString(dateLocale(), { month: 'short', ...(years ? { year: 'numeric' } : {}) });
  const day = at.toLocaleDateString(dateLocale(), {
    day: 'numeric',
    month: 'short',
    ...(years ? { year: 'numeric' } : {}),
  });
  return unit === 'week' && !brief ? t('database.chart.weekOf', { date: day }) : day;
}

// the words each bar and series is shown with, translated where core keeps them in english
function labelled(data: ChartData, chart: ChartDef, database: DatabaseDef) {
  const xName = chart.x ? propName(chart.x, database) : '';
  const unit = chart.dateUnit ?? 'month';
  const years = new Set(data.categories.map((category) => category.key?.slice(0, 4))).size > 1;
  const name = (axis: ChartAxis, key: string | null, label: string, of: string) => {
    if (key === null) return t('database.chart.noValue', { name: of });
    if (key === OTHER_CATEGORY && axis === 'value') return t('database.chart.other');
    if (axis === 'checkbox') return key === 'true' ? t('database.checked') : t('database.unchecked');
    if (axis === 'date') return dateLabel(key, unit, years);
    return label;
  };
  const seriesProp = chartSeriesProp(chart, database);
  const categories = data.categories.map((category) => name(data.axis, category.key, category.label, xName));
  return {
    categories,
    // what the axis shows under each bar or point, shorter where it can be
    ticks: data.categories.map((category, index) =>
      data.axis === 'date' && category.key !== null
        ? dateLabel(category.key, unit, years, true)
        : categories[index]!,
    ),
    series: data.series.map((item) =>
      seriesProp
        ? name(seriesProp.type === 'checkbox' ? 'checkbox' : 'option', item.key, item.label, seriesProp.name)
        : measureLabel(data.y, data.yProp, database),
    ),
  };
}

const paint = ({ color, shade }: ChartPaint) => ({
  fill: `var(--c-${color}-text)`,
  opacity: shade,
});

// the width the chart has to draw in, followed as its pane is made wider or narrower
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setWidth(Math.max(240, Math.round(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

// a database's rows drawn as bars, a line or a donut: one for each value of a property, as tall as a count of
// the rows or a total over another, split again by a third into series. the view's filters narrow it
export function ChartView({
  database,
  view,
  rows,
}: {
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
}) {
  const chart = chartOf(view, database);
  const [ref, width] = useWidth();
  const data = chartData(rows, chart, database);
  const empty = !data || data.categories.length === 0 || data.series.length === 0;
  return (
    <div className="db-chart" ref={ref}>
      {!data ? (
        <p className="muted db-hint">{t('database.chart.pickX')}</p>
      ) : empty ? (
        <p className="muted db-hint">{t('database.widgetNothing')}</p>
      ) : (
        <>
          <p className="db-chart-caption muted small">
            {t('database.chart.caption', {
              y: measureLabel(data.y, data.yProp, database),
              x: propName(chart.x!, database),
            })}
          </p>
          <Chart chart={chart} data={data} database={database} width={width} />
        </>
      )}
    </div>
  );
}

function Chart({
  chart,
  data,
  database,
  width,
}: {
  chart: ChartDef;
  data: ChartData;
  database: DatabaseDef;
  width: number;
}) {
  const labels = labelled(data, chart, database);
  const yProp = database.properties.find((prop) => prop.id === data.yProp);
  const show = (value: number | null) => formatAggregate(data.y, value, yProp);
  if (chart.kind === 'donut') return <Donut data={data} labels={labels.categories} show={show} />;
  return (
    <>
      {chart.kind === 'line' ? (
        <Lines data={data} labels={labels} width={width} show={show} />
      ) : (
        <Bars
          data={data}
          labels={labels}
          width={width}
          show={show}
          horizontal={chart.kind === 'hbar'}
          stacked={chart.stacked === true && data.split}
        />
      )}
      {data.split && (
        <ul className="db-chart-legend">
          {data.series.map((item, index) => (
            <li key={item.key ?? ''}>
              <span className="db-chart-dot" style={{ background: paint(item).fill, opacity: item.shade }} />
              {labels.series[index]}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

interface Labels {
  categories: string[];
  ticks: string[];
  series: string[];
}

// the totals that only come in whole numbers
const wholeTotal = (total: Total) => total === 'count' || total === 'filled' || total === 'empty';

// how far apart labels turned along the axis must be not to run into each other
const TURNED_SPACING = 18;

// a label cut short to fit below a bar, the whole of it in the bar's tooltip
const short = (label: string, most: number) => (label.length > most ? `${label.slice(0, most - 1)}…` : label);
// about how wide text is at the chart's small size, without measuring it
const textWidth = (text: string) => text.length * 6.5;

// how far up a value axis reaches: the largest bar, or the tallest stack of bars
function valueRange(data: ChartData, stacked: boolean): [number, number] {
  let low = 0;
  let high = 0;
  data.categories.forEach((_category, index) => {
    const values = data.series.map((item) => item.values[index] ?? 0);
    if (stacked) {
      high = Math.max(
        high,
        values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0),
      );
      low = Math.min(
        low,
        values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0),
      );
    } else {
      high = Math.max(high, ...values);
      low = Math.min(low, ...values);
    }
  });
  return [low, high];
}

function Bars({
  data,
  labels,
  width,
  show,
  horizontal,
  stacked,
}: {
  data: ChartData;
  labels: Labels;
  width: number;
  show: (value: number | null) => string;
  horizontal: boolean;
  stacked: boolean;
}) {
  const ticks = niceTicks(...valueRange(data, stacked), wholeTotal(data.y));
  const low = ticks[0]!;
  const high = ticks[ticks.length - 1]!;
  const count = data.categories.length;
  const tickWidth = Math.max(...ticks.map((tick) => textWidth(show(tick))));
  const longest = Math.max(...labels.ticks.map((label) => textWidth(short(label, 24))));
  // bars across have their labels at the left, bars up at the foot, turned when they don't fit side by side
  const left = horizontal ? Math.min(180, longest + 12) : tickWidth + 12;
  const plotWidth = Math.max(40, width - left - 12);
  const band = horizontal ? 28 : plotWidth / count;
  const turned = !horizontal && longest > band - 6;
  const bottom = horizontal ? 24 : turned ? Math.min(110, longest * 0.75 + 16) : 24;
  const plotHeight = horizontal ? band * count : 240;
  const top = 8;
  const height = top + plotHeight + bottom;
  // where a value falls along the value axis
  const at = (value: number) =>
    horizontal
      ? left + ((value - low) / (high - low)) * plotWidth
      : top + plotHeight - ((value - low) / (high - low)) * plotHeight;
  // turned labels every so many bars, so they don't run into each other
  const every = turned ? Math.max(1, Math.ceil((count * TURNED_SPACING) / plotWidth)) : 1;
  const series = data.series.length;
  const group = band * 0.72;
  const rects: React.ReactNode[] = [];
  data.categories.forEach((category, index) => {
    let up = 0;
    let down = 0;
    data.series.forEach((item, s) => {
      const value = item.values[index];
      if (value === null || value === undefined || value === 0) return;
      const from = stacked ? (value > 0 ? up : down) : 0;
      const to = from + value;
      if (stacked) {
        if (value > 0) up = to;
        else down = to;
      }
      const size = stacked || series === 1 ? group : group / series;
      const offset = band * index + (band - group) / 2 + (stacked || series === 1 ? 0 : s * size);
      const start = Math.min(at(from), at(to));
      const length = Math.max(1, Math.abs(at(to) - at(from)));
      const colours = paint(data.split ? item : category);
      const title = `${labels.categories[index]}${data.split ? ` · ${labels.series[s]}` : ''}: ${show(value)}`;
      rects.push(
        <rect
          key={`${index}-${s}`}
          x={horizontal ? start : left + offset}
          y={horizontal ? top + offset : start}
          width={horizontal ? length : Math.max(1, size - 1)}
          height={horizontal ? Math.max(1, size - 1) : length}
          rx="2"
          fill={colours.fill}
          fillOpacity={colours.opacity}
        >
          <title>{title}</title>
        </rect>,
      );
    });
  });
  return (
    <svg
      className="db-chart-svg"
      width={width}
      height={height}
      role="img"
      aria-label={summary(data, labels, show)}
    >
      {ticks.map((tick) =>
        horizontal ? (
          <g key={tick}>
            <line
              className={`db-chart-grid${tick === 0 ? ' is-zero' : ''}`}
              x1={at(tick)}
              x2={at(tick)}
              y1={top}
              y2={top + plotHeight}
            />
            <text className="db-chart-tick" x={at(tick)} y={top + plotHeight + 16} textAnchor="middle">
              {show(tick)}
            </text>
          </g>
        ) : (
          <g key={tick}>
            <line
              className={`db-chart-grid${tick === 0 ? ' is-zero' : ''}`}
              x1={left}
              x2={left + plotWidth}
              y1={at(tick)}
              y2={at(tick)}
            />
            <text className="db-chart-tick" x={left - 6} y={at(tick) + 4} textAnchor="end">
              {show(tick)}
            </text>
          </g>
        ),
      )}
      {rects}
      {labels.ticks.map((label, index) =>
        horizontal ? (
          <text
            key={index}
            className="db-chart-tick"
            x={left - 6}
            y={top + band * index + band / 2 + 4}
            textAnchor="end"
          >
            <title>{labels.categories[index]}</title>
            {short(label, 24)}
          </text>
        ) : index % every === 0 ? (
          <text
            key={index}
            className="db-chart-tick"
            x={left + band * index + band / 2}
            y={top + plotHeight + 16}
            textAnchor={turned ? 'end' : 'middle'}
            transform={
              turned ? `rotate(-40 ${left + band * index + band / 2} ${top + plotHeight + 16})` : undefined
            }
          >
            <title>{labels.categories[index]}</title>
            {short(label, turned ? 24 : Math.max(3, Math.floor(band / 6.5)))}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function Lines({
  data,
  labels,
  width,
  show,
}: {
  data: ChartData;
  labels: Labels;
  width: number;
  show: (value: number | null) => string;
}) {
  const values = data.series.flatMap((item) =>
    item.values.filter((value): value is number => value !== null),
  );
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values), wholeTotal(data.y));
  const low = ticks[0]!;
  const high = ticks[ticks.length - 1]!;
  const count = data.categories.length;
  const left = Math.max(...ticks.map((tick) => textWidth(show(tick)))) + 12;
  const plotWidth = Math.max(40, width - left - 12);
  const band = plotWidth / count;
  const longest = Math.max(...labels.ticks.map((label) => textWidth(short(label, 24))));
  const turned = longest > band - 6;
  const top = 8;
  const plotHeight = 240;
  const bottom = turned ? Math.min(110, longest * 0.75 + 16) : 24;
  const x = (index: number) => left + band * index + band / 2;
  const y = (value: number) => top + plotHeight - ((value - low) / (high - low)) * plotHeight;
  const every = turned ? Math.max(1, Math.ceil((count * TURNED_SPACING) / plotWidth)) : 1;
  return (
    <svg
      className="db-chart-svg"
      width={width}
      height={top + plotHeight + bottom}
      role="img"
      aria-label={summary(data, labels, show)}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            className={`db-chart-grid${tick === 0 ? ' is-zero' : ''}`}
            x1={left}
            x2={left + plotWidth}
            y1={y(tick)}
            y2={y(tick)}
          />
          <text className="db-chart-tick" x={left - 6} y={y(tick) + 4} textAnchor="end">
            {show(tick)}
          </text>
        </g>
      ))}
      {data.series.map((item, s) => {
        // a point with nothing to show breaks the line rather than dropping it to zero
        const path = item.values
          .map((value, index) =>
            value === null
              ? ''
              : `${index && item.values[index - 1] !== null ? 'L' : 'M'}${x(index)} ${y(value)}`,
          )
          .join(' ');
        const colours = paint(item);
        return (
          <g key={item.key ?? ''}>
            <path
              d={path}
              fill="none"
              stroke={colours.fill}
              strokeOpacity={colours.opacity}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {item.values.map((value, index) =>
              value === null ? null : (
                <circle
                  key={index}
                  cx={x(index)}
                  cy={y(value)}
                  r={count > 60 ? 1.5 : 3}
                  fill={colours.fill}
                  fillOpacity={colours.opacity}
                >
                  <title>{`${labels.categories[index]}${data.split ? ` · ${labels.series[s]}` : ''}: ${show(value)}`}</title>
                </circle>
              ),
            )}
          </g>
        );
      })}
      {labels.ticks.map((label, index) =>
        index % every === 0 ? (
          <text
            key={index}
            className="db-chart-tick"
            x={x(index)}
            y={top + plotHeight + 16}
            textAnchor={turned ? 'end' : 'middle'}
            transform={turned ? `rotate(-40 ${x(index)} ${top + plotHeight + 16})` : undefined}
          >
            <title>{labels.categories[index]}</title>
            {short(label, 24)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function Donut({
  data,
  labels,
  show,
}: {
  data: ChartData;
  labels: string[];
  show: (value: number | null) => string;
}) {
  // a slice is as big as its part of the whole, so only values above nothing have one
  const slices = data.categories
    .map((category, index) => ({
      category,
      label: labels[index]!,
      value: data.series[0]?.values[index] ?? 0,
    }))
    .filter((slice) => slice.value > 0);
  if (slices.length === 0) return <p className="muted db-hint">{t('database.widgetNothing')}</p>;
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const radius = 40;
  const length = 2 * Math.PI * radius;
  const parts = slices.map((slice) => (slice.value / total) * length);
  const starts = parts.map((_part, index) => parts.slice(0, index).reduce((sum, part) => sum + part, 0));
  const percent = (value: number) =>
    `${((value / total) * 100).toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}%`;
  return (
    <div className="db-chart-donut">
      <svg
        viewBox="0 0 100 100"
        role="img"
        aria-label={slices.map((slice) => `${slice.label} ${show(slice.value)}`).join(', ')}
      >
        {slices.map((slice, index) => {
          const colours = paint(slice.category);
          return (
            <circle
              key={slice.category.key ?? ''}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={colours.fill}
              strokeOpacity={colours.opacity}
              strokeWidth="16"
              strokeDasharray={`${parts[index]} ${length - parts[index]!}`}
              strokeDashoffset={-starts[index]!}
              transform="rotate(-90 50 50)"
            >
              <title>{`${slice.label}: ${show(slice.value)} (${percent(slice.value)})`}</title>
            </circle>
          );
        })}
        <text x="50" y="54" textAnchor="middle" className="db-chart-donut-total">
          {show(total)}
        </text>
      </svg>
      <ul className="db-chart-legend is-column">
        {slices.map((slice) => (
          <li key={slice.category.key ?? ''}>
            <span
              className="db-chart-dot"
              style={{ background: paint(slice.category).fill, opacity: slice.category.shade }}
            />
            <span className="db-chart-legend-name">{slice.label}</span>
            <span className="db-chart-value">
              {show(slice.value)} · {percent(slice.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// the chart in words, for a screen reader
function summary(data: ChartData, labels: Labels, show: (value: number | null) => string): string {
  return data.categories
    .slice(0, 60)
    .map((_category, index) =>
      data.split
        ? `${labels.categories[index]}: ${data.series.map((item, s) => `${labels.series[s]} ${show(item.values[index] ?? null)}`).join(', ')}`
        : `${labels.categories[index]} ${show(data.series[0]?.values[index] ?? null)}`,
    )
    .join('; ');
}

// what a chart view draws and how, in the panel its chart button opens. each pick is kept in the
// database's file, and picking what is already picked leaves the file as it is
export function ChartSettings({
  dbId,
  database,
  view,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
}) {
  const chart = chartOf(view, database);
  const set = (patch: Partial<ChartDef>) => {
    // a setting put back to what a chart does without it is left out of the file
    const merge = (base: ChartDef) => {
      const next: ChartDef = { ...base, ...patch };
      for (const key of Object.keys(next) as Array<keyof ChartDef>)
        if (next[key] === undefined) delete next[key];
      return next;
    };
    if (view.chart && JSON.stringify(merge(view.chart)) === JSON.stringify(view.chart)) return;
    updateView(dbId, view.id, (current) => ({
      ...current,
      chart: merge(current.chart ?? defaultChart(database)),
    }));
  };
  const x = chartAxis(chart, database);
  const { y, yProp } = chartMeasure(chart, database);
  const seriesProp = chartSeriesProp(chart, database);
  const xChoices = [
    { id: TITLE_PROP, name: propName(TITLE_PROP, database) },
    ...chartXProps(database).map((prop) => ({ id: prop.id, name: prop.name })),
    { id: CREATED_PROP, name: t('database.created') },
    { id: UPDATED_PROP, name: t('database.edited') },
  ];
  const yChoices = [
    { id: TITLE_PROP, name: propName(TITLE_PROP, database) },
    ...database.properties
      .filter((prop) => prop.type !== 'button')
      .map((prop) => ({ id: prop.id, name: prop.name })),
  ];
  const totals = yProp
    ? chartTotalsFor(propTypeOf(yProp, database)).filter((total) => total !== 'count')
    : [];
  return (
    <div className="db-chart-settings">
      <div className="segmented has-icons" role="radiogroup" aria-label={t('database.chart.kind')}>
        {CHART_KINDS.map((kind) => {
          const Icon = KIND_ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={chart.kind === kind}
              aria-label={kindLabel(kind)}
              title={kindLabel(kind)}
              className={chart.kind === kind ? 'is-active' : undefined}
              onClick={() => set({ kind })}
            >
              <Icon size={15} />
            </button>
          );
        })}
      </div>
      <label className="field">
        <span>{chart.kind === 'donut' ? t('database.chart.slices') : t('database.chart.xAxis')}</span>
        <select
          className="text-input small"
          value={x?.id ?? ''}
          onChange={(event) => set({ x: event.target.value || null })}
        >
          {!x && <option value="">{t('database.none')}</option>}
          {xChoices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
      </label>
      {x?.axis === 'date' && (
        <label className="field">
          <span>{t('database.chart.dateUnit')}</span>
          <select
            className="text-input small"
            value={chart.dateUnit ?? 'month'}
            onChange={(event) => {
              const unit = event.target.value as DateUnit;
              set({ dateUnit: unit === 'month' ? undefined : unit });
            }}
          >
            {DATE_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unitLabel(unit)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>{t('database.chart.yAxis')}</span>
        <select
          className="text-input small"
          value={yProp ?? ''}
          onChange={(event) => {
            const id = event.target.value;
            if (!id) return set({ y: 'count', yProp: undefined });
            const type = propTypeOf(id, database);
            // a number is added up, anything else counts the rows that have it
            set({ y: chartTotalsFor(type).includes('sum') ? 'sum' : 'filled', yProp: id });
          }}
        >
          <option value="">{t('database.chart.countRows')}</option>
          {yChoices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
      </label>
      {yProp && (
        <label className="field">
          <span>{t('database.chart.calculation')}</span>
          <select
            className="text-input small"
            value={y}
            onChange={(event) => set({ y: event.target.value as Total, yProp })}
          >
            {totals.map((total) => (
              <option key={total} value={total}>
                {totalLabel(total, propTypeOf(yProp, database))}
              </option>
            ))}
          </select>
        </label>
      )}
      {chart.kind !== 'donut' && (
        <label className="field">
          <span>{t('database.chart.groupBy')}</span>
          <select
            className="text-input small"
            value={seriesProp?.id ?? ''}
            onChange={(event) => set({ series: event.target.value || undefined })}
          >
            <option value="">{t('database.none')}</option>
            {database.properties
              .filter((prop) => SERIES_TYPES.includes(prop.type) && prop.id !== x?.id)
              .map((prop) => (
                <option key={prop.id} value={prop.id}>
                  {prop.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {chart.kind !== 'line' && (
        <label className="field">
          <span>{t('database.chart.sort')}</span>
          <select
            className="text-input small"
            value={chart.sort ?? ''}
            onChange={(event) =>
              set({
                sort:
                  event.target.value === 'high' || event.target.value === 'low'
                    ? event.target.value
                    : undefined,
              })
            }
          >
            <option value="">{t('database.chart.sortAxis')}</option>
            <option value="high">{t('database.chart.sortHigh')}</option>
            <option value="low">{t('database.chart.sortLow')}</option>
          </select>
        </label>
      )}
      <div className="field">
        <span>{t('database.chart.palette')}</span>
        <div className="db-color-swatches" role="radiogroup" aria-label={t('database.chart.palette')}>
          {CHART_PALETTES.map((palette) => {
            const picked = (chart.palette ?? 'auto') === palette;
            return (
              <button
                key={palette}
                type="button"
                role="radio"
                aria-checked={picked}
                aria-label={paletteLabel(palette)}
                title={paletteLabel(palette)}
                className={`db-color-swatch${picked ? ' is-picked' : ''}`}
                onClick={() => set({ palette: palette === 'auto' ? undefined : palette })}
              >
                {/* in the shade the chart's marks take, not the paler one of a chip */}
                {COLORS.includes(palette as ColorName) ? (
                  <span className="menu-swatch" style={{ background: `var(--c-${palette}-text)` }} />
                ) : (
                  <span className={`menu-swatch db-chart-palette-${palette}`} />
                )}
              </button>
            );
          })}
        </div>
      </div>
      {(chart.kind === 'bar' || chart.kind === 'hbar') && seriesProp && (
        <label className="field-inline">
          <span>{t('database.chart.stacked')}</span>
          <Switch
            label={t('database.chart.stacked')}
            checked={chart.stacked === true}
            onChange={(stacked) => set({ stacked: stacked || undefined })}
          />
        </label>
      )}
      <label className="field-inline">
        <span>{t('database.chart.omitEmpty')}</span>
        <Switch
          label={t('database.chart.omitEmpty')}
          checked={chart.omitEmpty === true}
          onChange={(omitEmpty) => set({ omitEmpty: omitEmpty || undefined })}
        />
      </label>
    </div>
  );
}
