import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';
import { Maximize, Network, Play, Plus, RotateCcw, SlidersHorizontal, Square, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { buildGraph, DEFAULT_GRAPH_OPTIONS, sameGraph } from '../../core/graph';
import type { Graph, GraphLink, GraphNode, GraphOptions } from '../../core/graph';
import { COLORS, displayTitle } from '../../core/model';
import type { ColorName, PageId } from '../../core/model';
import { foldText, pageFilter } from '../../core/search';
import { around, layOutGraph } from '../graphLayout';
import { colorLabel } from '../i18n/labels';
import { createPage } from '../operations';
import { desktop } from '../platform/desktop';
import { newId } from '../platform/files';
import { setVaultItem, vaultItem } from '../platform/vaultStorage';
import { navigate, openPage, routeHash } from '../router';
import { openTab } from '../tabs';
import { getSession, getState, useWorkspace } from '../workspace';
import { TopBar } from './TopBar';
import { t } from '../i18n';

type SimNode = GraphNode & SimulationNodeDatum;
type SimLink = SimulationLinkDatum<SimNode> & Pick<GraphLink, 'kind' | 'both'>;

const OPTIONS_KEY = 'morrow.graph';

// the graph opens showing how pages sit inside each other, and leaves out the ones nothing connects to
const VIEW_DEFAULTS: GraphOptions = { ...DEFAULT_GRAPH_OPTIONS, hierarchy: true, orphans: false };

// how the graph is drawn and what pulls it into shape, each number from 0 to 1 the way its slider is
interface GraphLook {
  arrows: boolean;
  textFade: number;
  nodeSize: number;
  linkWidth: number;
  center: number;
  repel: number;
  linkStrength: number;
  linkDistance: number;
}
const SLIDERS = {
  display: ['textFade', 'nodeSize', 'linkWidth'],
  forces: ['center', 'repel', 'linkStrength', 'linkDistance'],
} as const;
const LOOK_DEFAULTS: GraphLook = {
  arrows: false,
  textFade: 0.5,
  nodeSize: 0.5,
  linkWidth: 0.5,
  center: 0.5,
  repel: 0.5,
  linkStrength: 0.6,
  linkDistance: 0.5,
};

// pages found by a filter, in a colour of their own. the first one that fits a page gives it its colour
interface GraphGroup {
  id: string;
  query: string;
  color: ColorName;
}

interface Saved extends GraphOptions {
  look: GraphLook;
  groups: GraphGroup[];
  panel: boolean;
}

function readOptions(): Saved {
  const defaults = { ...VIEW_DEFAULTS, look: LOOK_DEFAULTS, groups: [], panel: true };
  try {
    const raw = JSON.parse(vaultItem(OPTIONS_KEY) ?? '{}') as Partial<Saved>;
    const look = { ...LOOK_DEFAULTS, arrows: raw.look?.arrows === true };
    for (const key of [...SLIDERS.display, ...SLIDERS.forces]) {
      const value = raw.look?.[key];
      if (typeof value === 'number' && value >= 0 && value <= 1) look[key] = value;
    }
    return {
      ...VIEW_DEFAULTS,
      tags: raw.tags === true,
      files: raw.files === true,
      missing: raw.missing === true,
      hierarchy: raw.hierarchy !== false,
      orphans: raw.orphans === true,
      depth: [1, 2, 3, 4, 5].find((depth) => depth === raw.depth) ?? 1,
      filter: typeof raw.filter === 'string' ? raw.filter : '',
      look,
      groups: (Array.isArray(raw.groups) ? raw.groups : [])
        .filter(
          (group) =>
            typeof group?.id === 'string' && typeof group.query === 'string' && COLORS.includes(group.color),
        )
        .slice(0, 30),
      panel: raw.panel !== false,
    };
  } catch {
    return defaults;
  }
}

function themeColors(element: HTMLElement) {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    node: read('--text-faint'),
    tag: read('--accent-line'),
    accent: read('--accent'),
    link: read('--border-strong'),
    text: read('--text-muted'),
    strong: read('--text'),
    bg: read('--bg'),
    groups: ['blue', 'orange', 'green', 'purple', 'pink', 'yellow', 'red', 'brown'].map((name) =>
      read(`--c-${name}-text`),
    ),
    named: Object.fromEntries(COLORS.map((name) => [name, read(`--c-${name}-text`)])),
    colorful: document.documentElement.dataset.colorful !== 'false',
  };
}

// how a graph was when it was last left, by the page it was around, so it opens again the way it was. heat
// is how far it was from coming to rest
interface GraphMemory {
  graph: Graph | null;
  places: Map<string, { x: number; y: number }>;
  view: { x: number; y: number; k: number };
  heat: number;
}
const memories = new Map<PageId | null, GraphMemory>();
function memoryOf(focus: PageId | null): GraphMemory {
  let memory = memories.get(focus);
  if (!memory) {
    memory = { graph: null, places: new Map(), view: { x: 0, y: 0, k: 1 }, heat: 1 };
    memories.set(focus, memory);
  }
  return memory;
}

const GROUP_COLORS: readonly ColorName[] = [
  'blue',
  'orange',
  'green',
  'purple',
  'red',
  'cyan',
  'pink',
  'yellow',
];

export function GraphView({ focus }: { focus: PageId | null }) {
  const state = useWorkspace();
  const [saved, setSaved] = useState<Saved>(readOptions);
  const { look, groups, panel, tags, files, missing, hierarchy, orphans, depth } = saved;
  const filter = useDeferredValue(saved.filter);
  const [query, setQuery] = useState('');
  const [playing, setPlaying] = useState(false);
  const built = useMemo(
    () => buildGraph(state, { tags, files, missing, hierarchy, orphans, depth, filter, focus }),
    [state, tags, files, missing, hierarchy, orphans, depth, filter, focus],
  );
  // a page being written changes the vault with every pause, though hardly ever the graph. it stays the one
  // it was then, so it is not set moving again
  const [graph, setGraph] = useState(built);
  if (built !== graph && !sameGraph(built, graph)) setGraph(built);
  const colorOf = useMemo(() => {
    const colors = new Map<string, ColorName>();
    for (const group of [...groups].reverse()) {
      const fits = pageFilter(state, group.query);
      if (!fits) continue;
      const words = foldText(group.query.trim());
      for (const node of graph.nodes) {
        const page = node.pageId ? state.pages[node.pageId] : undefined;
        if (page ? fits(page) : foldText(node.label).startsWith(words)) colors.set(node.id, group.color);
      }
    }
    return colors;
  }, [state, graph, groups]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // what only changes how the graph looks reaches it without laying it out again
  const live = useRef({ look, query, colorOf });
  const engine = useRef<{ redraw: () => void; reshape: () => void; fit: () => void; play: () => () => void }>(
    null,
  );
  useEffect(() => {
    const before = live.current.look;
    live.current = { look, query, colorOf };
    if (before !== look) engine.current?.reshape();
    engine.current?.redraw();
  }, [look, query, colorOf]);

  const change = (patch: Partial<Saved>) => {
    const next = { ...saved, ...patch };
    setSaved(next);
    try {
      setVaultItem(OPTIONS_KEY, JSON.stringify(next));
    } catch {
      // only a convenience
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const colors = themeColors(wrap);
    // where everything was, so switching something on moves the rest as little as possible
    const memory = memoryOf(focus);
    const known = memory.places;
    const settled = graph.nodes.filter((node) => known.has(node.id)).length;
    const allNodes: SimNode[] = graph.nodes.map((node) => ({ ...node, ...known.get(node.id) }));
    const allLinks: SimLink[] = graph.links.map((link) => ({ ...link }));
    let nodes = allNodes;
    let links = allLinks;
    const neighbours = new Map<string, Set<string>>();
    for (const link of graph.links) {
      neighbours.set(link.source, (neighbours.get(link.source) ?? new Set()).add(link.target));
      neighbours.set(link.target, (neighbours.get(link.target) ?? new Set()).add(link.source));
    }

    let width = 0;
    let height = 0;
    let view = memory.view;
    let hover: SimNode | null = null;
    let dragging: SimNode | null = null;
    let from = { x: 0, y: 0 };
    let panning: { x: number; y: number; vx: number; vy: number } | null = null;
    let moved = false;
    let frame = 0;
    // each top level section gets its own colour, the same one every time
    const groupColor = (group: string) => {
      let hash = 0;
      for (const char of group) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      return colors.groups[hash % colors.groups.length] ?? colors.node;
    };
    const radius = (node: SimNode) =>
      ((node.kind === 'page' ? 3 + Math.sqrt(node.degree) * 1.6 : 3) + (node.id === focus ? 2 : 0)) *
      around(live.current.look.nodeSize, 1);

    const draw = () => {
      frame = 0;
      memory.view = view;
      const { look, colorOf } = live.current;
      const folded = foldText(live.current.query.trim());
      const matches = (node: SimNode) => !folded || foldText(node.label).includes(folded);
      const thickness = around(look.linkWidth, 1);
      const ratio = window.devicePixelRatio || 1;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.translate(width / 2 + view.x, height / 2 + view.y);
      context.scale(view.k, view.k);
      const lit = hover ? new Set([hover.id, ...(neighbours.get(hover.id) ?? [])]) : null;
      context.lineWidth = thickness / view.k;
      for (const link of links) {
        const source = link.source as SimNode;
        const target = link.target as SimNode;
        const on = lit && lit.has(source.id) && lit.has(target.id);
        context.strokeStyle = on ? colors.accent : colors.link;
        context.fillStyle = context.strokeStyle;
        context.globalAlpha = lit && !on ? 0.15 : link.kind === 'link' ? 0.9 : 0.5;
        context.setLineDash(link.kind === 'link' ? [] : [3 / view.k, 3 / view.k]);
        context.beginPath();
        context.moveTo(source.x ?? 0, source.y ?? 0);
        context.lineTo(target.x ?? 0, target.y ?? 0);
        context.stroke();
        if (look.arrows && link.kind === 'link') {
          arrow(source, target, thickness);
          if (link.both) arrow(target, source, thickness);
        }
      }
      context.setLineDash([]);
      for (const node of nodes) {
        const on = !lit || lit.has(node.id);
        const found = folded ? matches(node) : true;
        context.globalAlpha = on && found ? 1 : 0.18;
        const named = colorOf.get(node.id);
        context.fillStyle =
          node.id === focus || node === hover || (folded && found)
            ? colors.accent
            : named
              ? (colors.named[named] ?? colors.node)
              : node.kind === 'tag'
                ? colors.tag
                : node.kind === 'page' && colors.colorful
                  ? groupColor(node.group)
                  : colors.node;
        context.beginPath();
        const size = radius(node);
        // a file is a square, and a page that is not there yet only an outline
        if (node.kind === 'file')
          context.rect((node.x ?? 0) - size, (node.y ?? 0) - size, size * 2, size * 2);
        else context.arc(node.x ?? 0, node.y ?? 0, size, 0, Math.PI * 2);
        if (node.kind === 'missing') {
          context.strokeStyle = context.fillStyle;
          context.lineWidth = 1.5 / view.k;
          context.fillStyle = colors.bg;
          context.fill();
          context.stroke();
        } else context.fill();
      }
      // labels appear when zoomed in, or for the node under the pointer and its neighbours
      context.textAlign = 'center';
      context.textBaseline = 'top';
      const fontSize = 12 / Math.max(view.k, 0.6);
      context.font = `${fontSize}px ${getComputedStyle(wrap).fontFamily}`;
      const labelOf = (node: SimNode) =>
        node.label.length > 40 ? `${node.label.slice(0, 39)}…` : node.label;
      // names fade in while zooming in, from the zoom that is set
      const from = around(look.textFade, 1.1);
      const faded = Math.min(1, Math.max(0, (view.k / from - 0.85) / 0.3));
      for (const node of nodes) {
        if (node === hover) continue;
        const named = (lit && lit.has(node.id)) || node.id === focus || (folded && matches(node));
        if (!named && faded === 0) continue;
        context.globalAlpha = named ? 1 : lit ? 0.2 * faded : faded;
        context.fillStyle = colors.text;
        context.fillText(labelOf(node), node.x ?? 0, (node.y ?? 0) + radius(node) + 3 / view.k);
      }
      // the pointer covers whatever is under the node, so its own label goes above it, on top of the rest
      if (hover) {
        context.globalAlpha = 1;
        context.fillStyle = colors.strong;
        const gap = 6 / view.k;
        const above = (hover.y ?? 0) - radius(hover) - gap;
        const fits = height / 2 + view.y + (above - fontSize) * view.k > 0;
        context.textBaseline = fits ? 'bottom' : 'top';
        const y = fits ? above : (hover.y ?? 0) + radius(hover) + 22 / view.k;
        context.fillText(labelOf(hover), hover.x ?? 0, y);
      }
      context.globalAlpha = 1;
    };
    // the head sits at the edge of the dot it points at
    const arrow = (from: SimNode, to: SimNode, thickness: number) => {
      const angle = Math.atan2((to.y ?? 0) - (from.y ?? 0), (to.x ?? 0) - (from.x ?? 0));
      const gap = radius(to) + 1 / view.k;
      const x = (to.x ?? 0) - Math.cos(angle) * gap;
      const y = (to.y ?? 0) - Math.sin(angle) * gap;
      const long = (4 + 2 * thickness) / Math.max(view.k, 0.7);
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x - Math.cos(angle - 0.45) * long, y - Math.sin(angle - 0.45) * long);
      context.lineTo(x - Math.cos(angle + 0.45) * long, y - Math.sin(angle + 0.45) * long);
      context.fill();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      schedule();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const layout = layOutGraph(nodes, links, radius, () => live.current.look);
    const simulation = layout.simulation.on('tick', schedule);
    if (settled === 0) layout.begin(200);
    // the same graph again goes on where it was, at rest if it was
    else if (memory.graph && sameGraph(memory.graph, graph)) simulation.alpha(memory.heat);
    // one that is mostly where it was only settles, it does not fly apart again
    else if (settled > allNodes.length / 2)
      simulation.alpha(Math.max(settled === allNodes.length ? 0.1 : 0.4, memory.heat));

    let gone = false;
    const show = (next: SimNode[], heat: number) => {
      if (gone) return;
      const ids = new Set(next.map((node) => node.id));
      const end = (node: SimLink['source']) => (typeof node === 'object' ? node.id : String(node));
      nodes = next;
      links =
        next === allNodes
          ? allLinks
          : allLinks.filter((link) => ids.has(end(link.source)) && ids.has(end(link.target)));
      layout.show(nodes, links);
      simulation.alpha(Math.max(simulation.alpha(), heat)).restart();
      schedule();
    };
    engine.current = {
      redraw: schedule,
      reshape: () => {
        layout.shape();
        simulation.alpha(Math.max(simulation.alpha(), 0.3)).restart();
      },
      fit: () => {
        if (nodes.length === 0) return;
        const xs = nodes.map((node) => node.x ?? 0);
        const ys = nodes.map((node) => node.y ?? 0);
        const [left, right, top, bottom] = [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...ys),
          Math.max(...ys),
        ];
        // beside the controls rather than behind them
        const aside = (wrap.querySelector<HTMLElement>('.graph-controls')?.offsetWidth ?? -24) + 24;
        const room = Math.max(120, width - aside);
        const k = Math.min(
          3,
          Math.max(0.1, Math.min(room / (right - left + 80), height / (bottom - top + 80))),
        );
        view = { k, x: (-(left + right) / 2) * k - (width - room) / 2, y: (-(top + bottom) / 2) * k };
        schedule();
      },
      play: () => {
        const pages = getState().pages;
        const born = new Map(
          allNodes.map((node) => [node.id, pages[node.pageId ?? '']?.createdAt ?? Infinity]),
        );
        // a tag or a file comes with the first page it is on
        for (const link of graph.links)
          for (const [id, other] of [
            [link.source, link.target],
            [link.target, link.source],
          ] as const)
            if (!pages[id]) born.set(id, Math.min(born.get(id)!, born.get(other)!));
        const order = [...allNodes].sort((a, b) => born.get(a.id)! - born.get(b.id)!);
        const at = new Map(allNodes.map((node) => [node.id, node]));
        let count = 0;
        const every = 50;
        // a small vault takes its time, a big one is done in half a minute
        const step = Math.max(0.25, order.length / (30_000 / every));
        for (const node of allNodes) node.x = node.y = undefined;
        show([], 0);
        const timer = setInterval(() => {
          const before = Math.floor(count);
          count = Math.min(order.length, count + step);
          const next = order.slice(0, Math.floor(count));
          if (next.length === before) return;
          for (const node of next.slice(before)) {
            const near = [...(neighbours.get(node.id) ?? [])]
              .map((id) => at.get(id)!)
              .find((other) => other.x != null);
            node.x = (near?.x ?? 0) + (Math.random() - 0.5) * 40;
            node.y = (near?.y ?? 0) + (Math.random() - 0.5) * 40;
          }
          if (next.length === order.length) setPlaying(false);
          else show(next, 0.3);
        }, every);
        return () => {
          clearInterval(timer);
          show(allNodes, 0.3);
        };
      },
    };

    const toWorld = (event: PointerEvent | MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left - width / 2 - view.x) / view.k,
        y: (event.clientY - rect.top - height / 2 - view.y) / view.k,
      };
    };
    const nodeAt = (event: PointerEvent | MouseEvent) => {
      const point = toWorld(event);
      let best: SimNode | null = null;
      let distance = Infinity;
      for (const node of nodes) {
        const d = Math.hypot((node.x ?? 0) - point.x, (node.y ?? 0) - point.y);
        if (d < Math.max(radius(node) + 4, 8 / view.k) && d < distance) {
          best = node;
          distance = d;
        }
      }
      return best;
    };

    const onDown = (event: PointerEvent) => {
      moved = false;
      const node = nodeAt(event);
      canvas.setPointerCapture(event.pointerId);
      if (node) {
        dragging = node;
        from = { x: event.clientX, y: event.clientY };
      } else panning = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
    };
    const onMove = (event: PointerEvent) => {
      if (dragging) {
        // a click opens the page and leaves the graph still, only a drag sets it moving
        if (!moved && Math.abs(event.clientX - from.x) + Math.abs(event.clientY - from.y) <= 3) return;
        if (!moved) simulation.alphaTarget(0.3).restart();
        moved = true;
        const point = toWorld(event);
        dragging.fx = point.x;
        dragging.fy = point.y;
      } else if (panning) {
        view = {
          ...view,
          x: panning.vx + event.clientX - panning.x,
          y: panning.vy + event.clientY - panning.y,
        };
        moved = moved || Math.abs(event.clientX - panning.x) + Math.abs(event.clientY - panning.y) > 3;
        schedule();
      } else {
        const next = nodeAt(event);
        if (next !== hover) {
          hover = next;
          canvas.style.cursor = next ? 'pointer' : 'grab';
          canvas.title = next ? next.label : '';
          schedule();
        }
      }
    };
    const onUp = (event: PointerEvent) => {
      if (dragging) {
        dragging.fx = null;
        dragging.fy = null;
        simulation.alphaTarget(0);
        if (!moved) {
          const node = dragging;
          // with ctrl or cmd a page opens in a tab of its own, like any link
          if (node.pageId && (event.ctrlKey || event.metaKey))
            openTab(routeHash({ name: 'page', id: node.pageId, find: null }), {
              background: !event.shiftKey,
            });
          else if (node.pageId) openPage(node.pageId);
          else if (node.kind === 'file')
            void desktop?.vault?.openFile(getSession().currentFileId(node.id.slice('file:'.length)));
          else if (node.kind === 'missing') createPage({ title: node.label });
          else navigate({ name: 'tag', tag: node.label.replace(/^#/, '') });
        }
      }
      dragging = null;
      panning = null;
      canvas.releasePointerCapture(event.pointerId);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left - width / 2;
      const py = event.clientY - rect.top - height / 2;
      const k = Math.min(6, Math.max(0.1, view.k * Math.exp(-event.deltaY / 300)));
      view = { k, x: px - ((px - view.x) / view.k) * k, y: py - ((py - view.y) / view.k) * k };
      schedule();
    };
    const onLeave = () => {
      hover = null;
      schedule();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const theme = new MutationObserver(() => {
      Object.assign(colors, themeColors(wrap));
      schedule();
    });
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-palette', 'data-accent', 'data-colorful'],
    });
    return () => {
      gone = true;
      simulation.stop();
      memory.graph = graph;
      memory.heat = simulation.alpha();
      engine.current = null;
      for (const node of allNodes)
        if (node.x != null && node.y != null) known.set(node.id, { x: node.x, y: node.y });
      observer.disconnect();
      theme.disconnect();
      if (frame) cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [graph, focus]);

  // pages come in one by one in the order they were made
  useEffect(() => {
    if (!playing) return;
    return engine.current?.play();
  }, [playing, graph]);

  const focused = focus ? state.pages[focus] : undefined;
  const changeGroup = (id: string, patch: Partial<GraphGroup>) =>
    change({ groups: groups.map((group) => (group.id === id ? { ...group, ...patch } : group)) });
  const toggle = (key: 'tags' | 'hierarchy' | 'files' | 'missing' | 'orphans', label: string) => (
    <label className="checkbox-row">
      <input
        type="checkbox"
        checked={saved[key]}
        onChange={(event) => change({ [key]: event.target.checked })}
      />{' '}
      {label}
    </label>
  );
  const slider = (key: (typeof SLIDERS)[keyof typeof SLIDERS][number]) => (
    <label key={key} className="graph-slider">
      {t(`graph.sliders.${key}`)}
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={look[key]}
        onChange={(event) => change({ look: { ...look, [key]: Number(event.target.value) } })}
      />
    </label>
  );

  return (
    <div className="view">
      <TopBar>
        <span className="topbar-title">
          {focused ? t('graph.graphAround', { title: displayTitle(focused) }) : t('graph.title')}
        </span>
      </TopBar>
      <div className="graph-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="graph-canvas"
          role="img"
          aria-label={t('graph.canvasAria', { nodes: graph.nodes.length, links: graph.links.length })}
        />
        {panel ? (
          <div className="graph-controls popover">
            <div className="graph-tools">
              <button
                type="button"
                className="icon-button small"
                aria-label={t('graph.fit')}
                title={t('graph.fit')}
                onClick={() => engine.current?.fit()}
              >
                <Maximize size={14} />
              </button>
              <button
                type="button"
                className="icon-button small"
                aria-label={playing ? t('graph.stop') : t('graph.play')}
                title={playing ? t('graph.stop') : t('graph.play')}
                onClick={() => setPlaying(!playing)}
              >
                {playing ? <Square size={13} /> : <Play size={14} />}
              </button>
              <button
                type="button"
                className="icon-button small"
                aria-label={t('graph.reset')}
                title={t('graph.reset')}
                onClick={() => change({ ...VIEW_DEFAULTS, look: LOOK_DEFAULTS })}
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="icon-button small"
                aria-label={t('graph.hideControls')}
                title={t('graph.hideControls')}
                onClick={() => change({ panel: false })}
              >
                <X size={15} />
              </button>
            </div>
            <input
              className="text-input small"
              placeholder={t('graph.findPlaceholder')}
              aria-label={t('graph.findAria')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <input
              className="text-input small"
              placeholder={t('graph.filterPlaceholder')}
              aria-label={t('graph.filterPlaceholder')}
              title={t('graph.filterHelp')}
              value={saved.filter}
              onChange={(event) => change({ filter: event.target.value })}
            />
            {toggle('tags', t('graph.tags'))}
            {toggle('hierarchy', t('graph.subpages'))}
            {toggle('files', t('graph.files'))}
            {toggle('missing', t('graph.missingPages'))}
            {focus ? (
              <label className="checkbox-row">
                {t('graph.depth')}
                <select
                  className="text-input small"
                  value={depth}
                  onChange={(event) => change({ depth: Number(event.target.value) })}
                >
                  {[1, 2, 3, 4, 5].map((step) => (
                    <option key={step} value={step}>
                      {step}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              toggle('orphans', t('graph.unlinkedPages'))
            )}
            <details className="graph-section" open={groups.length > 0}>
              <summary>{t('graph.groups')}</summary>
              {groups.map((group, index) => (
                <div key={group.id} className="graph-group">
                  <span className="graph-group-row">
                    <input
                      className="text-input small"
                      placeholder={t('graph.filterPlaceholder')}
                      aria-label={t('graph.groupAria', { number: index + 1 })}
                      title={t('graph.filterHelp')}
                      value={group.query}
                      onChange={(event) => changeGroup(group.id, { query: event.target.value })}
                    />
                    <button
                      type="button"
                      className="icon-button small"
                      aria-label={t('graph.removeGroup')}
                      title={t('graph.removeGroup')}
                      onClick={() => change({ groups: groups.filter((other) => other.id !== group.id) })}
                    >
                      <X size={14} />
                    </button>
                  </span>
                  <div className="db-color-swatches" role="radiogroup" aria-label={t('editor.colour')}>
                    {COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        role="radio"
                        aria-checked={group.color === color}
                        aria-label={colorLabel(color)}
                        title={colorLabel(color)}
                        className={`graph-color${group.color === color ? ' is-picked' : ''}`}
                        style={{ background: `var(--c-${color}-text)` }}
                        onClick={() => changeGroup(group.id, { color })}
                      />
                    ))}
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="link-button"
                disabled={groups.length >= 30}
                onClick={() =>
                  change({
                    groups: [
                      ...groups,
                      { id: newId(), query: '', color: GROUP_COLORS[groups.length % GROUP_COLORS.length]! },
                    ],
                  })
                }
              >
                <Plus size={13} /> {t('graph.addGroup')}
              </button>
            </details>
            <details className="graph-section">
              <summary>{t('graph.display')}</summary>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={look.arrows}
                  onChange={(event) => change({ look: { ...look, arrows: event.target.checked } })}
                />{' '}
                {t('graph.arrows')}
              </label>
              {SLIDERS.display.map(slider)}
            </details>
            <details className="graph-section">
              <summary>{t('graph.forces')}</summary>
              {SLIDERS.forces.map(slider)}
            </details>
            {focus && (
              <button
                type="button"
                className="link-button"
                onClick={() => navigate({ name: 'graph', focus: null })}
              >
                <Network size={13} /> {t('graph.wholeGraph')}
              </button>
            )}
            <span className="muted small">
              {t('graph.stats', {
                nodes: graph.nodes.filter((node) => node.kind === 'page').length,
                links: graph.links.length,
              })}
            </span>
          </div>
        ) : (
          <button
            type="button"
            className="icon-button graph-open popover"
            aria-label={t('graph.showControls')}
            title={t('graph.showControls')}
            onClick={() => change({ panel: true })}
          >
            <SlidersHorizontal size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
