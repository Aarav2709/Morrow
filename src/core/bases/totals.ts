// what can stand under a column of a base: its sum, its earliest date, how many of its rows are filled in
import { durationMs, identity, isBlank, isDate, isDuration, isProblem, kindOf } from './values';
import type { Value } from './values';

// lengths of time add up like numbers do, and their sum is one again
function counted(values: readonly Value[]): { numbers: number[]; back(result: number): Value } {
  const lengths = values.filter(isDuration);
  if (lengths.length && !values.some((value) => typeof value === 'number'))
    return { numbers: lengths.map(durationMs), back: (duration) => ({ duration, months: 0 }) };
  const numbers = values.flatMap((value) => {
    const number =
      typeof value === 'number' || typeof value === 'string' ? Number(value === '' ? NaN : value) : NaN;
    return Number.isFinite(number) ? [number] : [];
  });
  return { numbers, back: (result) => result };
}

const ofNumbers =
  (work: (numbers: number[]) => number) =>
  (values: readonly Value[]): Value => {
    const { numbers, back } = counted(values);
    return numbers.length ? back(work(numbers)) : null;
  };

const ofDates =
  (work: (times: number[]) => Value) =>
  (values: readonly Value[]): Value => {
    const times = values.filter(isDate).map((value) => value.date);
    return times.length ? work(times) : null;
  };

const low = (numbers: number[]) => numbers.reduce((a, b) => Math.min(a, b));
const high = (numbers: number[]) => numbers.reduce((a, b) => Math.max(a, b));
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const mean = (numbers: number[]) => sum(numbers) / numbers.length;

const count =
  (test: (value: Value) => boolean) =>
  (values: readonly Value[]): Value =>
    values.filter(test).length;

export const TOTALS = {
  Average: ofNumbers(mean),
  Min: ofNumbers(low),
  Max: ofNumbers(high),
  Sum: ofNumbers(sum),
  Range: (values: readonly Value[]): Value =>
    values.some(isDate)
      ? ofDates((times) => ({ duration: high(times) - low(times), months: 0 }))(values)
      : ofNumbers((numbers) => high(numbers) - low(numbers))(values),
  Median: ofNumbers((numbers) => {
    const sorted = [...numbers].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  }),
  Stddev: ofNumbers((numbers) => {
    const middle = mean(numbers);
    return Math.sqrt(mean(numbers.map((number) => (number - middle) ** 2)));
  }),
  Earliest: ofDates((times) => ({ date: low(times) })),
  Latest: ofDates((times) => ({ date: high(times) })),
  Checked: count((value) => value === true),
  Unchecked: count((value) => value === false),
  Empty: count(isBlank),
  Filled: count((value) => !isBlank(value)),
  Unique: (values: readonly Value[]): Value =>
    new Set(values.filter((value) => !isBlank(value)).map(identity)).size,
} satisfies Record<string, (values: readonly Value[]) => Value>;

export type TotalName = keyof typeof TOTALS;

export const isTotal = (name: string): name is TotalName => Object.hasOwn(TOTALS, name);

// the ones that say something about a column, by what is in it
export function totalsFor(values: readonly Value[]): TotalName[] {
  const kinds = new Set(values.filter((value) => !isBlank(value) && !isProblem(value)).map(kindOf));
  return [
    ...(kinds.has('number') || kinds.has('duration')
      ? (['Sum', 'Average', 'Median', 'Min', 'Max', 'Range', 'Stddev'] as const)
      : []),
    ...(kinds.has('date') ? (['Earliest', 'Latest', 'Range'] as const) : []),
    ...(kinds.has('boolean') ? (['Checked', 'Unchecked'] as const) : []),
    ...(['Filled', 'Empty', 'Unique'] as const),
  ].filter((name, index, all) => all.indexOf(name) === index);
}
