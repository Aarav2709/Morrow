import { describe, expect, it } from 'vitest';
import { canvasDoc, canvasFromDoc, canvasMode, readCanvas, strokeShape, writeCanvas } from './canvas';
import {
  addTopic,
  childrenIn,
  colorBranch,
  hiddenTopics,
  layoutMindMap,
  mindMap,
  mindOutline,
  mindTree,
  moveBranch,
  nudgeTopic,
  removeBranch,
  toggleBranch,
  topicTowards,
} from './mindmap';
import type { CanvasData } from './canvas';

const text = (value: string) => ({ content: { text: value } });

// root with a and b on the right, c on the left, a1 and a2 under a
function sample(): CanvasData {
  let data = mindMap(() => 'root');
  data = addTopic(data, 'root', 'a', text('A'));
  data = addTopic(data, 'root', 'c', text('C'));
  data = addTopic(data, 'root', 'b', text('B'));
  data = addTopic(data, 'a', 'a1', text('A1'));
  return addTopic(data, 'a', 'a2', text('A2'));
}

describe('a mind map', () => {
  it('spreads its branches over both sides, those under a branch stay on its side', () => {
    const tree = mindTree(sample());
    expect(tree.roots).toEqual(['root']);
    expect(['a', 'b', 'c', 'a1'].map((id) => tree.side.get(id))).toEqual(['right', 'right', 'left', 'right']);
  });

  it('is set out without topics on top of each other, around the middle one', () => {
    const data = layoutMindMap(sample());
    const at = (id: string) => data.nodes.find((node) => node.id === id)!;
    expect(at('root')).toMatchObject({ x: 0, y: 0 });
    expect(at('a').x).toBeGreaterThan(at('root').x + at('root').width);
    expect(at('c').x + at('c').width).toBeLessThan(at('root').x);
    expect(at('a1').y + at('a1').height).toBeLessThan(at('a2').y);
    expect(at('a2').y + at('a2').height).toBeLessThan(at('b').y);
    expect(at('a').y).toBe((at('a1').y + at('a2').y) / 2);
    // setting it out again moves nothing
    expect(layoutMindMap(data)).toEqual(data);
  });

  it('folds a branch away and opens it again', () => {
    const folded = toggleBranch(sample(), 'a');
    expect([...hiddenTopics(folded)]).toEqual(['a1', 'a2']);
    expect(toggleBranch(folded, 'a')).toEqual(sample());
    // a topic added to a folded branch opens it
    expect(hiddenTopics(addTopic(folded, 'a', 'a3')).size).toBe(0);
  });

  it('moves a branch under, before and after another topic, never inside itself', () => {
    const data = sample();
    expect(childrenIn(mindTree(moveBranch(data, 'b', { kind: 'before', target: 'a2' })), 'a')).toEqual([
      'a1',
      'b',
      'a2',
    ]);
    const under = moveBranch(data, 'a', { kind: 'under', target: 'c' });
    expect(mindTree(under).side.get('a1')).toBe('left');
    expect(under.nodes.find((node) => node.id === 'a1')!.color).toBe(
      data.nodes.find((node) => node.id === 'c')!.color,
    );
    expect(moveBranch(data, 'a', { kind: 'under', target: 'a1' })).toBe(data);
    expect(
      mindTree(moveBranch(data, 'a', { kind: 'under', target: 'root', side: 'left' })).side.get('a'),
    ).toBe('left');
    expect(childrenIn(mindTree(nudgeTopic(data, 'a2', -1)), 'a')).toEqual(['a2', 'a1']);
    expect(nudgeTopic(data, 'a1', -1)).toBe(data);
  });

  it('removes and colours a topic with everything under it', () => {
    expect(removeBranch(sample(), 'a').nodes.map((node) => node.id)).toEqual(['root', 'c', 'b']);
    const painted = colorBranch(sample(), 'a', '1');
    expect(painted.nodes.filter((node) => node.color === '1').map((node) => node.id)).toEqual([
      'a',
      'a1',
      'a2',
    ]);
  });

  it('goes from topic to topic with the arrow keys', () => {
    const data = layoutMindMap(sample());
    expect(topicTowards(data, 'root', 'ArrowLeft')).toBe('c');
    expect(topicTowards(data, 'c', 'ArrowRight')).toBe('root');
    expect(topicTowards(data, 'a', 'ArrowDown')).toBe('b');
    expect(topicTowards(data, 'a1', 'ArrowUp')).toBe(null);
  });

  it('shows cards joined in a circle, or not joined at all', () => {
    const card = (id: string) => ({ id, type: 'text' as const, text: id, x: 0, y: 0, width: 60, height: 30 });
    const data = layoutMindMap({
      nodes: [card('a'), card('b'), card('c')],
      edges: [
        { id: '1', fromNode: 'a', toNode: 'b' },
        { id: '2', fromNode: 'b', toNode: 'a' },
      ],
    });
    expect(mindTree(data).roots).toEqual(['c', 'a']);
  });

  it('reads as a list, the middle topic left out when it is named after the page', () => {
    expect(mindOutline(sample(), () => null)).toBe('- A\n  - A1\n  - A2\n- C\n- B');
  });

  it('keeps what it is in its file', () => {
    const data = toggleBranch(sample(), 'a');
    const read = readCanvas(JSON.parse(writeCanvas(data, () => null)), () => null)!;
    expect(read).toEqual(data);
    expect(canvasMode(canvasDoc(read))).toBe('mindmap');
    expect(canvasFromDoc(canvasDoc(read))).toEqual(data);
  });
});

describe('handwriting', () => {
  const stroke = { points: [0, 0, 10, 0, 20, 5, 30, 5], width: 4, pressure: [0.2, 0.5, 0.9, 0.4] };

  it('keeps its paper and how hard the pen pressed, its points on one line of the file', () => {
    const data: CanvasData = {
      mode: 'handwriting',
      paper: 'grid',
      nodes: [
        { id: 'ink', type: 'drawing', x: 0, y: 0, width: 40, height: 20, strokes: [stroke] },
        { id: 'card', type: 'text', text: '{"points": [ 1, 2 ]}', x: 0, y: 0, width: 40, height: 20 },
      ],
      edges: [],
    };
    const file = writeCanvas(data, () => null);
    expect(file).toContain('"points":[0,0,10,0,20,5,30,5]');
    expect(readCanvas(JSON.parse(file), () => null)).toEqual(data);
  });

  it('is thicker where the pen pressed, a line without that is a plain one', () => {
    expect(strokeShape(stroke)).toMatchObject({ filled: true });
    expect(strokeShape(stroke).path).not.toContain('NaN');
    expect(strokeShape({ points: stroke.points, width: 4 })).toMatchObject({ filled: false, width: 4 });
  });
});
