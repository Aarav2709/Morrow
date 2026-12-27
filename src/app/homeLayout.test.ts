import { describe, expect, it } from 'vitest';
import {
  addHomeBlock,
  blocksFillingIn,
  HOME_START,
  homeWithoutPages,
  moveHomeBlock,
  pageBlockId,
  pageOfBlock,
  readHome,
  removeHomeBlock,
  resizeHomeBlock,
} from './homeLayout';

const ids = (blocks: Array<{ id: string }>) => blocks.map((block) => block.id);

describe('the layout of home', () => {
  it('starts out as home always looked, and can be left with nothing on it', () => {
    expect(readHome(undefined)).toEqual(HOME_START);
    expect(readHome([])).toEqual([]);
  });

  it('keeps what it knows from a saved layout, each block once', () => {
    expect(
      readHome([
        { id: 'tasks', width: 'half' },
        { id: 'weather', width: 'full' },
        { id: 'page:plans', width: 'huge' },
        { id: 'tasks', width: 'full' },
        null,
        'stats',
        { id: 'page:' },
      ]),
    ).toEqual([
      { id: 'tasks', width: 'half' },
      { id: 'page:plans', width: 'full' },
    ]);
  });

  it('adds a block at the end and the greeting at the top, once', () => {
    const blocks = readHome([{ id: 'stats', width: 'full' }]);
    const more = addHomeBlock(addHomeBlock(blocks, pageBlockId('plans')), 'greeting');
    expect(ids(more)).toEqual(['greeting', 'stats', 'page:plans']);
    expect(ids(addHomeBlock(more, 'stats'))).toEqual(ids(more));
    expect(pageOfBlock(more[2]!.id)).toBe('plans');
    expect(pageOfBlock('stats')).toBeNull();
  });

  it('moves a block a step or beside another, and never off either end', () => {
    const blocks = readHome(['stats', 'recent', 'tasks'].map((id) => ({ id, width: 'full' })));
    expect(ids(moveHomeBlock(blocks, 'recent', 1))).toEqual(['stats', 'tasks', 'recent']);
    expect(ids(moveHomeBlock(blocks, 'recent', -1))).toEqual(['recent', 'stats', 'tasks']);
    expect(ids(moveHomeBlock(blocks, 'stats', -1))).toEqual(['stats', 'recent', 'tasks']);
    expect(ids(moveHomeBlock(blocks, 'tasks', 1))).toEqual(['stats', 'recent', 'tasks']);
    expect(ids(moveHomeBlock(blocks, 'stats', { id: 'tasks', zone: 'after' }))).toEqual([
      'recent',
      'tasks',
      'stats',
    ]);
    expect(ids(moveHomeBlock(blocks, 'tasks', { id: 'stats', zone: 'before' }))).toEqual([
      'tasks',
      'stats',
      'recent',
    ]);
    // dropped on itself or on something gone it stays where it is
    expect(ids(moveHomeBlock(blocks, 'tasks', { id: 'tasks', zone: 'before' }))).toEqual(ids(blocks));
  });

  it('fills the room of a block with nothing to show, and only that', () => {
    const all = () => true;
    expect([...blocksFillingIn(HOME_START, all)]).toEqual([]);
    const done = blocksFillingIn(HOME_START, (id) => id !== 'tasks' && id !== 'memories');
    expect(done.has('recent')).toBe(true);
    expect(done.has('rediscover')).toBe(true);
    expect(done.has('stats')).toBe(false);
    // two thirds with nothing beside it was set up that way
    expect([...blocksFillingIn([{ id: 'recent', width: 'wide' }], all)]).toEqual([]);
  });

  it('changes one width, takes one block away, and leaves pages out for another vault', () => {
    const blocks = readHome([
      { id: 'stats', width: 'full' },
      { id: 'page:plans', width: 'half' },
    ]);
    expect(resizeHomeBlock(blocks, 'stats', 'narrow')[0]).toEqual({ id: 'stats', width: 'narrow' });
    expect(ids(removeHomeBlock(blocks, 'stats'))).toEqual(['page:plans']);
    expect(ids(homeWithoutPages(blocks))).toEqual(['stats']);
  });
});
