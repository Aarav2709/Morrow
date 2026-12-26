// how a database's date property reads: its day in the property's format, its time, the day or time it runs to
// and the zone its times are in
import { parseDateKey } from '../core/daily';
import { parseDateValue } from '../core/dates';
import type { TimeStyle } from '../core/dates';
import type { PropDef, PropValue } from '../core/model';
import { formatDate } from '../core/templates';
import { describeDate, describeTime } from './editor/Structure';
import { dateLocale } from './i18n';
import { zonedMoment } from './zones';

export const DEFAULT_PATTERN = 'ddd D MMM YYYY';

// a time of day the way the property shows it, on twelve or twenty four hours or as this computer does
export function describeClock(time: string, style: TimeStyle | undefined): string {
  if (!style) return describeTime(time);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(2000, 0, 1, hour ?? 0, minute ?? 0).toLocaleTimeString(dateLocale(), {
    hour: style === '12h' ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: style === '12h' ? 'h12' : 'h23',
  });
}

// the zone's short name at that moment, GMT+1 or CET, for a time written in a zone of its own
function zoneName(zone: string, at: number): string {
  try {
    const part = new Intl.DateTimeFormat(dateLocale(), { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(new Date(at))
      .find((item) => item.type === 'timeZoneName');
    return part?.value ?? zone;
  } catch {
    return zone;
  }
}

// a word of a pattern made of nothing but its letters, in either case. de in D de MMMM is not one
const PATTERN_WORD = /^(?:y{4}|yy|m{1,4}|d{1,4}|hh?|ss)+$/i;

// a pattern typed in small letters, dd/mm/yyyy, as the day, month and year it means. mm is the month unless
// it comes after the hour
export function readPattern(pattern: string): string {
  let afterHour = false;
  return pattern.replace(/\[[^\]]*\]|\p{L}+/gu, (word) =>
    word.startsWith('[') || !PATTERN_WORD.test(word)
      ? word
      : word.replace(/y+|m+|d+|h+|s+/gi, (part) => {
          const letter = part[0]!.toLowerCase();
          const minutes = letter === 'm' && afterHour && part === 'mm';
          afterHour = letter === 'h';
          return minutes || letter === 's' || (letter === 'd' && part.length > 2) ? part : part.toUpperCase();
        }),
  );
}

// whether a custom pattern writes the time itself, its literal text in brackets left aside
const patternHasTime = (pattern: string) => /H|mm/.test(pattern.replace(/\[[^\]]*\]/g, ''));

// a date property's value as it reads in a cell or on a card: the day in the property's format, its time, the
// day or time it runs to after an arrow, and the zone when the property has one
export function describeDateValue(prop: PropDef, value: PropValue, today = new Date()): string {
  const parsed = parseDateValue(value);
  if (!parsed) return typeof value === 'string' ? value : '';
  const style = prop.dateStyle ?? 'short';
  const pattern = style === 'custom' ? readPattern(prop.datePattern || DEFAULT_PATTERN) : null;
  const part = (key: string, time: string | null) => {
    if (pattern) {
      const date = parseDateKey(key)!;
      if (time) date.setHours(Number(time.slice(0, 2)), Number(time.slice(3)));
      const text = formatDate(date, pattern, dateLocale());
      return time && !patternHasTime(pattern) ? `${text} ${describeClock(time, prop.timeStyle)}` : text;
    }
    const day = describeDate(key, today, style === 'custom' ? 'short' : style);
    return time ? `${day} ${describeClock(time, prop.timeStyle)}` : day;
  };
  let text = part(parsed.start, parsed.startTime);
  if (parsed.end && !(parsed.end === parsed.start && parsed.endTime === parsed.startTime)) {
    // a range within one day names the day once, 5 Jan 2026 09:00 → 10:30
    const end =
      parsed.end === parsed.start && parsed.endTime && !pattern
        ? describeClock(parsed.endTime, prop.timeStyle)
        : part(parsed.end, parsed.endTime);
    text = `${text} → ${end}`;
  }
  if (prop.timeZone && (parsed.startTime || parsed.endTime)) {
    const day = parseDateKey(parsed.start)!;
    const [hour, minute] = (parsed.startTime ?? '00:00').split(':').map(Number);
    const at = zonedMoment(day.getFullYear(), day.getMonth(), day.getDate(), hour!, minute!, prop.timeZone);
    text = `${text} ${zoneName(prop.timeZone, at)}`;
  }
  return text;
}
