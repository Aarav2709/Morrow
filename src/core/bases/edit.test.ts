import { describe, expect, it } from 'vitest';
import { readDefinition } from './definition';
import { editBase } from './edit';

const BOOKS = `# what I read
filters:
  and:
    - file.hasTag("book") # only these
formulas:
  short: pages < 300
properties:
  note.author:
    displayName: Writer
myPlugin: { a: 1 }
views:
  - type: table
    name: All
    order:
      - file.name
      - note.author # who
      - pages
    sort:
      - property: pages
        direction: DESC
    columnSize:
      note.author: 200

  # the shelf
  - type: cards
    name: Shelf
    cardSize: 180
`;

// the lines that are not in the other text
const changed = (before: string, after: string) => {
  const [old, now] = [before.split('\n'), after.split('\n')];
  return { gone: old.filter((line) => !now.includes(line)), new: now.filter((line) => !old.includes(line)) };
};

describe('changing a base', () => {
  it('leaves all other lines as they are', () => {
    expect(editBase(BOOKS, () => {})).toBe(BOOKS);
    const limited = editBase(BOOKS, (base) => base.view(0).set('limit', 10));
    expect(changed(BOOKS, limited)).toEqual({ gone: [], new: ['    limit: 10'] });
    expect(editBase(limited, (base) => base.view(0).set('limit', undefined))).toBe(BOOKS);
    const wider = editBase(BOOKS, (base) => base.view(1).set('cardSize', 240));
    expect(changed(BOOKS, wider)).toEqual({ gone: ['    cardSize: 180'], new: ['    cardSize: 240'] });
  });

  it('moves, adds and takes away columns without writing the others anew', () => {
    const next = editBase(BOOKS, (base) =>
      base.view(0).setOrder(['note.pages', 'note.author', 'formula.short', 'note.file.x']),
    );
    expect(next).toContain(
      '    order:\n      - pages\n      - note.author # who\n      - formula.short\n      - note.file.x\n    sort:',
    );
    expect(readDefinition(next).views[0]!.order).toEqual([
      'note.pages',
      'note.author',
      'formula.short',
      'note.file.x',
    ]);
    // a view with no columns at all says so
    const none = editBase(BOOKS, (base) => base.view(0).setOrder([]));
    expect(readDefinition(none).views[0]!.order).toEqual([]);
  });

  it('sets sorts, groups, widths and totals', () => {
    const next = editBase(BOOKS, (base) =>
      base
        .view(0)
        .setSort([
          { property: 'note.author', direction: 'ASC' },
          { property: 'note.pages', direction: 'ASC' },
        ])
        .setGroup({ property: 'formula.short', direction: 'DESC' })
        .setFor('columnSize', 'note.author', 260)
        .setFor('columnSize', 'note.pages', 90)
        .setFor('summaries', 'note.pages', 'Sum'),
    );
    const [view] = readDefinition(next).views;
    expect(view!.sort).toEqual([
      { property: 'note.author', direction: 'ASC' },
      { property: 'note.pages', direction: 'ASC' },
    ]);
    expect(view!.groupBy).toEqual({ property: 'formula.short', direction: 'DESC' });
    expect(view!.widths).toEqual({ 'note.author': 260, 'note.pages': 90 });
    expect(view!.summaries).toEqual({ 'note.pages': 'Sum' });
    expect(next).toContain('      note.author: 260\n      note.pages: 90\n');
    expect(next).toContain('    summaries:\n      pages: Sum\n');
    // all of it taken away again leaves no empty keys behind
    const back = editBase(next, (base) =>
      base
        .view(0)
        .setSort([])
        .setGroup(null)
        .setFor('columnSize', 'note.author', undefined)
        .setFor('columnSize', 'note.pages', undefined)
        .setFor('summaries', 'note.pages', undefined),
    );
    expect(back).not.toMatch(/sort:|groupBy:|columnSize:|summaries:/);
  });

  it('forgets the order of the groups when it is grouped by something else', () => {
    const grouped =
      'views:\n  - type: kanban\n    groupBy:\n      property: status\n      direction: ASC\n    groupOrder: [ todo, done ]\n';
    const other = editBase(grouped, (base) =>
      base.view(0).setGroup({ property: 'note.status', direction: 'DESC' }),
    );
    expect(readDefinition(other).views[0]!.groupOrder).toEqual(['todo', 'done']);
    const moved = editBase(grouped, (base) =>
      base.view(0).setGroup({ property: 'note.author', direction: 'ASC' }),
    );
    expect(readDefinition(moved).views[0]!.groupOrder).toBe(null);
  });

  it('adds, copies, moves and removes views', () => {
    const names = (source: string) => readDefinition(source).views.map((view) => view.name);
    const more = editBase(BOOKS, (base) => base.addView({ type: 'list', name: 'Plain' }));
    expect(names(more)).toEqual(['All', 'Shelf', 'Plain']);
    expect(changed(BOOKS, more).gone).toEqual([]);
    expect(names(editBase(more, (base) => base.moveView(2, 0)))).toEqual(['Plain', 'All', 'Shelf']);
    const copied = editBase(BOOKS, (base) => base.copyView(0, 'Again'));
    expect(names(copied)).toEqual(['All', 'Again', 'Shelf']);
    expect(readDefinition(copied).views[1]!.widths).toEqual({ 'note.author': 200 });
    expect(names(editBase(BOOKS, (base) => base.removeView(0)))).toEqual(['Shelf']);
  });

  it('names properties, and adds formulas and filters', () => {
    const next = editBase(BOOKS, (base) => {
      base.setLabel('note.author', 'By').setLabel('formula.short', 'Short?');
      base.setFormula('long', 'pages > 800').setFormula('short', 'pages < 200');
      base.setFilters({ or: ['file.hasTag("book")', 'pages > 0'] });
    });
    const { names, formulas, filters } = readDefinition(next);
    expect(names).toEqual({ 'note.author': 'By', 'formula.short': 'Short?' });
    expect(formulas).toEqual({ short: 'pages < 200', long: 'pages > 800' });
    expect(filters).toEqual({ or: ['file.hasTag("book")', 'pages > 0'] });
    const bare = editBase(BOOKS, (base) =>
      base.setLabel('note.author', '').setFormula('short', undefined).setFilters(undefined),
    );
    expect(bare).not.toMatch(/properties:|formulas:|filters:/);
    expect(bare).toContain('myPlugin: { a: 1 }');
  });

  it('writes what was left out of an empty base, in the order obsidian does', () => {
    expect(editBase('', () => {})).toBe('');
    const made = editBase('', (base) => {
      base.view(0).set('rowHeight', 'tall');
      base.setLabel('note.author', 'By');
      base.setFormula('one', '1 + 1');
      base.setFilters('file.ext == "md"');
    });
    expect(made).toBe(
      'filters: file.ext == "md"\nformulas:\n  one: 1 + 1\nproperties:\n  note.author:\n    displayName: By\n' +
        'views:\n  - type: table\n    name: Table\n    rowHeight: tall\n',
    );
    // a base that only has a comment keeps it
    expect(editBase('# mine\n', (base) => base.view(0).set('limit', 5))).toContain('# mine\n');
  });

  it('keeps how the text is laid out', () => {
    const flat = 'views:\n- type: table\n  name: A\n  order: [file.name, x]';
    const next = editBase(flat, (base) => base.view(0).set('limit', 3));
    expect(next).toBe('views:\n- type: table\n  name: A\n  order: [file.name, x]\n  limit: 3');
    const deep = 'views:\n    - type: table\n      name: A\n';
    expect(editBase(deep, (base) => base.view(0).set('limit', 3))).toBe(`${deep}      limit: 3\n`);
  });

  it('does not touch yaml it can not read', () => {
    expect(() => editBase('views: [', (base) => base.view(0))).toThrow();
  });

  it('takes a formula away with what the views have about it', () => {
    const before = BOOKS.replace('      - pages\n', '      - formula.short\n      - pages\n')
      .replace(
        '      - property: pages\n',
        '      - property: formula.short\n        direction: ASC\n      - property: pages\n',
      )
      .replace('      note.author: 200\n', '      note.author: 200\n      formula.short: 90\n')
      .replace(
        '    cardSize: 180\n',
        '    cardSize: 180\n    image: formula.short\n    groupBy: formula.short\n',
      );
    const after = editBase(before, (base) => base.removeFormula('short'));
    expect(after).toBe(BOOKS.replace('formulas:\n  short: pages < 300\n', ''));
    expect(readDefinition(after).views.map((view) => view.groupBy)).toEqual([null, null]);
  });
});
