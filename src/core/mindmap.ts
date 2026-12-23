// a mind map is a canvas whose cards form trees: an arrow goes from each topic to the topics under it. this
// reads the trees, sets them out and changes them, the picture on screen is made elsewhere
import type { CanvasData, CanvasEdge, CanvasNode } from './canvas';

export type MindSide = 'left' | 'right';

export interface MindTree {
  // the topics in the middle of a map of their own, almost always one
  roots: string[];
  children: Map<string, string[]>;
  parent: Map<string, string>;
  side: Map<string, MindSide>;
  // the arrow that puts a topic under another, by the topic
  edge: Map<string, CanvasEdge>;
}

const NONE: string[] = [];
const GAP_X = 56;
const GAP_Y = 14;
const ROOT_GAP = 80;
export const TOPIC_WIDTH = 60;
export const TOPIC_HEIGHT = 36;

export function mindMap(newId: () => string): CanvasData {
  return {
    mode: 'mindmap',
    nodes: [{ id: newId(), type: 'text', text: '', x: 0, y: 0, width: 160, height: 48 }],
    edges: [],
  };
}

export function mindTree(data: CanvasData): MindTree {
  const incoming = new Map<string, CanvasEdge[]>();
  const outgoing = new Map<string, CanvasEdge[]>();
  for (const edge of data.edges) {
    if (edge.fromNode === edge.toNode) continue;
    incoming.set(edge.toNode, [...(incoming.get(edge.toNode) ?? []), edge]);
    const from = outgoing.get(edge.fromNode);
    if (from) from.push(edge);
    else outgoing.set(edge.fromNode, [edge]);
  }
  const tree: MindTree = {
    roots: [],
    children: new Map(),
    parent: new Map(),
    side: new Map(),
    edge: new Map(),
  };
  const seen = new Set<string>();
  const grow = (root: string) => {
    tree.roots.push(root);
    seen.add(root);
    const queue = [root];
    for (let at = 0; at < queue.length; at++) {
      const id = queue[at]!;
      for (const edge of outgoing.get(id) ?? []) {
        const child = edge.toNode;
        if (seen.has(child)) continue;
        seen.add(child);
        queue.push(child);
        tree.children.set(id, [...(tree.children.get(id) ?? []), child]);
        tree.parent.set(child, id);
        tree.edge.set(child, edge);
        tree.side.set(
          child,
          id === root ? (edge.fromSide === 'left' ? 'left' : 'right') : tree.side.get(id)!,
        );
      }
    }
  };
  const topics = data.nodes.filter((node) => node.type !== 'group' && node.type !== 'drawing');
  for (const node of topics) if (!incoming.has(node.id)) grow(node.id);
  // cards whose arrows only go round in a circle still show, starting from the first of them
  for (const node of topics) if (!seen.has(node.id)) grow(node.id);
  return tree;
}

export const childrenIn = (tree: MindTree, id: string) => tree.children.get(id) ?? NONE;

// a topic and everything under it
export function branchOf(tree: MindTree, id: string): string[] {
  const all = [id];
  for (let at = 0; at < all.length; at++) all.push(...childrenIn(tree, all[at]!));
  return all;
}

export const isCollapsed = (node: CanvasNode | undefined) => node?.type === 'text' && node.collapsed === true;

// the topics folded away under a collapsed one
export function hiddenTopics(data: CanvasData, tree = mindTree(data)): Set<string> {
  const hidden = new Set<string>();
  for (const node of data.nodes)
    if (isCollapsed(node)) for (const id of branchOf(tree, node.id).slice(1)) hidden.add(id);
  return hidden;
}

// every topic given its place: the middle one stays where it is and its branches spread to both sides, each
// centred on the topics under it. topics in `hidden` keep no room
export function layoutMindMap(
  data: CanvasData,
  sizes: ReadonlyMap<string, { width: number; height: number }> = new Map(),
  hidden: ReadonlySet<string> = new Set(),
): CanvasData {
  const tree = mindTree(data);
  const nodes = new Map(
    data.nodes.map((node) => {
      const size = sizes.get(node.id);
      return [node.id, size ? { ...node, width: size.width, height: size.height } : node];
    }),
  );
  const shown = (id: string, side?: MindSide) =>
    childrenIn(tree, id).filter((child) => !hidden.has(child) && (!side || tree.side.get(child) === side));
  // the height of each branch, from the ends of the map inwards
  const heights = new Map<string, number>();
  const stack = (ids: string[]) =>
    ids.reduce((sum, id) => sum + heights.get(id)!, 0) + Math.max(0, ids.length - 1) * GAP_Y;
  const place = (ids: string[], side: MindSide, edgeX: number, middle: number) => {
    let top = middle - stack(ids) / 2;
    for (const id of ids) {
      const node = nodes.get(id)!;
      const height = heights.get(id)!;
      const x = side === 'right' ? edgeX + GAP_X : edgeX - GAP_X - node.width;
      const center = top + height / 2;
      nodes.set(id, { ...node, x: Math.round(x), y: Math.round(center - node.height / 2) });
      place(shown(id), side, side === 'right' ? x + node.width : x, center);
      top += height + GAP_Y;
    }
  };
  let below: number | null = null;
  for (const root of tree.roots) {
    for (const id of branchOf(tree, root).reverse())
      if (!hidden.has(id)) heights.set(id, Math.max(nodes.get(id)!.height, stack(shown(id))));
    const was = data.nodes.find((node) => node.id === root)!;
    const node = nodes.get(root)!;
    const left = shown(root, 'left');
    const right = shown(root, 'right');
    const half = Math.max(node.height, stack(left), stack(right)) / 2;
    const centerX = was.x + was.width / 2;
    let centerY = was.y + was.height / 2;
    if (below !== null) centerY = Math.max(centerY, below + ROOT_GAP + half);
    below = centerY + half;
    const x = Math.round(centerX - node.width / 2);
    nodes.set(root, { ...node, x, y: Math.round(centerY - node.height / 2) });
    place(right, 'right', x + node.width, centerY);
    place(left, 'left', x, centerY);
  }
  return { ...data, nodes: data.nodes.map((node) => nodes.get(node.id)!) };
}

function joined(from: string, to: string, side: MindSide, id: string, color?: string): CanvasEdge {
  return {
    id,
    fromNode: from,
    toNode: to,
    fromSide: side,
    toSide: side === 'right' ? 'left' : 'right',
    toEnd: 'none',
    ...(color ? { color } : {}),
  };
}

// the side with fewer topics gets the next one, the right one first
function freeSide(tree: MindTree, root: string): MindSide {
  const left = childrenIn(tree, root).filter((id) => tree.side.get(id) === 'left').length;
  return left < childrenIn(tree, root).length - left ? 'left' : 'right';
}

// branches of the middle topic take the preset colours in turn
const BRANCH_COLORS = ['5', '2', '4', '6', '3', '1'];

// a new topic under another one, right after `after` when that is given
export function addTopic(
  data: CanvasData,
  parent: string,
  id: string,
  options: { after?: string; content?: { text: string } | { pageId: string } } = {},
): CanvasData {
  const tree = mindTree(data);
  const above = data.nodes.find((node) => node.id === parent);
  if (!above) return data;
  const root = !tree.parent.has(parent);
  const siblings = childrenIn(tree, parent);
  const side = options.after
    ? (tree.side.get(options.after) ?? 'right')
    : (tree.side.get(parent) ?? freeSide(tree, parent));
  const color = root ? BRANCH_COLORS[siblings.length % BRANCH_COLORS.length] : above.color;
  const base = {
    id,
    x: above.x,
    y: above.y,
    width: TOPIC_WIDTH,
    height: TOPIC_HEIGHT,
    ...(color ? { color } : {}),
  };
  const content = options.content ?? { text: '' };
  const node: CanvasNode =
    'pageId' in content
      ? { ...base, type: 'page', pageId: content.pageId }
      : { ...base, type: 'text', text: content.text };
  const edge = joined(parent, id, side, `${id}e`, color);
  const last = options.after ?? siblings[siblings.length - 1];
  const at = last ? data.edges.indexOf(tree.edge.get(last)!) + 1 : data.edges.length;
  return {
    ...data,
    // a folded branch opens, or the new topic would be nowhere to be seen
    nodes: [...data.nodes.map((item) => (item.id === parent ? unfolded(item) : item)), node],
    edges: [...data.edges.slice(0, at), edge, ...data.edges.slice(at)],
  };
}

function unfolded(node: CanvasNode): CanvasNode {
  if (node.type !== 'text' || !node.collapsed) return node;
  const { collapsed: _collapsed, ...rest } = node;
  return rest;
}

export function toggleBranch(data: CanvasData, id: string): CanvasData {
  return {
    ...data,
    nodes: data.nodes.map((node) =>
      node.id !== id || node.type !== 'text'
        ? node
        : node.collapsed
          ? unfolded(node)
          : { ...node, collapsed: true },
    ),
  };
}

export function removeBranch(data: CanvasData, id: string): CanvasData {
  const gone = new Set(branchOf(mindTree(data), id));
  return {
    ...data,
    nodes: data.nodes.filter((node) => !gone.has(node.id)),
    edges: data.edges.filter((edge) => !gone.has(edge.fromNode) && !gone.has(edge.toNode)),
  };
}

export function colorBranch(data: CanvasData, id: string, color: string | undefined): CanvasData {
  const branch = new Set(branchOf(mindTree(data), id));
  const paint = <T extends { color?: string }>(item: T): T => {
    const { color: _color, ...rest } = item;
    return (color ? { ...rest, color } : rest) as T;
  };
  return {
    ...data,
    nodes: data.nodes.map((node) => (branch.has(node.id) ? paint(node) : node)),
    edges: data.edges.map((edge) => (branch.has(edge.toNode) ? paint(edge) : edge)),
  };
}

export type MindDrop =
  { kind: 'under'; target: string; side?: MindSide } | { kind: 'before' | 'after'; target: string };

// moves a topic with everything under it. nothing changes when it would end up inside itself
export function moveBranch(data: CanvasData, id: string, drop: MindDrop): CanvasData {
  const tree = mindTree(data);
  if (branchOf(tree, id).includes(drop.target)) return data;
  const parent = drop.kind === 'under' ? drop.target : tree.parent.get(drop.target);
  if (!parent) return data;
  const root = !tree.parent.has(parent);
  const old = tree.edge.get(id);
  const side =
    drop.kind === 'under'
      ? (tree.side.get(parent) ??
        drop.side ??
        (tree.parent.get(id) === parent ? tree.side.get(id)! : freeSide(tree, parent)))
      : tree.side.get(drop.target)!;
  const color = root
    ? data.nodes.find((node) => node.id === id)?.color
    : data.nodes.find((node) => node.id === parent)?.color;
  const edge = joined(parent, id, side, old?.id ?? `${id}e`, color);
  const rest = data.edges.filter((item) => item !== old);
  const beside =
    drop.kind === 'under'
      ? childrenIn(tree, parent)
          .filter((child) => child !== id)
          .at(-1)
      : drop.target;
  const at = beside ? rest.indexOf(tree.edge.get(beside)!) + (drop.kind === 'before' ? 0 : 1) : rest.length;
  const next = {
    ...data,
    nodes: data.nodes.map((node) => (node.id === parent ? unfolded(node) : node)),
    edges: [...rest.slice(0, at), edge, ...rest.slice(at)],
  };
  // a branch takes the colour of the one it joins
  return root ? next : colorBranch(next, id, color);
}

// one place up or down among the topics beside it, on its side of the map
export function nudgeTopic(data: CanvasData, id: string, step: -1 | 1): CanvasData {
  const tree = mindTree(data);
  const parent = tree.parent.get(id);
  if (!parent) return data;
  const beside = childrenIn(tree, parent).filter((child) => tree.side.get(child) === tree.side.get(id));
  const target = beside[beside.indexOf(id) + step];
  return target ? moveBranch(data, id, { kind: step < 0 ? 'before' : 'after', target }) : data;
}

// the topic an arrow key goes to, on a map already set out
export function topicTowards(
  data: CanvasData,
  id: string,
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown',
): string | null {
  const tree = mindTree(data);
  const hidden = hiddenTopics(data, tree);
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const middle = (node: CanvasNode) => node.y + node.height / 2;
  const here = byId.get(id);
  if (!here) return null;
  const nearest = (ids: string[]) =>
    ids
      .filter((item) => !hidden.has(item))
      .map((item) => ({ item, away: Math.abs(middle(byId.get(item)!) - middle(here)) }))
      .sort((a, b) => a.away - b.away)[0]?.item ?? null;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const way: MindSide = key === 'ArrowLeft' ? 'left' : 'right';
    const side = tree.side.get(id);
    if (side && side !== way) return tree.parent.get(id) ?? null;
    return nearest(childrenIn(tree, id).filter((child) => tree.side.get(child) === way));
  }
  // up and down go to the closest topic in that direction as many steps from the middle, on the same side
  const depth = (topic: string) => {
    let steps = 0;
    for (let at = tree.parent.get(topic); at; at = tree.parent.get(at)) steps += 1;
    return steps;
  };
  const own = depth(id);
  return nearest(
    [...tree.roots, ...tree.parent.keys()].filter((item) => {
      const node = byId.get(item)!;
      return (
        item !== id &&
        tree.side.get(item) === tree.side.get(id) &&
        depth(item) === own &&
        (key === 'ArrowUp' ? middle(node) < middle(here) : middle(node) > middle(here))
      );
    }),
  );
}

// the map as a markdown list, each topic indented under the one it belongs to
export function mindOutline(data: CanvasData, titleOf: (pageId: string) => string | null): string {
  const tree = mindTree(data);
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const words = (node: CanvasNode) =>
    node.type === 'text'
      ? node.text.trim().replace(/\s*\n\s*/g, ' ')
      : node.type === 'page'
        ? `[[${titleOf(node.pageId) ?? node.pageId}]]`
        : node.type === 'link'
          ? node.url
          : node.type === 'file'
            ? `[[${node.file}]]`
            : '';
  const lines: string[] = [];
  const write = (id: string, depth: number) => {
    const text = words(byId.get(id)!);
    // a topic without words, such as the middle one named after the page, leaves its branches at its place
    if (text) lines.push(`${'  '.repeat(depth)}- ${text}`);
    for (const child of childrenIn(tree, id)) write(child, text ? depth + 1 : depth);
  };
  for (const root of tree.roots) write(root, 0);
  return lines.join('\n');
}
