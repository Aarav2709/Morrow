import { describe, expect, it } from 'vitest';
import { computeFormula } from './formula';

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
