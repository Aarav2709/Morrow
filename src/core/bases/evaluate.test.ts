import { describe, expect, it } from 'vitest';
import { applyCommand } from '../commands';
import type { Command } from '../commands';
import { emptyWorkspace, newPageMeta } from '../model';
import type { DocNode, PageMeta, WorkspaceState } from '../model';
import { evaluate, Program } from './evaluate';
import type { BaseOptions } from './evaluate';
import { BaseError, parseExpression } from './expression';
import { display } from './values';
import type { Value } from './values';
import { Vault } from './vault';
import type { VaultContext } from './vault';

const NOW = new Date(2026, 10, 10, 12, 30).getTime();
const day = (year: number, month: number, date: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, date, hour, minute).getTime();

const words = (...content: DocNode[]): DocNode => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }],
});

function workspace(): WorkspaceState {
  const pages: Record<string, PageMeta> = {};
  const docs: Record<string, DocNode> = {};
  const add = (id: string, page: Partial<PageMeta>, doc: DocNode = words()) => {
    pages[id] = newPageMeta({
      id,
      parentId: null,
      createdAt: day(2026, 1, 1),
      updatedAt: day(2026, 11, 9),
      ...page,
    });
    docs[id] = doc;
  };
  add(
    'dune',
    {
      title: 'Dune',
      tags: ['book/fiction'],
      extra: {
        author: '[[Frank Herbert|Frank]]',
        price: 12.5,
        pages: '412',
        started: '2026-01-31',
        finished: '2026-03-01 18:30',
        genres: ['Space', 'Politics'],
        'share-price': 3,
        link: 'https://example.com/dune',
        size: { width: 10, Height: 20 },
        done: true,
        empty: null,
      },
    },
    words(
      { type: 'pageLink', attrs: { id: 'emma', target: 'Emma', label: 'Emma', alias: 'that one' } },
      { type: 'image', attrs: { fileId: 'Pictures/sand.png' } },
    ),
  );
  add('emma', { title: 'Emma', extra: { author: 'Austen', rating: 4 } });
  add('frank', { title: 'Frank Herbert', extra: { born: 1920 } });
  return { pages, docs };
}

const PATHS: Record<string, string> = {
  dune: 'Reading/Dune.md',
  emma: 'Reading/Emma.md',
  frank: 'Frank Herbert.md',
};

function work(
  source: string,
  options: BaseOptions & { on?: string; formulas?: Record<string, string> } = {},
): Value {
  const context: VaultContext = {
    pathOf: (id) => PATHS[id] ?? null,
    sizeOf: () => 2048,
    files: [{ path: 'Pictures/sand.png', size: 5, mtime: 9 }],
  };
  const { on = 'dune', formulas = {}, ...rest } = options;
  const vault = new Vault(workspace(), context);
  const program = new Program(vault, formulas, { now: NOW, ...rest });
  return evaluate(program.expression(source), { program, entry: vault.at({ page: on }) });
}
const said = (...args: Parameters<typeof work>) => display(work(...args));

describe('expressions of a base', () => {
  it('work out numbers and texts in the usual order', () => {
    expect(work('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(work('-(2 + 3) % 4')).toBe(-1);
    expect(work('"a" + 1 + null')).toBe('a1');
    expect(work('!(1 > 2) && "x" == "x"')).toBe(true);
    expect(work('\'it\\\'s \' + "\\"so\\""')).toBe('it\'s "so"');
    expect(work('[1, [2, "three"]].flat().length')).toBe(3);
    expect(work('5 / 0')).toBeNull();
  });

  it('tell a pattern from a division, and a name with a dash from a subtraction', () => {
    expect(work('"a:b:c".replace(/:/, "-") + "a:b:c".replace(/:/g, "-")')).toBe('a-b:ca-b-c');
    expect(work('/^du.e$/i.matches(file.basename)')).toBe(true);
    expect(work('price / 5 / 5')).toBe(0.5);
    expect(work('share-price * 2')).toBe(6);
    expect(work('price-rating', { on: 'emma' })).toBeNull();
    expect(work('10-share-price')).toBe(7);
    expect(work('note["share-price"]')).toBe(3);
  });

  it('take any letter or sign in a name', () => {
    const formulas = { '£total': '1 + 1', 'Größe (cm)': '3', précio: '4', 年: '5' };
    expect(work('formula.£total + formula["Größe (cm)"] + formula.précio + formula.年', { formulas })).toBe(
      14,
    );
  });

  it('say where a mistake is', () => {
    const problem = (source: string) => {
      try {
        parseExpression(source);
      } catch (error) {
        return error instanceof BaseError ? [error.problem, error.about] : error;
      }
      return null;
    };
    expect(problem('price >')).toEqual(['endsSoon', { source: 'price >' }]);
    expect(problem('"open')).toEqual(['quote', { source: '"open' }]);
    expect(problem('if(price, 1')).toEqual(['expected', { source: 'if(price, 1', name: ',' }]);
    expect(problem('price ? 1')).toEqual(['character', { source: 'price ? 1', name: '?' }]);
    expect(problem('price.')).toEqual(['afterDot', { source: 'price.' }]);
    expect(problem(`${'long + '.repeat(20)})`)).toEqual([
      'unexpected',
      { source: '…ng + long + long + long + long + long + )', name: ')' },
    ]);
    expect(() => work('dance()')).toThrow('Morrow does not know dance().');
    expect(() => work('price.dance()')).toThrow('Morrow does not know .dance().');
  });
});

describe('properties of a base', () => {
  it('are read whatever their case, and are nothing when a page has none', () => {
    expect(work('Price')).toBe(12.5);
    expect(work('note.price + note["PRICE"]')).toBe(25);
    expect(work('missing')).toBeNull();
    expect(work('missing + 1')).toBeNull();
    expect(work('missing.lower()')).toBeNull();
    expect(work('missing.contains("x") || missing > 1 || missing < 1')).toBe(false);
    expect(work('missing.isEmpty() && empty.isEmpty() && empty == missing')).toBe(true);
    expect(work('size.height + size["width"]')).toBe(30);
  });

  it('read links, web addresses and dates as what they are', () => {
    expect(work('author')).toEqual({ link: 'Frank', target: 'Frank Herbert', page: 'frank' });
    expect(work('author == "Frank Herbert" && author == link("Frank Herbert")')).toBe(true);
    expect(work('author.asFile().properties.born')).toBe(1920);
    expect(work('author.asFile().name')).toBe('Frank Herbert.md');
    expect(work('link')).toEqual({ url: 'https://example.com/dune', label: 'https://example.com/dune' });
    expect(work('started')).toEqual({ date: day(2026, 1, 31) });
    expect(work('finished')).toEqual({ date: day(2026, 3, 1, 18, 30) });
    expect(work('pages > 400 && pages < 500')).toBe(true);
  });

  it('of the file tell its name, place, tags and links', () => {
    expect(said('[file.name, file.basename, file.ext, file.folder, file.path, file.size]')).toBe(
      'Dune.md, Dune, md, Reading, Reading/Dune.md, 2048',
    );
    expect(work('file.folder', { on: 'frank' })).toBe('/');
    expect(work('file.hasTag("book") && file.hasTag("x", "#Book/Fiction") && !file.hasTag("fiction")')).toBe(
      true,
    );
    expect(work('file.tags.contains("#book/fiction") && tags.contains("book/fiction")')).toBe(true);
    expect(work('file.inFolder("reading") && file.inFolder("/") && !file.inFolder("Read")')).toBe(true);
    expect(said('file.links')).toBe('Frank Herbert, that one, sand.png');
    expect(said('file.embeds')).toBe('sand.png');
    expect(said('file.backlinks', { on: 'emma' })).toBe('Dune');
    expect(work('file.hasLink("Emma") && file.hasLink(link("Frank Herbert")) && !file.hasLink("Dune")')).toBe(
      true,
    );
    expect(work('file.hasProperty("price") && !file.hasProperty("rating")')).toBe(true);
    expect(work('file.properties.keys().contains("genres")')).toBe(true);
    expect(work('file("Pictures/sand.png").ext')).toBe('png');
  });

  it('of this are those of the page the base is on', () => {
    expect(work('this.rating', { self: 'emma' })).toBe(4);
    expect(work('this.file.name', { self: 'emma' })).toBe('Emma.md');
    expect(work('file.hasLink(this.file) && file.links.contains(this)', { self: 'emma' })).toBe(true);
    expect(work('author == this', { self: 'frank' })).toBe(true);
    expect(work('this.rating')).toBeNull();
  });
});

describe('dates of a base', () => {
  it('move by lengths of time, a month by the calendar', () => {
    expect(work('started + "1M"')).toEqual({ date: day(2026, 2, 28) });
    expect(work('date("2024-12-01") + "1M" + "4h" + "3m"')).toEqual({ date: day(2025, 1, 1, 4, 3) });
    expect(work('today() - "1 week"')).toEqual({ date: day(2026, 11, 3) });
    expect(work('now() + duration("1d") * 2')).toEqual({ date: day(2026, 11, 12, 12, 30) });
    expect(work('file.mtime > now() - "2 days"')).toBe(true);
    expect(work('date("2026-02-31")')).toBeNull();
  });

  it('are a length of time apart', () => {
    expect(work('(finished.date() - started).days')).toBe(29);
    expect(work('(today() - started).years.floor()')).toBe(0);
    expect(said('now() - started')).toBe('9 months 1 week');
    expect(said('duration("90m")')).toBe('1 hour 30 minutes');
    // as it was written when dates were still milliseconds apart
    expect(work('((today() - date("2026-11-01")) / 86400000).round()')).toBe(9);
    expect(work('today() - started > "30d"')).toBe(true);
  });

  it('are written with a pattern, and against today', () => {
    expect(work('finished.format("YYYY-MM-DD HH:mm")')).toBe('2026-03-01 18:30');
    expect(work('started.format("dddd, MMMM Do YYYY [at] h A")')).toBe(
      'Saturday, January 31st 2026 at 12 AM',
    );
    expect(work('started.format("D MMMM")', { locale: 'ru' })).toBe('31 января');
    expect(work('started.format("GGGG-[W]WW")')).toBe('2026-W05');
    expect(work('finished.time()')).toBe('18:30:00');
    expect(work('(now() - "3 days").relative()')).toBe('3 days ago');
    expect(work('(now() + "2M").relative()', { locale: 'es' })).toBe('dentro de 2 meses');
    expect(work('[started.year, started.month, started.day, finished.hour, finished.minute].join("/")')).toBe(
      '2026/1/31/18/30',
    );
  });
});

describe('functions of a base', () => {
  it('change texts', () => {
    expect(work('"hello world".title()')).toBe('Hello World');
    expect(work('"été à paris".title()')).toBe('Été À Paris');
    expect(work('"  Hi ".trim().upper().lower().repeat(2)')).toBe('hihi');
    expect(work('"John Smith".replace(/(\\w+) (\\w+)/, "$2, $1")')).toBe('Smith, John');
    expect(work('"a,b,c,d".split(",", 3).join("|") + "a1b22c".split(/\\d+/).length')).toBe('a|b|c3');
    expect(work('"hello".slice(1, 4) + "olleh".reverse()')).toBe('ellhello');
    expect(work('"Hello".contains("ELL") && "Hello".startsWith("he") && "Hello".endsWith("LO")')).toBe(true);
    expect(work('"abc".containsAny("x", "c") && !"abc".containsAll("a", "x")')).toBe(true);
    expect(work('escapeHTML("<b>&</b>")')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
    expect((work('"x".repeat(1000000)') as string).length).toBeLessThan(20_000);
  });

  it('round numbers and read them out of a text', () => {
    expect(work('[(2.5).round(), (2.3333).round(2), (-5).abs(), (2.1).ceil(), (2.9).floor()]')).toEqual([
      3, 2.33, 5, 3, 2,
    ]);
    expect(work('(3.14159).toFixed(2)')).toBe('3.14');
    expect(work('number("3.4") + number("1M") + number(true)')).toBe(5.4);
    expect(work('max(1, 5, missing) - min([4, 2])')).toBe(3);
    expect(
      work('(1).isTruthy() && "a".isType("string") && !missing.isType("string") && missing.isType("null")'),
    ).toBe(true);
  });

  it('go through lists', () => {
    expect(work('[1, 2, 3, 4].filter(value > 2).map(value * 10 + index)')).toEqual([30, 41]);
    expect(work('[1, 2, 3].reduce(acc + value, 0)')).toBe(6);
    expect(work('[3, 1, 2].reduce(if(acc == null || value > acc, value, acc), null)')).toBe(3);
    expect(work('[10, 9, "a", "B"].sort().reverse().join(" ")')).toBe('B a 10 9');
    expect(work('[1, 2, 2, "x", "x"].unique().length')).toBe(3);
    expect(work('genres.contains("space") && !genres.contains("spa")')).toBe(true);
    expect(work('list(genres).length + list("one").length + list(missing).length')).toBe(3);
    expect(work('[1, 2, 3, 4].slice(1, 3)')).toEqual([2, 3]);
    expect(work('genres.map(value.lower()).join("/")')).toBe('space/politics');
    expect(work('missing.reduce(acc + 1, 0)')).toBe(0);
    expect(work('[2, 4].mean() + [2, 4].sum()')).toBe(9);
  });

  it('make links, pictures and icons', () => {
    expect(work('file.asLink("Read it")')).toEqual({ link: 'Read it', target: 'Reading/Dune', page: 'dune' });
    expect(work('link("Nowhere/Page", "there")')).toEqual({ link: 'there', target: 'Nowhere/Page' });
    expect(work('link("https://example.com", "site")')).toEqual({
      url: 'https://example.com',
      label: 'site',
    });
    expect(work('link("Emma", icon("book"))')).toEqual({
      link: 'Emma',
      target: 'Emma',
      page: 'emma',
      shown: { icon: 'book' },
    });
    expect(work('image("[[sand.png]]")')).toEqual({ image: '[[sand.png]]' });
    expect(work('html("<b>x</b>")')).toEqual({ html: '<b>x</b>' });
  });

  it('give each file a number by chance that stays until the base is opened again', () => {
    const first = work('random()', { seed: 1 }) as number;
    expect(work('random()', { seed: 1 })).toBe(first);
    expect(work('random()', { seed: 2 })).not.toBe(first);
    expect(work('random()', { seed: 1, on: 'emma' })).not.toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(1);
    const [a, b] = work('[random(), random()]', { seed: 1 }) as number[];
    expect(a).not.toBe(b);
  });
});

describe('formulas of a base', () => {
  it('use each other, and say so when they go in a circle', () => {
    expect(
      work('formula.double', { formulas: { double: 'formula.next-price * 2', 'next-price': 'price + 1' } }),
    ).toBe(27);
    expect(work('formula.a', { formulas: { a: 'formula.b', b: 'formula.a' } })).toMatchObject({
      problem: { problem: 'circle' },
    });
    expect(work('formula.gone')).toBeNull();
  });

  it('keep a mistake to themselves', () => {
    const formulas = { wrong: 'price.dance()', typo: 'price *' };
    expect(work('formula.wrong', { formulas })).toMatchObject({ problem: { problem: 'method' } });
    expect(work('formula.typo.round() + 1', { formulas })).toMatchObject({
      problem: { problem: 'endsSoon' },
    });
    expect(work('if(formula.wrong, "yes", "no")', { formulas })).toBe('no');
  });

  it('do the sums of a subscription as obsidian does', () => {
    const formulas = {
      next: 'if(cycle.endsWith("M"), startDate + duration((((today() - startDate).months / number(cycle)).ceil() * number(cycle)) + "M"), startDate)',
      cycleDays: '(date("1970-01-01")-cycle-date("1970-01-01")).days.abs()',
      left: 'number((date(formula["next"])-now()).days.toFixed(0))',
    };
    const state = workspace();
    state.pages.dune!.extra = { cycle: '1M', startDate: '2026-08-15', price: 10 };
    const vault = new Vault(state, { pathOf: (id) => PATHS[id] ?? null });
    const program = new Program(vault, formulas, { now: NOW });
    const value = (source: string) =>
      evaluate(program.expression(source), { program, entry: vault.at({ page: 'dune' }) });
    expect(value('formula.next')).toEqual({ date: day(2026, 11, 15) });
    expect(value('formula.cycleDays')).toBe(31);
    expect(value('formula.left')).toBe(4);
  });
});

describe('rows of a database in a base', () => {
  it('have the values of its columns', () => {
    let state = emptyWorkspace();
    const run = (command: Command) => {
      const result = applyCommand(state, command);
      if (!result.ok) throw new Error(result.error);
      state = result.value.state;
    };
    const option = (id: string, name: string) => ({ id, name, color: 'gray' as const });
    run({
      type: 'page.create',
      id: 'db',
      parentId: null,
      now: 1,
      title: 'Tasks',
      kind: 'database',
      database: {
        properties: [
          { id: 's', name: 'Status', type: 'select', options: [option('o1', 'Doing')] },
          { id: 'd', name: 'Due-date', type: 'date', options: [] },
          { id: 'c', name: 'Done', type: 'checkbox', options: [] },
        ],
        views: [],
      },
    });
    run({ type: 'page.create', id: 'a', parentId: 'db', now: 2, title: 'Paint' });
    run({ type: 'page.setProperties', id: 'a', values: { s: 'o1', d: '2026-05-01' }, now: 3 });
    const vault = new Vault(state, { pathOf: () => 'Tasks/Paint.md' });
    const program = new Program(vault, {});
    const value = (source: string) =>
      evaluate(program.expression(source), { program, entry: vault.entries[0]! });
    expect(vault.entries.map((entry) => entry.name)).toEqual(['Paint']);
    expect(value('status')).toBe('Doing');
    expect(value('due-date + "1d"')).toEqual({ date: day(2026, 5, 2) });
    expect(value('done == false')).toBe(true);
  });
});
