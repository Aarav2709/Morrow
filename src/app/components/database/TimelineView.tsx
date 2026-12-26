import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { Command } from '../../../core/commands';
import { dateKey } from '../../../core/daily';
import { dependencyEdges, dependencyShifts, inConflict, shiftedSpans } from '../../../core/dependencies';
import type { Dependency } from '../../../core/dependencies';
import { foldTree, relationTitles, rowTree } from '../../../core/hierarchy';
import type { TreeEntry } from '../../../core/hierarchy';
import { displayTitle } from '../../../core/model';
import type { DatabaseDef, PageId, PageMeta, PropValue, ViewDef } from '../../../core/model';
import { addDays, daysBetween, rowSpan, shiftSpan, spanValues } from '../../../core/timeline';
import type { Span } from '../../../core/timeline';
import { dateLocale, t, tp } from '../../i18n';
import { openRow } from '../../openRow';
import { toast } from '../../ui';
import { run, runAll } from '../../workspace';
import { Menu } from '../Menu';
import { titleTint, tintStyle, useRowTints } from './ColorRules';
import { NestToggle, nestIndent } from './SubItems';

export { rowSpan, shiftSpan } from '../../../core/timeline';

export type TimelineScale = 'week' | 'month' | 'quarter';
// how wide a day is at each scale
const DAY_WIDTH: Record<TimelineScale, number> = { week: 44, month: 18, quarter: 6 };
// the heights in features.css of the head and of each row with its line, where dependency arrows are drawn
const HEAD_HEIGHT = 44;
const ROW_HEIGHT = 37;
const TITLE_WIDTH = 200;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const setProperties = (id: PageId, values: Record<string, PropValue>, now: number): Command => ({
  type: 'page.setProperties',
  id,
  values,
  now,
});

type Shift = { id: PageId; values: Record<string, PropValue> };

// a row's values changed together with the rows waiting for it that move along, as one step to undo
function writeShifted(id: PageId, values: Record<string, PropValue>, shifts: Shift[]): void {
  const now = Date.now();
  const result = runAll([{ id, values }, ...shifts].map((item) => setProperties(item.id, item.values, now)));
  if (result.ok && shifts.length) toast(tp('database.shiftedRows', shifts.length));
}

// rows as bars across time, from a date to another, moved or stretched by dragging them. with sub-items the
// rows nest under their parents, and with dependencies arrows lead from each row to the rows waiting for it,
// which move along when it moves later
export function TimelineView({
  database,
  view,
  rows,
  allRows,
  editable,
  nesting,
}: {
  database: DatabaseDef;
  view: ViewDef;
  rows: PageMeta[];
  // every row of the database, which parents and the rows waiting for a row are found among
  allRows: PageMeta[];
  editable: boolean;
  nesting?: { expanded: ReadonlySet<PageId>; toggle: (id: PageId, open?: boolean) => void };
}) {
  const [scale, setScale] = useState<TimelineScale>('month');
  const [offset, setOffset] = useState(0);
  const [drag, setDrag] = useState<{ id: PageId; part: 'move' | 'start' | 'end'; days: number } | null>(null);
  // a dependency being drawn from a row's bar, to where the pointer is over the arrows' layer
  const [linking, setLinking] = useState<{ from: PageId; x: number; y: number } | null>(null);
  const [arrowMenu, setArrowMenu] = useState<{ edge: Dependency; at: DOMRect } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const layer = useRef<SVGSVGElement>(null);
  const markerId = `dep${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const startProp = database.properties.find((prop) => prop.id === view.dateProp && prop.type === 'date');
  const endProp = database.properties.find((prop) => prop.id === view.endProp && prop.type === 'date');
  const width = DAY_WIDTH[scale];
  const tints = useRowTints(rows, view, database);

  const spans = useMemo(() => {
    const out = new Map<PageId, Span>();
    if (!startProp) return out;
    for (const row of rows) {
      const span = rowSpan(row, startProp.id, endProp?.id);
      if (span) out.set(row.id, span);
    }
    return out;
  }, [rows, startProp, endProp]);
  const placed = useMemo((): Array<{ row: PageMeta; span: Span; entry: TreeEntry | null }> => {
    const dated = rows.filter((row) => spans.has(row.id));
    if (!nesting) return dated.map((row) => ({ row, span: spans.get(row.id)!, entry: null }));
    return foldTree(rowTree(dated, database, allRows), nesting.expanded).map((entry) => ({
      row: entry.row,
      span: spans.get(entry.row.id)!,
      entry,
    }));
  }, [rows, spans, nesting, database, allRows]);
  const edges = useMemo(() => dependencyEdges(allRows, database), [allRows, database]);
  // where the rows waiting for the row being dragged would go if it were let go now
  const preview = useMemo(() => {
    const span = drag && spans.get(drag.id);
    if (!drag || !span || !startProp || !edges.length) return null;
    return new Map(
      shiftedSpans(
        allRows,
        database,
        startProp.id,
        endProp?.id ?? null,
        drag.id,
        shiftSpan(span, drag.part, drag.days),
      ).map((item) => [item.id, item.span]),
    );
  }, [drag, spans, startProp, endProp, edges.length, allRows, database]);
  // from a little before the earliest row to a little after the last one, and always around today, read
  // once when the timeline is first shown
  const [today] = useState(() => new Date());
  const [first, last] = useMemo(() => {
    let low = addDays(today, -14);
    let high = addDays(today, 45);
    for (const span of spans.values()) {
      if (span.start < low) low = span.start;
      if (span.end > high) high = span.end;
    }
    return [addDays(low, -7), addDays(high, 21)];
  }, [spans, today]);
  const origin = addDays(first, offset);
  const count = Math.max(30, daysBetween(origin, last) + 1);
  const days = Array.from({ length: count }, (_, index) => addDays(origin, index));

  if (!startProp) return <p className="muted db-hint">{t('database.timelineHint')}</p>;
  const unplaced = rows.filter((row) => !spans.has(row.id));
  const config = database.dependencies;
  const linkable = editable && !!config;
  const endId = endProp?.id ?? null;

  const shownSpan = (row: PageMeta, span: Span) =>
    drag?.id === row.id ? shiftSpan(span, drag.part, drag.days) : (preview?.get(row.id) ?? span);
  const barOf = (span: Span) => ({
    left: daysBetween(origin, span.start) * width,
    width: Math.max((daysBetween(span.start, span.end) + 1) * width, 6),
  });

  const save = (row: PageMeta, span: Span) =>
    writeShifted(
      row.id,
      spanValues(row, startProp.id, endId, span),
      dependencyShifts(allRows, database, startProp.id, endId, row.id, span),
    );

  const begin = (row: PageMeta, part: 'move' | 'start' | 'end') => (event: React.PointerEvent) => {
    if (!editable || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const span = spans.get(row.id);
    if (!span) return;
    const x = event.clientX;
    let days = 0;
    const move = (moved: PointerEvent) => {
      days = Math.round((moved.clientX - x) / width);
      setDrag({ id: row.id, part, days });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      // a click without a drag opens the row
      if (days === 0 && part === 'move') openRow(row.id);
      else if (days !== 0) save(row, shiftSpan(span, part, days));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // the row dropped on waits for the row dragged from, and is moved past it when they would overlap
  const addDependency = (fromId: PageId, toId: PageId) => {
    const from = allRows.find((row) => row.id === fromId);
    const to = allRows.find((row) => row.id === toId);
    if (!config || !from || !to || fromId === toId) return;
    const current = relationTitles(to.properties[config.blockedBy]);
    if (current.some((title) => same(title, displayTitle(from)))) return;
    const value = [...current, displayTitle(from)];
    const linked = allRows.map((row) =>
      row.id === toId ? { ...row, properties: { ...row.properties, [config.blockedBy]: value } } : row,
    );
    const span = spans.get(fromId) ?? rowSpan(from, startProp.id, endId);
    writeShifted(
      toId,
      { [config.blockedBy]: value },
      span ? dependencyShifts(linked, database, startProp.id, endId, fromId, span) : [],
    );
  };

  // a dependency taken off both sides, whichever of them it was written on
  const removeDependency = ({ from, to }: Dependency) => {
    const blocker = allRows.find((row) => row.id === from);
    const waiting = allRows.find((row) => row.id === to);
    if (!config || !blocker || !waiting) return;
    const now = Date.now();
    const without = (row: PageMeta, propId: string, title: string): Command[] => {
      const titles = relationTitles(row.properties[propId]);
      const kept = titles.filter((item) => !same(item, title));
      return kept.length === titles.length
        ? []
        : [setProperties(row.id, { [propId]: kept.length ? kept : null }, now)];
    };
    const commands = [
      ...without(waiting, config.blockedBy, displayTitle(blocker)),
      ...without(blocker, config.blocking, displayTitle(waiting)),
    ];
    if (commands.length) runAll(commands);
  };

  const beginLink = (row: PageMeta) => (event: React.PointerEvent) => {
    if (!linkable || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const point = (moved: { clientX: number; clientY: number }) => {
      const box = layer.current?.getBoundingClientRect();
      return { from: row.id, x: moved.clientX - (box?.left ?? 0), y: moved.clientY - (box?.top ?? 0) };
    };
    setLinking(point(event));
    const move = (moved: PointerEvent) => setLinking(point(moved));
    const up = (ended: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLinking(null);
      const target = document
        .elementFromPoint(ended.clientX, ended.clientY)
        ?.closest<HTMLElement>('[data-timeline-row]')?.dataset.timelineRow;
      if (target && target !== row.id) addDependency(row.id, target);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const months: Array<{ label: string; left: number; width: number }> = [];
  days.forEach((day, index) => {
    if (index === 0 || day.getDate() === 1) {
      months.push({
        label: day.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' }),
        left: index * width,
        width: 0,
      });
    }
    months[months.length - 1]!.width += width;
  });
  const todayIndex = daysBetween(origin, today);

  // the arrows between the rows shown, from the end of the row waited for to the start of the one waiting,
  // red while it starts before the other ends
  const rowIndex = new Map(placed.map((item, index) => [item.row.id, index]));
  const middle = (index: number) => index * ROW_HEIGHT + ROW_HEIGHT / 2;
  const arrows = config
    ? edges.flatMap((edge) => {
        const a = rowIndex.get(edge.from);
        const b = rowIndex.get(edge.to);
        if (a === undefined || b === undefined) return [];
        const fromSpan = shownSpan(placed[a]!.row, placed[a]!.span);
        const toSpan = shownSpan(placed[b]!.row, placed[b]!.span);
        const fromBar = barOf(fromSpan);
        const x1 = fromBar.left + fromBar.width;
        const x2 = barOf(toSpan).left;
        const [y1, y2] = [middle(a), middle(b)];
        // straight across and down when there is room before the waiting row starts, else round behind it
        const path =
          x2 - x1 >= 16
            ? `M${x1} ${y1}H${x1 + 8}V${y2}H${x2 - 1}`
            : `M${x1} ${y1}H${x1 + 8}V${(y1 + y2) / 2}H${x2 - 8}V${y2}H${x2 - 1}`;
        return [{ edge, path, conflict: inConflict(fromSpan, toSpan) }];
      })
    : [];
  const linkFrom = linking ? rowIndex.get(linking.from) : undefined;
  const linkBar =
    linkFrom !== undefined ? barOf(shownSpan(placed[linkFrom]!.row, placed[linkFrom]!.span)) : null;
  const nameOf = (id: PageId) => displayTitle(allRows.find((row) => row.id === id));

  return (
    <div className="db-timeline">
      <div className="db-timeline-bar">
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.timelineEarlier')}
          onClick={() => setOffset(offset - (scale === 'quarter' ? 90 : scale === 'month' ? 30 : 7))}
        >
          <ChevronLeft size={14} />
        </button>
        <button
          type="button"
          className="button small"
          onClick={() => {
            setOffset(0);
            requestAnimationFrame(() =>
              scroller.current?.scrollTo({ left: Math.max(0, daysBetween(first, today) * width - 120) }),
            );
          }}
        >
          {t('daily.today')}
        </button>
        <button
          type="button"
          className="icon-button small"
          aria-label={t('database.timelineLater')}
          onClick={() => setOffset(offset + (scale === 'quarter' ? 90 : scale === 'month' ? 30 : 7))}
        >
          <ChevronRight size={14} />
        </button>
        <div className="segmented" role="radiogroup" aria-label={t('database.timelineScale')}>
          {(['week', 'month', 'quarter'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={scale === value}
              className={scale === value ? 'is-active' : ''}
              onClick={() => setScale(value)}
            >
              {t(`database.timelineScales.${value}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="db-timeline-scroll" ref={scroller}>
        <div className="db-timeline-grid" style={{ width: count * width + TITLE_WIDTH }}>
          <div className="db-timeline-head">
            <div className="db-timeline-corner" />
            <div className="db-timeline-axis" style={{ width: count * width }}>
              {months.map((month) => (
                <span
                  key={month.left}
                  className="db-timeline-month"
                  style={{ left: month.left, width: month.width }}
                >
                  {month.width >= 60 ? month.label : ''}
                </span>
              ))}
              {scale !== 'quarter' &&
                days.map((day, index) => (
                  <span
                    key={dateKey(day)}
                    className={`db-timeline-day${day.getDay() === 0 || day.getDay() === 6 ? ' is-weekend' : ''}`}
                    style={{ left: index * width, width }}
                  >
                    {scale === 'week' || day.getDate() % 5 === 1 ? day.getDate() : ''}
                  </span>
                ))}
            </div>
          </div>
          {config && (
            <svg
              ref={layer}
              className="db-timeline-deps"
              style={{
                left: TITLE_WIDTH,
                top: HEAD_HEIGHT,
                width: count * width,
                height: placed.length * ROW_HEIGHT,
              }}
            >
              <defs>
                {(['', 'conflict'] as const).map((kind) => (
                  <marker
                    key={kind}
                    id={`${markerId}${kind}`}
                    viewBox="0 0 8 8"
                    refX="7"
                    refY="4"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path
                      d="M0 0L8 4L0 8z"
                      className={`db-timeline-arrowhead${kind ? ' is-conflict' : ''}`}
                    />
                  </marker>
                ))}
              </defs>
              {arrows.map(({ edge, path, conflict }) => {
                const names = { from: nameOf(edge.from), to: nameOf(edge.to) };
                return (
                  <g
                    key={`${edge.from}-${edge.to}`}
                    className={`db-timeline-dep${conflict ? ' is-conflict' : ''}`}
                  >
                    <path d={path} markerEnd={`url(#${markerId}${conflict ? 'conflict' : ''})`} />
                    <path
                      d={path}
                      className={`db-timeline-dep-hit${editable ? ' is-editable' : ''}`}
                      onClick={(event) =>
                        editable &&
                        setArrowMenu({ edge, at: new DOMRect(event.clientX, event.clientY, 0, 0) })
                      }
                    >
                      <title>
                        {conflict
                          ? t('database.dependencyConflict', names)
                          : t('database.dependencyArrow', names)}
                      </title>
                    </path>
                  </g>
                );
              })}
              {linking && linkBar && linkFrom !== undefined && (
                <line
                  className="db-timeline-dep-draft"
                  x1={linkBar.left + linkBar.width}
                  y1={middle(linkFrom)}
                  x2={linking.x}
                  y2={linking.y}
                />
              )}
            </svg>
          )}
          {placed.map(({ row, span, entry }) => {
            const moving = shownSpan(row, span);
            const { left, width: length } = barOf(moving);
            const tint = titleTint(tints.get(row.id));
            const title = displayTitle(row);
            return (
              <div
                key={row.id}
                className={`db-timeline-row${linking?.from === row.id ? ' is-linking' : ''}`}
                data-timeline-row={row.id}
                data-row-id={row.id}
              >
                <div
                  className="db-timeline-title"
                  style={entry ? { paddingLeft: 4 + nestIndent(entry.depth) } : undefined}
                >
                  {entry && nesting && (
                    <NestToggle
                      row={row}
                      childCount={entry.childCount}
                      open={nesting.expanded.has(row.id)}
                      onToggle={() => nesting.toggle(row.id)}
                    />
                  )}
                  <button
                    type="button"
                    className="db-timeline-name"
                    data-page-id={row.id}
                    onClick={() => openRow(row.id)}
                  >
                    {title}
                  </button>
                </div>
                <div className="db-timeline-lane" style={{ width: count * width }}>
                  {todayIndex >= 0 && todayIndex < count && (
                    <span className="db-timeline-today" style={{ left: todayIndex * width + width / 2 }} />
                  )}
                  <div
                    className={`db-timeline-item${drag?.id === row.id ? ' is-dragging' : ''}${
                      preview?.has(row.id) ? ' is-shifting' : ''
                    }${tint ? ' has-tint' : ''}`}
                    style={{ left, width: length, ...tintStyle(tint) }}
                    title={`${title} · ${moving.start.toLocaleDateString(dateLocale())}${
                      endProp ? ` – ${moving.end.toLocaleDateString(dateLocale())}` : ''
                    }`}
                    onPointerDown={begin(row, 'move')}
                  >
                    {editable && endProp && (
                      <span className="db-timeline-handle is-start" onPointerDown={begin(row, 'start')} />
                    )}
                    <span className="db-timeline-label">{length >= 40 ? title : ''}</span>
                    {editable && endProp && (
                      <span className="db-timeline-handle is-end" onPointerDown={begin(row, 'end')} />
                    )}
                    {linkable && (
                      <span
                        className="db-timeline-link"
                        title={t('database.addDependency', { title })}
                        onPointerDown={beginLink(row)}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {arrowMenu && (
        <Menu
          anchor={arrowMenu.at}
          label={t('database.dependencies')}
          onClose={() => setArrowMenu(null)}
          entries={[
            {
              heading: t('database.dependencyArrow', {
                from: nameOf(arrowMenu.edge.from),
                to: nameOf(arrowMenu.edge.to),
              }),
            },
            {
              label: t('database.removeDependency'),
              icon: X,
              danger: true,
              onSelect: () => removeDependency(arrowMenu.edge),
            },
          ]}
        />
      )}
      {unplaced.length > 0 && (
        <details className="db-timeline-unplaced">
          <summary>{t('database.timelineNoDate', { count: unplaced.length })}</summary>
          <ul>
            {unplaced.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    if (editable) {
                      // a row without a date is put on today, to be dragged where it belongs
                      run({
                        type: 'page.setProperties',
                        id: row.id,
                        values: { [startProp.id]: dateKey(new Date()) },
                        now: Date.now(),
                      });
                    } else openRow(row.id);
                  }}
                >
                  {displayTitle(row)}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
