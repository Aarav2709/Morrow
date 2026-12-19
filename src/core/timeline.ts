import { dateKey, parseDateKey } from './daily';
import { dateEnd, dateStart, moveDateValue, withDateDays } from './dates';
import type { PageMeta } from './model';

// where rows sit on a timeline, from a start date to an end date, in local days

export interface Span {
  start: Date;
  end: Date;
}

const DAY = 86_400_000;

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

// whole days from one date to another, the same across a change of the clocks
export const daysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) /
      DAY,
  );

// where a row sits on the timeline: from its start date to its end date, which is the second date property
// when the view has one or else the day its date runs to. one day when it has no end or its end is before
// its start
export function rowSpan(row: PageMeta, startProp: string, endProp: string | null | undefined): Span | null {
  const startKey = dateStart(row.properties[startProp]);
  const start = startKey ? parseDateKey(startKey) : null;
  if (!start) return null;
  const endKey = endProp ? dateStart(row.properties[endProp]) : dateEnd(row.properties[startProp]);
  const end = endKey ? parseDateKey(endKey) : null;
  return { start, end: end && end >= start ? end : start };
}

// a row's new dates as the values to write into its properties, keeping their times. without a second date
// property the end is the day its own date runs to
export function spanValues(
  row: PageMeta,
  startProp: string,
  endProp: string | null,
  span: Span,
): Record<string, string> {
  const [start, end] = [dateKey(span.start), dateKey(span.end)];
  return endProp
    ? {
        [startProp]: moveDateValue(row.properties[startProp], start),
        [endProp]: moveDateValue(row.properties[endProp], end),
      }
    : { [startProp]: withDateDays(row.properties[startProp], start, end) };
}

// a row's dates moved by whole days, its start, its end, or both at once
export function shiftSpan(span: Span, part: 'move' | 'start' | 'end', days: number): Span {
  if (part === 'move') return { start: addDays(span.start, days), end: addDays(span.end, days) };
  if (part === 'start') {
    const start = addDays(span.start, days);
    return { start: start > span.end ? span.end : start, end: span.end };
  }
  const end = addDays(span.end, days);
  return { start: span.start, end: end < span.start ? span.start : end };
}
