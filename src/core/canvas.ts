// canvases follow the open json canvas format, see jsoncanvas.org
import { isRecord } from './doc';
import type { DocNode, PageId } from './model';

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
export const CANVAS_SIDES: readonly CanvasSide[] = ['top', 'right', 'bottom', 'left'];
// json canvas preset colours are the strings 1 to 6, any hex colour is allowed too
export const CANVAS_COLORS = ['1', '2', '3', '4', '5', '6'] as const;

interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export type CanvasNode =
  // collapsed is a topic of a mind map whose branch is folded away
  | (CanvasNodeBase & { type: 'text'; text: string; collapsed?: boolean })
  // a page in the workspace, stored as its path in the file and its id in memory
  | (CanvasNodeBase & { type: 'page'; pageId: PageId; subpath?: string })
  // any other file in the vault, such as an image
  | (CanvasNodeBase & { type: 'file'; file: string; subpath?: string })
  | (CanvasNodeBase & { type: 'link'; url: string })
  | (CanvasNodeBase & { type: 'group'; label?: string })
  // freehand ink, morrow's own addition to json canvas, other apps skip it
  | (CanvasNodeBase & { type: 'drawing'; strokes: CanvasStroke[] });

export interface CanvasStroke {
  // x and y pairs relative to the drawing's top left corner
  points: number[];
  width: number;
  color?: string;
  highlighter?: boolean;
  // how hard a stylus pressed at each point, from 0 to 1. a mouse or a finger leaves it out
  pressure?: number[];
}

// a canvas can also be shown as a mind map or as handwriting on paper. both are the same file with this
// written in it, so another app opens them as a plain canvas
export type CanvasMode = 'mindmap' | 'handwriting';
export const CANVAS_MODES: readonly CanvasMode[] = ['mindmap', 'handwriting'];
export type CanvasPaper = 'lines' | 'grid' | 'dots' | 'plain';
export const CANVAS_PAPERS: readonly CanvasPaper[] = ['lines', 'grid', 'dots', 'plain'];

const MAX_POINTS = 20_000;

export function readStrokes(raw: unknown): CanvasStroke[] {
  if (!Array.isArray(raw)) return [];
  const strokes: CanvasStroke[] = [];
  for (const item of raw.slice(0, 2000)) {
    if (!isRecord(item) || !Array.isArray(item.points)) continue;
    const points = item.points
      .slice(0, MAX_POINTS * 2)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    if (points.length < 2) continue;
    const stroke: CanvasStroke = {
      points: points.length % 2 ? points.slice(0, -1) : points,
      width: typeof item.width === 'number' && item.width > 0 ? Math.min(80, item.width) : 3,
    };
    const tint =
      typeof item.color === 'string' && (/^[1-6]$/.test(item.color) || /^#[0-9a-f]{3,8}$/i.test(item.color))
        ? item.color
        : undefined;
    if (tint) stroke.color = tint;
    if (item.highlighter === true) stroke.highlighter = true;
    if (Array.isArray(item.pressure) && item.pressure.length === stroke.points.length / 2)
      stroke.pressure = item.pressure.map((value) =>
        typeof value === 'number' && value >= 0 && value <= 1 ? value : 0.5,
      );
    strokes.push(stroke);
  }
  return strokes;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  fromEnd?: 'none' | 'arrow';
  toEnd?: 'none' | 'arrow';
  color?: string;
  label?: string;
}

export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  mode?: CanvasMode;
  // what handwriting is written on, lined paper when it does not say
  paper?: CanvasPaper;
}

const MAX_NODES = 5000;
// how far from a card its copy is put, right and down
const COPY_STEP = 32;
const MAX_COORD = 1e7;

export function emptyCanvas(): CanvasData {
  return { nodes: [], edges: [] };
}

export function canvasDoc(data: CanvasData): DocNode {
  return {
    type: 'doc',
    content: [
      {
        type: 'canvas',
        attrs: {
          nodes: data.nodes,
          edges: data.edges,
          ...(data.mode ? { mode: data.mode } : {}),
          ...(data.paper ? { paper: data.paper } : {}),
        },
      },
    ],
  };
}

const CARD_GAP = 24;

// where new cards of these sizes go: side by side from a point on, a few to a row
export function inRows(
  sizes: ReadonlyArray<{ width: number; height: number }>,
  at: { x: number; y: number },
): Array<{ x: number; y: number }> {
  const across = Math.max(4, Math.ceil(Math.sqrt(sizes.length)));
  let { x, y } = at;
  let tallest = 0;
  return sizes.map((size, index) => {
    if (index > 0 && index % across === 0) {
      x = at.x;
      y += tallest + CARD_GAP;
      tallest = 0;
    }
    const place = { x: Math.round(x), y: Math.round(y) };
    x += size.width + CARD_GAP;
    tallest = Math.max(tallest, size.height);
    return place;
  });
}

// the place under everything on a canvas, in line with its left edge
export function underCards(nodes: readonly CanvasNode[]): { x: number; y: number } {
  if (nodes.length === 0) return { x: 0, y: 0 };
  return nodes.reduce(
    (at, node) => ({
      x: Math.min(at.x, node.x),
      y: Math.max(at.y, node.y + node.height + 2 * CARD_GAP),
    }),
    { x: Infinity, y: -Infinity },
  );
}

// a canvas without some of its cards, and without the lines to them
export function withoutCards(data: CanvasData, ids: ReadonlySet<string>): CanvasData {
  return {
    ...data,
    nodes: data.nodes.filter((node) => !ids.has(node.id)),
    edges: data.edges.filter((edge) => !ids.has(edge.fromNode) && !ids.has(edge.toNode)),
  };
}

// a copy of some of the cards beside them, with the lines between the ones copied
export function copyCards(
  data: CanvasData,
  ids: ReadonlySet<string>,
  makeId: () => string,
): { data: CanvasData; copied: Set<string> } {
  const names = new Map<string, string>();
  const nodes = data.nodes
    .filter((node) => ids.has(node.id))
    .map((node) => {
      const id = makeId();
      names.set(node.id, id);
      return { ...node, id, x: node.x + COPY_STEP, y: node.y + COPY_STEP };
    });
  const edges = data.edges.flatMap((edge) => {
    const fromNode = names.get(edge.fromNode);
    const toNode = names.get(edge.toNode);
    return fromNode && toNode ? [{ ...edge, id: makeId(), fromNode, toNode }] : [];
  });
  return {
    data: { ...data, nodes: [...data.nodes, ...nodes], edges: [...data.edges, ...edges] },
    copied: new Set(names.values()),
  };
}

const modeOf = (value: unknown) => CANVAS_MODES.find((mode) => mode === value);
const paperOf = (value: unknown) => CANVAS_PAPERS.find((paper) => paper === value);

// how a canvas is shown, without reading the cards on it
export function canvasMode(doc: DocNode | undefined): CanvasMode | undefined {
  return modeOf(doc?.content?.find((child) => child.type === 'canvas')?.attrs?.mode);
}

export function canvasFromDoc(doc: DocNode | undefined): CanvasData {
  const node = doc?.content?.find((child) => child.type === 'canvas');
  if (!node) return emptyCanvas();
  return readCanvas(node.attrs, () => null) ?? emptyCanvas();
}

const num = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(-MAX_COORD, Math.min(MAX_COORD, value))
    : fallback;
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const side = (value: unknown): CanvasSide | undefined =>
  CANVAS_SIDES.includes(value as CanvasSide) ? (value as CanvasSide) : undefined;
const end = (value: unknown): 'none' | 'arrow' | undefined =>
  value === 'none' || value === 'arrow' ? value : undefined;
const color = (value: unknown): string | undefined =>
  typeof value === 'string' && (/^[1-6]$/.test(value) || /^#[0-9a-f]{3,8}$/i.test(value)) ? value : undefined;

// reads either the file format or the in memory shape, resolving file paths to pages when it can
export function readCanvas(raw: unknown, pageAt: (path: string) => PageId | null): CanvasData | null {
  if (!isRecord(raw)) return null;
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const item of Array.isArray(raw.nodes) ? raw.nodes.slice(0, MAX_NODES) : []) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || ids.has(item.id)) continue;
    const base: CanvasNodeBase = {
      id: item.id.slice(0, 64),
      x: num(item.x, 0),
      y: num(item.y, 0),
      width: Math.max(20, num(item.width, 250)),
      height: Math.max(20, num(item.height, 60)),
    };
    const tint = color(item.color);
    if (tint) base.color = tint;
    const subpath = str(item.subpath);
    let node: CanvasNode | null = null;
    if (item.type === 'text')
      node = {
        ...base,
        type: 'text',
        text: str(item.text) ?? '',
        ...(item.collapsed === true ? { collapsed: true } : {}),
      };
    else if (item.type === 'page' && typeof item.pageId === 'string')
      node = { ...base, type: 'page', pageId: item.pageId, ...(subpath ? { subpath } : {}) };
    else if (item.type === 'file' && typeof item.file === 'string') {
      const pageId = pageAt(item.file);
      node = pageId
        ? { ...base, type: 'page', pageId, ...(subpath ? { subpath } : {}) }
        : { ...base, type: 'file', file: item.file, ...(subpath ? { subpath } : {}) };
    } else if (item.type === 'link' && typeof item.url === 'string')
      node = { ...base, type: 'link', url: item.url };
    else if (item.type === 'group') {
      const label = str(item.label);
      node = { ...base, type: 'group', ...(label ? { label } : {}) };
    } else if (item.type === 'drawing') {
      const strokes = readStrokes(item.strokes);
      if (strokes.length) node = { ...base, type: 'drawing', strokes };
    }
    if (!node) continue;
    ids.add(node.id);
    nodes.push(node);
  }
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  for (const item of Array.isArray(raw.edges) ? raw.edges.slice(0, MAX_NODES * 2) : []) {
    if (!isRecord(item) || typeof item.id !== 'string' || edgeIds.has(item.id)) continue;
    if (typeof item.fromNode !== 'string' || typeof item.toNode !== 'string') continue;
    if (!ids.has(item.fromNode) || !ids.has(item.toNode)) continue;
    const edge: CanvasEdge = { id: item.id.slice(0, 64), fromNode: item.fromNode, toNode: item.toNode };
    const fromSide = side(item.fromSide);
    const toSide = side(item.toSide);
    const fromEnd = end(item.fromEnd);
    const toEnd = end(item.toEnd);
    const tint = color(item.color);
    const label = str(item.label);
    if (fromSide) edge.fromSide = fromSide;
    if (toSide) edge.toSide = toSide;
    if (fromEnd) edge.fromEnd = fromEnd;
    if (toEnd) edge.toEnd = toEnd;
    if (tint) edge.color = tint;
    if (label) edge.label = label;
    edgeIds.add(edge.id);
    edges.push(edge);
  }
  const mode = modeOf(raw.mode);
  const paper = paperOf(raw.paper);
  return { nodes, edges, ...(mode ? { mode } : {}), ...(paper ? { paper } : {}) };
}

// the json canvas file, with pages written as the path of their file
export function writeCanvas(data: CanvasData, pathOf: (id: PageId) => string | null): string {
  const nodes = data.nodes.map((node) => {
    const { type, ...rest } = node;
    if (type === 'page') {
      const { pageId, ...base } = rest as Extract<CanvasNode, { type: 'page' }>;
      return { ...base, type: 'file', file: pathOf(pageId) ?? '' };
    }
    return { ...rest, type };
  });
  const { mode, paper, edges } = data;
  const text = JSON.stringify(
    { ...(mode ? { mode } : {}), ...(paper ? { paper } : {}), nodes, edges },
    null,
    '\t',
  );
  // the points of a line stay on one line, a page of handwriting has tens of thousands. a quote inside a
  // card's text is written as \", so this never touches words
  return `${text.replace(/"(?:points|pressure)": \[[\s\d,.e+-]*\]/g, (list) => list.replace(/\s+/g, ''))}\n`;
}

// the preset colours as ink, matching the card colours json canvas defines
const INK_COLORS: Record<string, string> = {
  '1': '#e5484d',
  '2': '#e8803a',
  '3': '#d6a72a',
  '4': '#4d9a5c',
  '5': '#3f9bb3',
  '6': '#8b5fc7',
};

export function inkColor(color: string | undefined, plain = 'var(--text)'): string {
  if (!color) return plain;
  return INK_COLORS[color] ?? color;
}

// a smooth line through the points, each corner becomes a curve through the midpoints
export function strokePath(points: number[]): string {
  if (points.length < 2) return '';
  if (points.length <= 4) {
    const [x, y] = points;
    const [x2, y2] = points.length === 4 ? [points[2]!, points[3]!] : [x! + 0.01, y!];
    return `M ${x} ${y} L ${x2} ${y2}`;
  }
  let path = `M ${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const midX = (points[i]! + points[i + 2]!) / 2;
    const midY = (points[i + 1]! + points[i + 3]!) / 2;
    path += ` Q ${points[i]} ${points[i + 1]} ${midX} ${midY}`;
  }
  return `${path} L ${points[points.length - 2]} ${points[points.length - 1]}`;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

// a line and the width to draw it with. one from a stylus is thicker where it pressed harder: the outline
// of that is walked down one side and back up the other, then filled and drawn with a hair of width for its
// round ends
export function strokeShape(stroke: CanvasStroke): { path: string; width: number; filled: boolean } {
  const { points, pressure, width } = stroke;
  if (!pressure || stroke.highlighter || points.length < 6)
    return { path: strokePath(points), width, filled: false };
  const count = points.length / 2;
  const thin = width * 0.3;
  const left: number[] = [];
  const back: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < count; i++) {
    const before = Math.max(0, i - 1) * 2;
    const after = Math.min(count - 1, i + 1) * 2;
    const dx = points[after]! - points[before]!;
    const dy = points[after + 1]! - points[before + 1]!;
    const length = Math.hypot(dx, dy) || 1;
    // the pressure around the point, so one uneven reading leaves no bump
    const near = pressure.slice(Math.max(0, i - 2), i + 3);
    const force = near.reduce((sum, value) => sum + value, 0) / near.length;
    const half = Math.max(0.05, (width * (0.4 + force * 1.2) - thin) / 2);
    if (i === 0 || i === count - 1) ends.push(tenth(half));
    const nx = (-dy / length) * half;
    const ny = (dx / length) * half;
    left.push(tenth(points[i * 2]! + nx), tenth(points[i * 2 + 1]! + ny));
    // y before x, the whole side is turned round below
    back.push(tenth(points[i * 2 + 1]! - ny), tenth(points[i * 2]! - nx));
  }
  // half a circle over each end
  const round = (half: number) => `A ${half} ${half} 0 0 0`;
  return {
    path: `${strokePath(left)} ${strokePath(back.reverse()).replace('M', round(ends[1]!))} ${round(ends[0]!)} ${left[0]} ${left[1]} Z`,
    width: thin,
    filled: true,
  };
}

export function pagesInCanvas(data: CanvasData): PageId[] {
  return [...new Set(data.nodes.flatMap((node) => (node.type === 'page' ? [node.pageId] : [])))];
}
