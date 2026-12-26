import { describe, expect, it } from 'vitest';
import { copyCards, readCanvas, writeCanvas } from './canvas';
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
