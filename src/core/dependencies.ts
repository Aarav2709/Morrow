import { resolveRows, titleIndex } from './hierarchy';
import type { DatabaseDef, PageId, PageMeta, PropValue } from './model';
import { addDays, daysBetween, rowSpan, spanValues } from './timeline';
import type { Span } from './timeline';

// dependencies: a row that can't start before others are done names them in its blocked by relation, and the
// two-way blocking relation of each of them lists it back. by title, as every relation is

export interface Dependency {
  // the row that has to be done first
  from: PageId;
  // the row that waits for it
  to: PageId;
}

// every pair of rows where one waits for the other, read from both sides so a link written on either side
// alone still counts
export function dependencyEdges(rows: readonly PageMeta[], database: DatabaseDef): Dependency[] {
  const config = database.dependencies;
  if (!config) return [];
  const index = titleIndex(rows);
  const seen = new Set<string>();
  const out: Dependency[] = [];
  const add = (from: PageId, to: PageId) => {
    const key = `${from}\n${to}`;
    if (from === to || seen.has(key)) return;
    seen.add(key);
    out.push({ from, to });
  };
  for (const row of rows) {
    for (const blocker of resolveRows(index, row.properties[config.blockedBy], row.id))
      add(blocker.id, row.id);
    for (const waiting of resolveRows(index, row.properties[config.blocking], row.id))
      add(row.id, waiting.id);
  }
  return out;
}

// a row that starts on or before the day a row it waits for ends
export function inConflict(blocker: Span, waiting: Span): boolean {
  return waiting.start <= blocker.end;
}

// the rows that wait on a moved row, and on those, in an order where a row comes after every row before it
// that leads to it. a loop of rows waiting on each other is followed once round
function downstream(movedId: PageId, edges: readonly Dependency[]): PageId[] {
  const next = new Map<PageId, PageId[]>();
  for (const { from, to } of edges) next.set(from, [...(next.get(from) ?? []), to]);
  const visited = new Set<PageId>([movedId]);
  const finished: PageId[] = [];
  // depth first without recursion, so a long chain of rows can't run out of stack
  const stack: Array<{ id: PageId; at: number }> = [{ id: movedId, at: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    const out = next.get(top.id) ?? [];
    if (top.at < out.length) {
      const child = out[top.at++]!;
      if (!visited.has(child)) {
        visited.add(child);
        stack.push({ id: child, at: 0 });
      }
    } else {
      stack.pop();
      finished.push(top.id);
    }
  }
  return finished.reverse().filter((id) => id !== movedId);
}

// what the rows waiting on a row change to when its dates are changed to span, by the database's way of
// shifting: past its new end when they would start before it, or by as much as its end moved so the gaps
// stay. the moved row itself is never moved again, so a loop of rows ends where it started
export function shiftedSpans(
  rows: readonly PageMeta[],
  database: DatabaseDef,
  startProp: string,
  endProp: string | null,
  movedId: PageId,
  span: Span,
): Array<{ id: PageId; span: Span }> {
  const shift = database.dependencies?.shift ?? 'overlap';
  if (!database.dependencies || shift === 'none') return [];
  const moved = rows.find((row) => row.id === movedId);
  if (!moved) return [];
  const before = rowSpan(moved, startProp, endProp);
  const edges = dependencyEdges(rows, database);
  const order = downstream(movedId, edges);
  if (!order.length) return [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const spans = new Map<PageId, Span>([[movedId, span]]);
  const changed = new Set<PageId>([movedId]);
  const out: Array<{ id: PageId; span: Span }> = [];
  const write = (id: PageId, next: Span) => {
    spans.set(id, next);
    changed.add(id);
    out.push({ id, span: next });
  };
  const spanOf = (id: PageId) => {
    if (!spans.has(id)) {
      const row = byId.get(id);
      const found = row ? rowSpan(row, startProp, endProp) : null;
      if (found) spans.set(id, found);
    }
    return spans.get(id) ?? null;
  };
  if (shift === 'keep') {
    // a row given dates for the first time has no gaps to keep yet
    const days = before ? daysBetween(before.end, span.end) : 0;
    if (days === 0) return [];
    for (const id of order) {
      const current = spanOf(id);
      if (current) write(id, { start: addDays(current.start, days), end: addDays(current.end, days) });
    }
    return out;
  }
  const waitsFor = new Map<PageId, PageId[]>();
  for (const { from, to } of edges) waitsFor.set(to, [...(waitsFor.get(to) ?? []), from]);
  for (const id of order) {
    const current = spanOf(id);
    if (!current) continue;
    // the day after the latest end among the rows it waits for that have moved
    let earliest: Date | null = null;
    for (const from of waitsFor.get(id) ?? []) {
      const blocker = changed.has(from) ? spans.get(from) : undefined;
      const after = blocker ? addDays(blocker.end, 1) : null;
      if (after && (!earliest || after > earliest)) earliest = after;
    }
    if (!earliest || current.start >= earliest) continue;
    const days = daysBetween(current.start, earliest);
    write(id, { start: addDays(current.start, days), end: addDays(current.end, days) });
  }
  return out;
}

// the same shifts as the values to write into each row
export function dependencyShifts(
  rows: readonly PageMeta[],
  database: DatabaseDef,
  startProp: string,
  endProp: string | null,
  movedId: PageId,
  span: Span,
): Array<{ id: PageId; values: Record<string, PropValue> }> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return shiftedSpans(rows, database, startProp, endProp, movedId, span).flatMap(({ id, span: next }) => {
    const row = byId.get(id);
    return row ? [{ id, values: spanValues(row, startProp, endProp, next) }] : [];
  });
}
