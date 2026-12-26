// the forces that lay out the graph, apart from the view so a test can see it come to rest
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import type { Simulation, SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';

export interface GraphForces {
  center: number;
  repel: number;
  linkStrength: number;
  linkDistance: number;
}

// the middle of a slider is as it was designed, its ends a quarter and four times that
export const around = (value: number, middle: number) => middle * 4 ** (value * 2 - 1);

export interface GraphLayout<N extends SimulationNodeDatum, L extends SimulationLinkDatum<N>> {
  simulation: Simulation<N, L>;
  // takes the forces again, after a slider moved
  shape: () => void;
  // lays out these instead, leaving the ones that stay where they are
  show: (nodes: N[], links: L[]) => void;
  // takes the first steps, the wildest ones, before anything is drawn and for no longer than this
  begin: (ms: number) => void;
}

export function layOutGraph<N extends SimulationNodeDatum & { id: string }, L extends SimulationLinkDatum<N>>(
  nodes: N[],
  links: L[],
  radius: (node: N) => number,
  forces: () => GraphForces,
): GraphLayout<N, L> {
  const link = forceLink<N, L>(links).id((node) => node.id);
  // d3's own strength, which shares a page's pull between all of its links. with the same strength for each,
  // a page with fifty of them was thrown past where it belongs and back again on every step, and a large
  // vault never stopped shaking
  const shared = link.strength();
  const charge = forceManyBody<N>().theta(1.2);
  const pull = [forceX<N>(0), forceY<N>(0)] as const;
  // bumps are not cooled down with the rest, so they push only half as far at a time
  const collide = forceCollide<N>().strength(0.5);
  const shape = () => {
    const look = forces();
    const strength = Math.min(1, look.linkStrength * 1.6);
    link
      .distance(around(look.linkDistance, 50))
      .strength((item, index, all) => strength * shared(item, index, all));
    charge.strength(-around(look.repel, 90)).distanceMax(around(look.repel, 400));
    for (const force of pull) force.strength(around(look.center, 0.04));
    collide.radius((node) => radius(node) + 4);
  };
  shape();
  const simulation: Simulation<N, L> = forceSimulation<N, L>(nodes)
    .velocityDecay(0.5)
    .alphaDecay(0.045)
    .force('link', link)
    .force('charge', charge)
    .force('x', pull[0])
    .force('y', pull[1])
    .force('collide', collide);
  return {
    simulation,
    shape,
    show: (next, nextLinks) => {
      simulation.nodes(next);
      link.links(nextLinks);
    },
    begin: (ms) => {
      const until = performance.now() + ms;
      while (simulation.alpha() > 0.05 && performance.now() < until) simulation.tick();
    },
  };
}
