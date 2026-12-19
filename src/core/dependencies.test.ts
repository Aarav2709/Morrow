import { describe, expect, it } from 'vitest';
import { dependencyEdges, dependencyShifts, inConflict } from './dependencies';
import { normalizeDatabase } from './migrations';
import { newPageMeta } from './model';
import type { DatabaseDef, DateShift, PageMeta, PropDef } from './model';
import { rowSpan, shiftSpan } from './timeline';
import { managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

const relation = (id: string, backProp: string): PropDef => ({
  id,
  name: id,
  type: 'relation',
  options: [],
  relation: 'db',
  backProp,
});
const date = (id: string): PropDef => ({ id, name: id, type: 'date', options: [] });
const databaseWith = (shift?: DateShift): DatabaseDef => ({
  properties: [date('s'), date('e'), relation('after', 'before'), relation('before', 'after')],
  views: [],
  dependencies: { blockedBy: 'after', blocking: 'before', ...(shift ? { shift } : {}) },
});
const row = (id: string, start: string, end: string, after: string[] = []) =>
  newPageMeta({ id, parentId: 'db', title: id.toUpperCase(), properties: { s: start, e: end, after } });
const moveBy = (rows: PageMeta[], database: DatabaseDef, id: string, days: number) => {
  const span = rowSpan(
    rows.find((item) => item.id === id)!,
    's',
    'e',
  )!;
  return dependencyShifts(rows, database, 's', 'e', id, shiftSpan(span, 'move', days));
};

describe('dependencies', () => {
  // a is done before b, b before c, and d waits for both a and c
  const rows = [
    row('a', '2026-03-02', '2026-03-04'),
    row('b', '2026-03-05', '2026-03-06', ['A']),
    row('c', '2026-03-10', '2026-03-12', ['b']),
    row('d', '2026-03-20', '2026-03-20', ['A', 'C']),
  ];

  it('are read from either side of the pair', () => {
    const linked = [
      newPageMeta({ id: 'x', parentId: 'db', title: 'X', properties: { before: ['Y'] } }),
      newPageMeta({ id: 'y', parentId: 'db', title: 'Y', properties: { after: ['X'] } }),
      newPageMeta({ id: 'z', parentId: 'db', title: 'Z', properties: { after: ['Z', 'Nowhere'] } }),
    ];
    expect(dependencyEdges(linked, databaseWith())).toEqual([{ from: 'x', to: 'y' }]);
    expect(dependencyEdges(linked, { ...databaseWith(), dependencies: undefined })).toEqual([]);
  });

  it('push the rows waiting on a row past its new end, only as far as they have to, down the chain', () => {
    // a ends on the 6th now, so b moves to start on the 7th and c, which had room, stays
    expect(moveBy(rows, databaseWith(), 'a', 2)).toEqual([
      { id: 'b', values: { s: '2026-03-07', e: '2026-03-08' } },
    ]);
    // a ends on the 11th, b goes to the 12th and 13th, c to the 14th and d stays past them all
    expect(moveBy(rows, databaseWith(), 'a', 7)).toEqual([
      { id: 'b', values: { s: '2026-03-12', e: '2026-03-13' } },
      { id: 'c', values: { s: '2026-03-14', e: '2026-03-16' } },
    ]);
    // a row moved earlier leaves the rows waiting for it where they are
    expect(moveBy(rows, databaseWith(), 'c', -3)).toEqual([]);
  });

  it('wait for the latest of the rows a row waits for', () => {
    // c now ends on the 22nd, so d goes to the 23rd even though a has long ended
    expect(moveBy(rows, databaseWith(), 'c', 10)).toEqual([
      { id: 'd', values: { s: '2026-03-23', e: '2026-03-23' } },
    ]);
  });

  it('keep the gaps by moving every row down the chain as far, earlier too', () => {
    const keep = databaseWith('keep');
    expect(moveBy(rows, keep, 'b', -1)).toEqual([
      { id: 'c', values: { s: '2026-03-09', e: '2026-03-11' } },
      { id: 'd', values: { s: '2026-03-19', e: '2026-03-19' } },
    ]);
    // a row stretched at its start ends where it did, so nothing after it moves
    const span = rowSpan(rows[1]!, 's', 'e')!;
    expect(dependencyShifts(rows, keep, 's', 'e', 'b', shiftSpan(span, 'start', -2))).toEqual([]);
  });

  it('move nothing when the database says not to', () => {
    expect(moveBy(rows, databaseWith('none'), 'a', 7)).toEqual([]);
  });

  it('follow a loop of rows waiting on each other once round without moving the row moved', () => {
    const loop = [row('a', '2026-03-02', '2026-03-03', ['B']), row('b', '2026-03-04', '2026-03-05', ['A'])];
    expect(moveBy(loop, databaseWith(), 'a', 3)).toEqual([
      { id: 'b', values: { s: '2026-03-07', e: '2026-03-08' } },
    ]);
    expect(moveBy(loop, databaseWith('keep'), 'a', 3)).toEqual([
      { id: 'b', values: { s: '2026-03-07', e: '2026-03-08' } },
    ]);
  });

  it('write only a start for rows one day long', () => {
    const single = [row('a', '2026-03-02', ''), row('b', '2026-03-03', '', ['A'])];
    const span = rowSpan(single[0]!, 's', null)!;
    expect(dependencyShifts(single, databaseWith(), 's', null, 'a', shiftSpan(span, 'move', 1))).toEqual([
      { id: 'b', values: { s: '2026-03-04' } },
    ]);
  });

  it('tell when a row starts before one it waits for ends', () => {
    const blocker = { start: new Date(2026, 2, 2), end: new Date(2026, 2, 4) };
    expect(inConflict(blocker, { start: new Date(2026, 2, 4), end: new Date(2026, 2, 6) })).toBe(true);
    expect(inConflict(blocker, { start: new Date(2026, 2, 5), end: new Date(2026, 2, 6) })).toBe(false);
  });

  it('are kept in the database file, the way dates shift only when it is not the default', () => {
    for (const shift of [undefined, 'keep', 'none'] as const) {
      const database = databaseWith(shift);
      const page = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
      const frontmatter = Object.fromEntries(managedFrontmatter(page, 'Tasks', null));
      expect((frontmatter.database as Record<string, unknown>).dependencies).toEqual({
        blockedBy: 'after',
        blocking: 'before',
        ...(shift ? { shift } : {}),
      });
      expect(readPageText(renderPageText(frontmatter, null, '')).database).toEqual(database);
    }
    const overlap = normalizeDatabase({
      ...databaseWith(),
      dependencies: { ...databaseWith().dependencies, shift: 'overlap' },
    });
    expect(overlap?.dependencies).toEqual({ blockedBy: 'after', blocking: 'before' });
    expect(
      normalizeDatabase({ ...databaseWith(), dependencies: { blockedBy: 'after' } })?.dependencies,
    ).toBeUndefined();
  });
});
