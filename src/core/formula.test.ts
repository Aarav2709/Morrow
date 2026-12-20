import { describe, expect, it } from 'vitest';
import { computeFormula, FORMULA_NAMES, FormulaText } from './formula';
import type { FormulaInput } from './formula';

const props: Record<string, number | string | boolean | null> = {
  Price: 12.5,
  Count: 4,
  Done: true,
  Due: '2026-10-20',
  Name: 'Tea',
};
const run = (source: string) => computeFormula(source, (name) => props[name] ?? null, new Date(2026, 9, 16));

describe('formulas', () => {
  it('does arithmetic with properties in the usual order', () => {
    expect(run('prop("Price") * prop("Count") + 1').value).toBe(51);
    expect(run('2 ^ 3 ^ 2').value).toBe(512);
    expect(run('-(1 + 2) * 3').value).toBe(-9);
    expect(run('round(10 / 3, 2)').value).toBe(3.33);
    expect(run('1 / 0').value).toBeNull();
  });

  it('handles text, conditions and logic', () => {
    expect(run('if(prop("Done"), "✅ done", "⏳ open")').value).toBe('✅ done');
    expect(run('concat(upper(prop("Name")), "!")').value).toBe('TEA!');
    expect(run('prop("Name") + " x" + prop("Count")').value).toBe('Tea x4');
    expect(run('prop("Count") > 3 and not empty(prop("Name"))').value).toBe(true);
    expect(run('contains(prop("Name"), "e")').value).toBe(true);
  });

  it('works with dates', () => {
    expect(run('dateBetween(prop("Due"), today(), "days")').value).toBe(4);
    expect(run('dateAdd(prop("Due"), 1, "months")').value).toBe('2026-11-20');
  });

  it('reports mistakes instead of throwing', () => {
    expect(run('prop("Price" *').error).toBeTruthy();
    expect(run('nope(1)').error).toContain('nope');
    expect(run('"open').error).toContain('quote');
    expect(run('').value).toBeNull();
  });
});

describe('formulas written in notion', () => {
  const list = (source: string, extra: Record<string, unknown> = {}) =>
    computeFormula(
      source,
      (name) => ({ ...props, Tags: ['Work', 'Old', 'Home'], ...extra })[name] as never,
      new Date(2026, 9, 16, 9, 30),
    );

  it('reads methods, conditions, lists and named values', () => {
    expect(list('prop("Name").length()').value).toBe(3);
    expect(list('prop("Tags").filter(current != "Old").length()').value).toBe(2);
    expect(list('prop("Tags").map(current.upper()).join(" / ")').value).toBe('WORK / OLD / HOME');
    expect(list('prop("Tags").includes("Home")').value).toBe(true);
    expect(list('prop("Tags").sort()').value).toBe('Home, Old, Work');
    expect(list('[3, 1, 2].sort().first()').value).toBe(1);
    expect(list('prop("Count") > 3 ? "Many" : "Few"').value).toBe('Many');
    expect(
      list('lets(total, prop("Price") * prop("Count"), tax, 0.1, round(total * (1 + tax), 2))').value,
    ).toBe(55);
    expect(list('let(x, 2, x ^ 3)').value).toBe(8);
    expect(list('ifs(prop("Count") > 10, "Lots", prop("Count") > 3, "Some", "None")').value).toBe('Some');
    expect(list('/* a note */ sum([1, 2], 3) + mean(2, 4) + median([1, 9, 5])').value).toBe(14);
    expect(list('prop("Tags").count(current.contains("o"))').value).toBe(3);
    expect(list('[1, 2, 3].some(current > 2) and [1, 2].every(current < 3)').value).toBe(true);
  });

  it('handles text the way notion does', () => {
    expect(list('replace("a-b-c", "-", "+")').value).toBe('a+b-c');
    expect(list('replaceAll("a-b-c", "-", "+")').value).toBe('a+b+c');
    expect(list('test("Order 42", "[0-9]+")').value).toBe(true);
    expect(list('match("a1 b22", "[0-9]+")').value).toBe('1, 22');
    expect(list('"7".padStart(3, "0")').value).toBe('007');
    expect(list('substring("Morrow", 0, 3)').value).toBe('Mor');
    expect(list('"a,b".split(",").length()').value).toBe(2);
    expect(list('style("Hi", "b", "red")').value).toBe('Hi');
    expect(list('join(", ", "a", "b")').value).toBe('a, b');
  });

  it('works with dates the way notion does', () => {
    expect(list('formatDate(prop("Due"), "dddd, MMMM Do YYYY")').value).toBe('Tuesday, October 20th 2026');
    expect(list('prop("Due").formatDate("[Week] w")').value).toBe('Week 43');
    expect(list('dateSubtract(prop("Due"), 1, "weeks")').value).toBe('2026-10-13');
    expect(list('dateBetween("2026-12-01", "2026-10-20", "months")').value).toBe(1);
    expect(list('day(prop("Due"))').value).toBe(2);
    expect(list('date(prop("Due"))').value).toBe(20);
    expect(list('hour(now())').value).toBe(9);
    expect(list('fromTimestamp(timestamp(prop("Due")))').value).toBe('2026-10-20');
    expect(list('today()').value).toBe('2026-10-16');
  });

  it("knows the rest of notion's functions for numbers, text and lists", () => {
    const near = (source: string, wanted: number) => expect(list(source).value).toBeCloseTo(wanted, 10);
    near('cbrt(27)', 3);
    near('exp(1)', Math.E);
    near('ln(e())', 1);
    near('log10(1000)', 3);
    near('log2(8)', 3);
    near('sign(-4)', -1);
    near('pi()', Math.PI);
    near('add(2, 3).subtract(1).multiply(6).divide(4)', 6);
    expect(list('equal(1, 1)').value).toBe(true);
    expect(list('unequal("a", "b")').value).toBe(true);
    expect(list('padEnd("a", 4, "-")').value).toBe('a---');
    expect(list('"7".padStart(3, "0")').value).toBe('007');
    expect(list('prop("Tags").findIndex(current == "Old")').value).toBe(1);
    expect(list('[1, 2, 3, 4, 5].splice(1, 1)').value).toBe('1, 3, 4, 5');
    expect(list('[1, 2, 3, 4, 5].splice(-1, 1)').value).toBe('1, 2, 3, 4');
    expect(list('[1, 2, 3, 4, 5].splice(1, 0, "a", "b")').value).toBe('1, a, b, 2, 3, 4, 5');
    expect(list('[1, 2, 3].splice(1)').value).toBe('1');
    expect(list('["ccc", "a", "bb"].sort(current.length())').value).toBe('a, bb, ccc');
    expect(list('name("Ana Ruiz <ana@example.org>")').value).toBe('Ana Ruiz');
    expect(list('email("Ana Ruiz <ana@example.org>")').value).toBe('ana@example.org');
    expect(list('["Ana (ana@example.org)", "Bo"].map(current.email())').value).toBe('ana@example.org, ');
    expect(list('name("ana@example.org")').value).toBe('ana@example.org');
    expect(list('email("Bo")').value).toBeNull();
  });

  it('writes numbers the way formatNumber asks', () => {
    const cases: Array<[string, string]> = [
      ['1234.formatNumber()', '1,234'],
      ['12345.formatNumber("commas", 2)', '12,345.00'],
      ['formatNumber(0.856, "percent")', '85.6%'],
      ['formatNumber(1234567, "humanize")', '1.2M'],
      ['formatNumber(12345678, "bytes_decimal")', '12.35 MB'],
      ['formatNumber(12345, "bytes")', '12.06 KiB'],
      ['formatNumber(1, "bytes_decimal", 4)', '1 B'],
      ['formatNumber(1234.56, "usd")', '$1,234.56'],
      ['formatNumber(1234.56, "dollar", 0)', '$1,235'],
      ['formatNumber(1234.56, "aud")', 'A$1,234.56'],
      ['formatNumber(1234.56, "yen")', '¥1,235'],
      ['formatNumber(1234.56, "try")', 'TRY 1,234.56'],
      ['formatNumber(-1234.56, "eur")', '-€1,234.56'],
    ];
    for (const [source, wanted] of cases) expect(list(source).value, source).toBe(wanted);
    expect(list('formatNumber(1, "shells")').error).toContain('shells');
    expect(list('formatNumber("words")').value).toBeNull();
  });

  it('makes a range of two dates, the earlier one first', () => {
    expect(list('dateRange("2026-01-05", "2026-01-08")').value).toBe('2026-01-05/2026-01-08');
    expect(list('dateRange("2026-01-08T10:30", "2026-01-05")').value).toBe('2026-01-05/2026-01-08T10:30');
    expect(list('dateRange("2026-01-05", "2026-01-05")').value).toBe('2026-01-05');
    expect(list('dateRange("2026-01-05", "")').value).toBe('2026-01-05');
    expect(list('dateRange("2026-01-05", "2026-01-08").dateEnd()').value).toBe('2026-01-08');
    expect(list('parseDate("2026-01-05")').value).toBe('2026-01-05');
  });

  it('gives words styles and links, which every other function reads as plain words', () => {
    const runs = (source: string) => list(source).runs;
    expect(list('style("Luffy", "b", "i", "blue")')).toEqual({
      value: 'Luffy',
      runs: [{ text: 'Luffy', bold: true, italic: true, color: 'blue' }],
      error: null,
    });
    expect(runs('"Chopper".style("s", "yellow_background")')).toEqual([
      { text: 'Chopper', strike: true, background: 'yellow' },
    ]);
    // the last colour wins, default takes one off, and a style left empty by a condition is none
    expect(runs('style("a", "red", "blue")')).toEqual([{ text: 'a', color: 'blue' }]);
    expect(runs('style("a", "b", "red").style("default", if(false, "red", ""))')).toEqual([
      { text: 'a', bold: true },
    ]);
    expect(runs('style("a", "b", "u").unstyle("b")')).toEqual([{ text: 'a', underline: true }]);
    expect(runs('style("a", "b", "u").unstyle()')).toBeUndefined();
    expect(list('style("a", "loud")').error).toContain('loud');
    // styles stay through the ways text is put together, cut and repeated
    expect(runs('"Is " + style("Red", "red").upper() + "!"')).toEqual([
      { text: 'Is ' },
      { text: 'RED', color: 'red' },
      { text: '!' },
    ]);
    expect(runs('style("★", "yellow").repeat(2).padEnd(3, "☆")')).toEqual([
      { text: '★', color: 'yellow' },
      { text: '★', color: 'yellow' },
      { text: '☆' },
    ]);
    expect(runs('prop("Tags").map(current == "Old" ? current.style("s") : current).join(" / ")')).toEqual([
      { text: 'Work' },
      { text: ' / ' },
      { text: 'Old', strike: true },
      { text: ' / ' },
      { text: 'Home' },
    ]);
    expect(runs('(style("ab", "b") + "cd").slice(1, 3)')).toEqual([{ text: 'b', bold: true }, { text: 'c' }]);
    expect(list('(style("ab", "b") + "cd").slice(1, 3)').value).toBe('bc');
    expect(list('style("12", "b").toNumber() + 1').value).toBe(13);
    expect(list('style("Tea", "b") == prop("Name")').value).toBe(true);
    // a link of words, of an address alone, and one unstyle leaves
    expect(runs('link("Site", "https://example.org")')).toEqual([
      { text: 'Site', href: 'https://example.org' },
    ]);
    expect(runs('link("", "https://example.org")')).toEqual([
      { text: 'https://example.org', href: 'https://example.org' },
    ]);
    expect(runs('"Site".style("b").link("https://example.org").unstyle()')).toEqual([
      { text: 'Site', href: 'https://example.org' },
    ]);
    expect(list('link("Site", "")')).toEqual({ value: 'Site', error: null });
  });

  it('reads the pages a relation names, their ids and their properties', () => {
    const page = (title: string, id: string, price: number) =>
      new FormulaText([{ text: title }], {
        id: () => id,
        prop: (name): FormulaInput => (name === 'Price' ? price : null),
      });
    const answer = (source: string) =>
      computeFormula(
        source,
        (name) => (name === 'Items' ? [page('Pen', 'p1', 2), page('Ink', 'p2', 5)] : 'Pen'),
        new Date(),
        undefined,
        'self',
      );
    expect(answer('id()').value).toBe('self');
    expect(answer('prop("Items").first().id()').value).toBe('p1');
    expect(answer('id("Pen")').value).toBeNull();
    expect(answer('prop("Items").map(current.prop("Price")).sum()').value).toBe(7);
    expect(answer('prop("Items").filter(current.prop("Price") > 3)').value).toBe('Ink');
    expect(answer('prop("Items").sort(current.prop("Price") * -1)').value).toBe('Ink, Pen');
    expect(answer('prop("Items")')).toEqual({ value: 'Pen, Ink', error: null });
    expect(answer('prop("Items").includes("Ink")').value).toBe(true);
    expect(answer('"Open".link(id())').runs).toEqual([{ text: 'Open', href: 'self' }]);
  });

  it("lists notion's functions in the help and knows each one it lists", () => {
    for (const name of FORMULA_NAMES) {
      const { error } = list(`${name}()`);
      expect(error ?? '', name).not.toContain('There is no function');
    }
    const listed = new Set(FORMULA_NAMES);
    for (const name of (
      'padEnd link style unstyle formatNumber cbrt exp ln log10 log2 sign pi e dateRange ' +
      'dateStart dateEnd parseDate findIndex splice name email id add subtract multiply divide equal unequal'
    ).split(' '))
      expect(listed.has(name), name).toBe(true);
  });

  it('reports a name used without being given', () => {
    expect(list('total + 1').error).toContain('total');
    expect(list('let(x, 1)').error).toBeTruthy();
  });
});

describe('rollups over a relation', () => {
  it('work out a number from the rows a relation points at', async () => {
    const { formulaResult, rollupOf, setRelatedLookup } = await import('./database');
    expect(rollupOf([1, 2, 3], 'sum')).toBe(6);
    expect(rollupOf([true, false, true, true], 'percentChecked')).toBe(75);
    expect(rollupOf(['a', null, 'b'], 'list')).toBe('a, b');
    const tasks = {
      properties: [
        { id: 'hours', name: 'Hours', type: 'number' as const, options: [] },
        { id: 'done', name: 'Done', type: 'checkbox' as const, options: [] },
      ],
      views: [],
    };
    const row = (title: string, hours: number, done: boolean) =>
      ({ id: title, title, properties: { hours, done } }) as never;
    setRelatedLookup((titles) =>
      [row('Write', 3, true), row('Edit', 2, false)]
        .filter((page) => titles.includes((page as { title: string }).title))
        .map((page) => ({ page, database: tasks })),
    );
    const project = {
      properties: [
        { id: 'rel', name: 'Tasks', type: 'relation' as const, options: [] },
        {
          id: 'f',
          name: 'Hours',
          type: 'formula' as const,
          options: [],
          formula: 'rollup("Tasks", "Hours", "sum")',
        },
      ],
      views: [],
    };
    const page = { id: 'p', title: 'Book', properties: { rel: ['Write', 'Edit'] } } as never;
    expect(formulaResult(page, project.properties[1]!, project).value).toBe(5);
    const done = { ...project.properties[1]!, formula: 'rollup("Tasks", "Done", "percentChecked")' };
    expect(formulaResult(page, done, project).value).toBe(50);
    setRelatedLookup(null);
  });
});
