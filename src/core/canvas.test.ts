import { describe, expect, it } from 'vitest';
import { copyCards, inRows, readCanvas, underCards, withoutCards, writeCanvas } from './canvas';
import type { CanvasData } from './canvas';

describe('canvas drawings', () => {
  it('keeps freehand strokes through a save and load', () => {
    const data = readCanvas(
      {
        nodes: [
          {
            id: 'ink1',
            type: 'drawing',
            x: 10,
            y: 20,
            width: 100,
            height: 50,
            strokes: [
              { points: [0, 0, 10, 10, 20, 5], width: 4, color: '4' },
              { points: [5, 5, 40, 40], width: 14, highlighter: true },
            ],
          },
        ],
        edges: [],
      },
      () => null,
    )!;
    expect(data.nodes).toHaveLength(1);
    const again = readCanvas(JSON.parse(writeCanvas(data, () => null)), () => null)!;
    expect(again).toEqual(data);
  });

  it('drops broken strokes and drawings left with none', () => {
    const data = readCanvas(
      {
        nodes: [
          { id: 'a', type: 'drawing', x: 0, y: 0, width: 10, height: 10, strokes: [{ points: [1] }, 'x'] },
          {
            id: 'b',
            type: 'drawing',
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            strokes: [{ points: [1, 2, 3], color: 'red' }],
          },
        ],
        edges: [],
      },
      () => null,
    )!;
    expect(data.nodes.map((node) => node.id)).toEqual(['b']);
    const node = data.nodes[0]!;
    expect(node.type === 'drawing' && node.strokes[0]).toEqual({ points: [1, 2], width: 3 });
  });
});

describe('new cards', () => {
  it('go side by side a few to a row, each row under the tallest card above it', () => {
    const size = (width: number, height: number) => ({ width, height });
    const spots = inRows([size(100, 50), size(100, 80), size(100, 50), size(100, 50), size(60, 60)], {
      x: 10,
      y: 20,
    });
    expect(spots).toEqual([
      { x: 10, y: 20 },
      { x: 134, y: 20 },
      { x: 258, y: 20 },
      { x: 382, y: 20 },
      { x: 10, y: 124 },
    ]);
    // many of them make a square rather than a long strip
    const many = inRows(Array(25).fill(size(100, 100)), { x: 0, y: 0 });
    expect(new Set(many.map((spot) => spot.y)).size).toBe(5);
    expect(inRows([], { x: 0, y: 0 })).toEqual([]);
  });

  it('put on a canvas from elsewhere go under everything that is on it', () => {
    const card = (id: string, x: number, y: number) =>
      ({ id, type: 'text', text: '', x, y, width: 100, height: 40 }) as const;
    expect(underCards([])).toEqual({ x: 0, y: 0 });
    expect(underCards([card('a', 30, 0), card('b', -200, 300), card('c', 0, 500)])).toEqual({
      x: -200,
      y: 588,
    });
    const data: CanvasData = {
      nodes: [card('a', 0, 0), card('b', 0, 100), card('c', 0, 200)],
      edges: [
        { id: 'e', fromNode: 'a', toNode: 'b' },
        { id: 'f', fromNode: 'b', toNode: 'c' },
      ],
      mode: 'handwriting',
    };
    const left = withoutCards(data, new Set(['c']));
    expect(left).toEqual({ ...data, nodes: data.nodes.slice(0, 2), edges: data.edges.slice(0, 1) });
  });
});

describe('copying cards', () => {
  const card = (id: string, x: number) => ({
    id,
    type: 'text' as const,
    text: id,
    x,
    y: 0,
    width: 100,
    height: 60,
  });
  const data: CanvasData = {
    nodes: [card('a', 0), card('b', 200), card('c', 400)],
    edges: [
      { id: 'ab', fromNode: 'a', toNode: 'b', label: 'next' },
      { id: 'bc', fromNode: 'b', toNode: 'c' },
    ],
  };

  it('copies the cards picked and the lines between them, and picks the copies', () => {
    let made = 0;
    const { data: next, copied } = copyCards(data, new Set(['a', 'b']), () => `new${++made}`);
    expect(next.nodes).toHaveLength(5);
    expect(next.nodes.slice(0, 3)).toEqual(data.nodes);
    expect([...copied]).toEqual(['new1', 'new2']);
    expect(next.nodes[3]).toEqual({ ...card('new1', 32), text: 'a', y: 32 });
    // the line to a card that was not copied stays with the card it was on
    expect(next.edges).toEqual([
      ...data.edges,
      { id: 'new3', fromNode: 'new1', toNode: 'new2', label: 'next' },
    ]);
  });
});
