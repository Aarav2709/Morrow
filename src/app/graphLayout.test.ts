import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';
import { describe, expect, it } from 'vitest';
import { layOutGraph } from './graphLayout';

interface Dot extends SimulationNodeDatum {
  id: string;
}

// folders of pages, with links that favour the pages already linked to, the way index notes are
function vault(count: number): { nodes: Dot[]; links: Array<SimulationLinkDatum<Dot>> } {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nodes = Array.from({ length: count }, (_, index) => ({ id: String(index) }));
  const links: Array<SimulationLinkDatum<Dot>> = [];
  const add = (from: number, to: number) =>
    from !== to && links.push({ source: String(from), target: String(to) });
  const folders = Math.round(count / 45);
  for (let page = folders; page < count; page++) add(Math.floor(random() * folders), page);
  const often = nodes.map((_, index) => index);
  for (let made = 0; made < count * 2; made++) {
    const to = often[Math.floor(random() * often.length)]!;
    add(Math.floor(random() * count), to);
    often.push(to);
  }
  return { nodes, links };
}

const forces = { center: 0.5, repel: 0.5, linkStrength: 0.6, linkDistance: 0.5 };

describe('the layout of the graph', () => {
  it('comes to rest in a large vault rather than shaking', () => {
    const { nodes, links } = vault(800);
    const { simulation } = layOutGraph(
      nodes,
      links,
      () => 6,
      () => forces,
    );
    simulation.stop();
    const last = nodes.map(() => ({ x: 0, y: 0, dx: 0, dy: 0 }));
    let turned = 0;
    let steps = 0;
    let moved = 0;
    for (let tick = 0; tick < 160; tick++) {
      simulation.tick();
      moved = 0;
      nodes.forEach((node, index) => {
        const was = last[index]!;
        const [dx, dy] = [node.x! - was.x, node.y! - was.y];
        const far = Math.hypot(dx, dy);
        moved += far;
        // a page that goes back the way it came is one that shakes
        if (tick > 60 && far > 0.5 && dx * was.dx + dy * was.dy < 0) turned++;
        last[index] = { x: node.x!, y: node.y!, dx, dy };
      });
      if (tick > 60) steps += nodes.length;
    }
    expect(turned / steps).toBeLessThan(0.02);
    expect(moved / nodes.length).toBeLessThan(0.3);
  });

  it('takes its first steps before it is drawn, and no longer than it may', () => {
    const { nodes, links } = vault(120);
    const { simulation, begin } = layOutGraph(
      nodes,
      links,
      () => 6,
      () => forces,
    );
    simulation.stop();
    begin(0);
    expect(simulation.alpha()).toBe(1);
    begin(5000);
    expect(simulation.alpha()).toBeLessThan(0.06);
  });

  it('takes other pages without letting go of where the others are', () => {
    const { nodes, links } = vault(90);
    const { simulation, show } = layOutGraph(
      nodes,
      links,
      () => 6,
      () => forces,
    );
    simulation.stop().tick(50);
    const { x, y } = nodes[3]!;
    show(nodes.slice(0, 10), []);
    expect(simulation.nodes()).toHaveLength(10);
    expect([nodes[3]!.x, nodes[3]!.y]).toEqual([x, y]);
  });
});
