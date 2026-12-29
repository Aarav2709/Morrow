import {
  Eraser,
  FileText,
  Grid3x3,
  Group,
  Highlighter,
  MousePointer2,
  Paperclip,
  Pencil,
  Redo2,
  StickyNote,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  canvasMode,
  CANVAS_COLORS,
  CANVAS_PAPERS,
  copyCards,
  inkColor,
  withoutCards,
} from '../../core/canvas';
import type { CanvasEdge, CanvasNode, CanvasSide, CanvasStroke } from '../../core/canvas';
import { fileName } from '../../core/database';
import type { DocNode, FileMeta, PageId } from '../../core/model';
import { isImagePath } from '../../core/vault/paths';
import { fileCards } from '../canvasFiles';
import { pointerPlace, showContextMenu } from '../contextMenu';
import { carriesFiles, droppedFiles, pastedFiles } from '../fileDrag';
import { isMobile, openExternal } from '../platform/desktop';
import { newId } from '../platform/files';
import { openPage } from '../router';
import { openDialog } from '../ui';
import { getState } from '../workspace';
import { CanvasPageCard, canWriteOnCanvas, READABLE_ZOOM } from './CanvasPageCard';
import { DrawingCard, InkStroke, PagePicker, TextCard, ZoomTools } from './CanvasParts';
import { canvasEntries, cardEntries, lineEntries } from './canvasMenu';
import { anchor, colorStyle, edgePath, facing } from './canvasShapes';
import { clampZoom, useCanvasData, useCanvasPicture, useCanvasViewport } from './canvasState';
import type { Viewport } from './canvasState';
import { FileIcon, showFile, useFileUrl } from './FileViewer';
import { MindMapView } from './MindMapView';
import { t } from '../i18n';

type Interaction =
  | { kind: 'pan'; startX: number; startY: number; origin: Viewport }
  | {
      kind: 'move';
      startX: number;
      startY: number;
      origins: Map<string, { x: number; y: number }>;
      moved: boolean;
    }
  | {
      kind: 'resize';
      id: string;
      // which way the card grows: both from the corner, one way from its right or bottom edge
      axis: 'both' | 'x' | 'y';
      startX: number;
      startY: number;
      width: number;
      height: number;
    }
  | { kind: 'connect'; from: string; side: CanvasSide; x: number; y: number }
  | { kind: 'draw'; points: number[]; pressure: number[] | null }
  // two fingers on a touch screen, moving and zooming at once
  | { kind: 'pinch'; distance: number; x: number; y: number; origin: Viewport }
  | { kind: 'erase'; removed: boolean };

// some styluses do not say how hard they press, theirs is an even line
const penForce = (pressure: number) => (pressure > 0 ? Math.round(pressure * 100) / 100 : 0.5);

const newNodeId = () => newId().replace(/-/g, '').slice(0, 16);

// the card of this canvas something is on. a page on it can have a canvas of its own with cards in it
function cardAt(root: HTMLElement | null, target: Element): string | undefined {
  let card = target.closest<HTMLElement>('[data-node]');
  for (let around = card; around && root?.contains(around);) {
    card = around;
    around = around.parentElement?.closest<HTMLElement>('[data-node]') ?? null;
  }
  return card?.dataset.node;
}
// a page being written in, or one on a canvas that can't be changed, has its clicks to itself
const inOpenPage = (target: Element) => !!target.closest('.canvas-page-body.is-open');

type Tool = 'select' | 'pen' | 'highlighter' | 'eraser';
const INK_WIDTHS = [2, 4, 8];
// lines drawn close together are one drawing, up to this many: only the one being added to is drawn again
const MAX_STROKES = 200;

export interface CanvasProps {
  pageId: PageId;
  doc: DocNode | undefined;
  editable: boolean;
  // shown inside a page, where the wheel scrolls the page until the canvas has focus
  embedded?: boolean;
}

export function CanvasView(props: CanvasProps) {
  return canvasMode(props.doc) === 'mindmap' ? <MindMapView {...props} /> : <CanvasBoard {...props} />;
}

function CanvasBoard({ pageId, doc, editable, embedded = false }: CanvasProps) {
  // every canvas on screen needs its own arrow head, a shared id breaks once the first one goes away
  const arrowId = `canvas-arrow-${useId().replace(/[^\w-]/g, '')}`;
  const interaction = useRef<Interaction | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { data, setData, dataRef, remember, forget, commit, growNode, undo, redo } = useCanvasData(
    pageId,
    doc,
    interaction,
  );
  const viewport = useCanvasViewport(rootRef, data, embedded);
  const { view, setView, toWorld, center, fit, fitTo, zoomAt } = viewport;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const writeAt = useRef<{ x: number; y: number } | null>(null);
  // the keys go back to the canvas, so Delete, arrows and undo work on the card just written in
  const stopWriting = useCallback(() => {
    setEditing(null);
    rootRef.current?.focus({ preventScroll: true });
  }, []);
  // where the list of pages opens from, and where on the canvas the picked one goes when that was a right click
  const [pageAnchor, setPageAnchor] = useState<{
    from: HTMLElement | DOMRect;
    at?: { x: number; y: number };
  } | null>(null);
  // the edge being drawn from a card's handle
  const [tool, setTool] = useState<Tool>(() =>
    editable && canvasMode(doc) === 'handwriting' ? 'pen' : 'select',
  );
  const [ink, setInk] = useState<{ color?: string; width: number }>({ width: 4 });
  const handwriting = data.mode === 'handwriting';
  const paper = data.paper ?? 'lines';
  // the line being drawn right now, in canvas coordinates
  const [draft, setDraft] = useState<CanvasStroke | null>(null);
  // the fingers on the screen, and whether a stylus has been used: then a finger or the hand resting next
  // to it moves the paper and never draws
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const stylus = useRef(false);
  const activeDrawing = useRef<string | null>(null);
  const [link, setLink] = useState<{ from: string; side: CanvasSide; x: number; y: number } | null>(null);
  // where a card added from the toolbar goes: the middle of the view, stepped down and right off any card there
  const freeSpot = (width: number, height: number) => {
    const point = center();
    const overlaps = (x: number, y: number) =>
      dataRef.current.nodes.some(
        (node) =>
          node.type !== 'group' &&
          x < node.x + node.width &&
          x + width > node.x &&
          y < node.y + node.height &&
          y + height > node.y,
      );
    let x = Math.round(point.x - width / 2);
    let y = Math.round(point.y - height / 2);
    for (let step = 0; step < 30 && overlaps(x, y); step++) {
      x += 32;
      y += 32;
    }
    return { x, y };
  };

  const addNode = (node: Omit<CanvasNode, 'id'>, edit = false) => {
    const created = { ...node, id: newNodeId() } as CanvasNode;
    commit({ ...data, nodes: node.type === 'group' ? [created, ...data.nodes] : [...data.nodes, created] });
    setSelected(new Set([created.id]));
    if (edit) setEditing(created.id);
    return created;
  };

  // files as cards: the first one under the pointer when they were let go somewhere, otherwise where there is room
  const addFiles = async (files: FileMeta[], at?: { x: number; y: number }) => {
    const cards = await fileCards(files, (room, first) =>
      at ? { x: at.x - first.width / 2, y: at.y - first.height / 2 } : freeSpot(room.width, room.height),
    );
    if (cards.length === 0) return;
    commit({ ...dataRef.current, nodes: [...dataRef.current.nodes, ...cards] });
    setSelected(new Set(cards.map((card) => card.id)));
    setSelectedEdge(null);
  };
  const pickFor = (at?: { x: number; y: number }) =>
    openDialog({ kind: 'files', many: true, pageId, onPick: (files) => void addFiles(files, at) });
  const show = (node: CanvasNode & { type: 'file' }) =>
    showFile(
      node.file,
      data.nodes.flatMap((other) => (other.type === 'file' ? [other.file] : [])),
      editable,
    );

  const updateNode = (id: string, patch: Partial<CanvasNode>, record = true) =>
    commit(
      {
        ...dataRef.current,
        nodes: dataRef.current.nodes.map((node) =>
          node.id === id ? ({ ...node, ...patch } as CanvasNode) : node,
        ),
      },
      record,
    );

  const removeEdge = (id: string) => {
    commit({ ...data, edges: data.edges.filter((edge) => edge.id !== id) });
    setSelectedEdge(null);
  };
  const removeNodes = (ids: ReadonlySet<string>) => {
    if (ids.size === 0) return;
    commit(withoutCards(data, ids));
    setSelected(new Set());
  };
  const removeSelection = () => (selectedEdge ? removeEdge(selectedEdge) : removeNodes(selected));

  const colourEdge = (id: string, color: string | undefined) =>
    commit({ ...data, edges: data.edges.map((edge) => (edge.id === id ? { ...edge, color } : edge)) });
  const colourNodes = (ids: ReadonlySet<string>, color: string | undefined) =>
    commit({ ...data, nodes: data.nodes.map((node) => (ids.has(node.id) ? { ...node, color } : node)) });

  const nameGroup = (node: CanvasNode & { type: 'group' }) =>
    openDialog({
      kind: 'source',
      title: t('canvas.groupName'),
      value: node.label ?? '',
      language: 'markdown',
      onSave: (label) => updateNode(node.id, { label: label.trim() || undefined } as Partial<CanvasNode>),
    });
  const nameEdge = (edge: CanvasEdge) =>
    openDialog({
      kind: 'source',
      title: t('canvas.label'),
      value: edge.label ?? '',
      language: 'markdown',
      onSave: (label) =>
        commit({
          ...dataRef.current,
          edges: dataRef.current.edges.map((item) =>
            item.id === edge.id ? { ...item, label: label.trim() || undefined } : item,
          ),
        }),
    });

  // a page is written in right on the canvas. one too small to read is brought closer first
  const writeOnPage = (
    node: CanvasNode & { type: 'page' },
    at: { x: number; y: number } | null = null,
  ): void => {
    if (!canWriteOnCanvas(getState(), node.pageId)) {
      openPage(node.pageId);
      return;
    }
    const small = view.zoom < READABLE_ZOOM;
    if (small) fitTo([node]);
    writeAt.current = small ? null : at;
    setEditing(node.id);
  };

  const { capturing, saveImage } = useCanvasPicture({
    pageId,
    rootRef,
    data,
    embedded,
    viewport,
    clear: () => {
      setSelected(new Set());
      setSelectedEdge(null);
      setEditing(null);
    },
  });

  // start fitted to what is on the canvas
  useEffect(() => {
    fit();
    // only when the canvas first opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);

  // a finished line joins the drawing it was drawn on or next to, otherwise it starts a new one
  const inkStroke = (points: number[], pressure: number[] | null): CanvasStroke => {
    const highlighter = tool === 'highlighter';
    return {
      points,
      width: highlighter ? ink.width * 3.5 : ink.width,
      ...(ink.color ? { color: ink.color } : {}),
      ...(highlighter ? { highlighter: true } : {}),
      ...(pressure && !highlighter ? { pressure } : {}),
    };
  };

  const finishStroke = (points: number[], pressure: number[] | null) => {
    if (points.length === 2) {
      points.push(points[0]! + 0.5, points[1]! + 0.5);
      pressure?.push(pressure[0]!);
    }
    const stroke = inkStroke(points, pressure);
    const box = inkBox([stroke]);
    const current = dataRef.current;
    const near = current.nodes.find(
      (node): node is Extract<CanvasNode, { type: 'drawing' }> =>
        node.type === 'drawing' &&
        node.id === activeDrawing.current &&
        node.strokes.length < MAX_STROKES &&
        box.right > node.x - 160 &&
        box.left < node.x + node.width + 160 &&
        box.bottom > node.y - 160 &&
        box.top < node.y + node.height + 160,
    );
    const all = [
      ...(near?.strokes ?? []).map((item) => ({
        ...item,
        points: item.points.map((value, index) => value + (index % 2 === 0 ? near!.x : near!.y)),
      })),
      stroke,
    ];
    const pad = all.reduce((most, item) => Math.max(most, item.width), 0) / 2 + 6;
    const bounds = inkBox(all);
    const x = Math.floor(bounds.left - pad);
    const y = Math.floor(bounds.top - pad);
    const node: CanvasNode = {
      id: near?.id ?? newNodeId(),
      type: 'drawing',
      x,
      y,
      width: Math.ceil(bounds.right + pad - x),
      height: Math.ceil(bounds.bottom + pad - y),
      strokes: all.map((item) => ({
        ...item,
        points: item.points.map((value, index) => Math.round((value - (index % 2 === 0 ? x : y)) * 10) / 10),
      })),
    };
    activeDrawing.current = node.id;
    commit({
      ...current,
      nodes: near
        ? current.nodes.map((item) => (item.id === near.id ? node : item))
        : [...current.nodes, node],
    });
  };

  // removes every line passing under the eraser, and drawings left empty
  const eraseAt = (px: number, py: number) => {
    const radius = 10 / view.zoom;
    const current = dataRef.current;
    let changed = false;
    const nodes = current.nodes.flatMap<CanvasNode>((node) => {
      if (node.type !== 'drawing') return [node];
      if (
        px < node.x - radius ||
        px > node.x + node.width + radius ||
        py < node.y - radius ||
        py > node.y + node.height + radius
      )
        return [node];
      const strokes = node.strokes.filter((stroke) => {
        const reach = radius + stroke.width / 2;
        for (let i = 0; i < stroke.points.length; i += 2) {
          if (Math.hypot(stroke.points[i]! + node.x - px, stroke.points[i + 1]! + node.y - py) <= reach)
            return false;
        }
        return true;
      });
      if (strokes.length === node.strokes.length) return [node];
      changed = true;
      return strokes.length ? [{ ...node, strokes }] : [];
    });
    if (!changed) return;
    if (interaction.current?.kind === 'erase') interaction.current.removed = true;
    const next = {
      ...current,
      nodes,
      edges: current.edges.filter(
        (edge) => nodes.some((n) => n.id === edge.fromNode) && nodes.some((n) => n.id === edge.toNode),
      ),
    };
    dataRef.current = next;
    setData(next);
  };

  const chooseTool = (next: Tool) => {
    setTool(next);
    activeDrawing.current = null;
    if (next !== 'select') {
      setSelected(new Set());
      setEditing(null);
    }
  };

  // the two fingers on the screen: how far apart they are and the point between them
  const pinched = () => {
    const [a, b] = [...fingers.current.values()];
    const rect = rootRef.current!.getBoundingClientRect();
    return {
      distance: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)),
      x: (a!.x + b!.x) / 2 - rect.left,
      y: (a!.y + b!.y) / 2 - rect.top,
    };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    // the back end of a stylus is its eraser
    const rubber = event.pointerType === 'pen' && event.button === 5;
    if (event.button !== 0 && event.button !== 1 && !rubber) return;
    const target = event.target as HTMLElement;
    // a menu or a list opened from the canvas is drawn elsewhere, and its clicks still come by here
    if (!rootRef.current?.contains(target) || inOpenPage(target)) return;
    if (target.closest('.canvas-toolbar, textarea, input, button:not(.canvas-node)')) return;
    // the bar a page is scrolled with is dragged by itself
    const { offsetX, offsetY } = event.nativeEvent;
    if (
      target.matches('.canvas-page-body') &&
      (offsetX >= target.clientWidth || offsetY >= target.clientHeight)
    )
      return;
    rootRef.current.focus();
    // a card's text is done once it loses the focus, a page being written in once something else is pressed
    if (editing) setEditing(null);
    if (event.pointerType === 'pen') stylus.current = true;
    if (event.pointerType === 'touch') {
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.current.size === 2) {
        const current = interaction.current;
        // the second finger ends what the first one began, a line hardly started is not meant as one
        if (current?.kind === 'draw') setDraft(null);
        else if (current?.kind === 'connect') setLink(null);
        else if (current) onPointerUp(event);
        fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        interaction.current = { kind: 'pinch', ...pinched(), origin: view };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        return;
      }
      if (fingers.current.size > 2) return;
    }
    const resting = event.pointerType === 'touch' && stylus.current;
    if (editable && (rubber || (tool !== 'select' && event.button === 0 && !resting))) {
      const point = toWorld(event.clientX, event.clientY);
      if (tool === 'eraser' || rubber) {
        remember();
        interaction.current = { kind: 'erase', removed: false };
        eraseAt(point.x, point.y);
      } else {
        const pressure = event.pointerType === 'pen' ? [penForce(event.pressure)] : null;
        interaction.current = { kind: 'draw', points: [point.x, point.y], pressure };
        setDraft(inkStroke([point.x, point.y], pressure));
      }
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      return;
    }
    const handle = target.closest<HTMLElement>('[data-handle]');
    const pressed = cardAt(rootRef.current, target);
    if (handle && editable) {
      const id = handle.dataset.node!;
      const resize = handle.dataset.handle?.match(/^resize(?:-(x|y))?$/);
      if (resize) {
        const node = data.nodes.find((item) => item.id === id)!;
        interaction.current = {
          kind: 'resize',
          id,
          axis: (resize[1] as 'x' | 'y' | undefined) ?? 'both',
          startX: event.clientX,
          startY: event.clientY,
          width: node.width,
          height: node.height,
        };
      } else {
        const point = toWorld(event.clientX, event.clientY);
        const side = handle.dataset.handle as CanvasSide;
        interaction.current = { kind: 'connect', from: id, side, x: point.x, y: point.y };
        setLink({ from: id, side, ...point });
      }
    } else if (pressed && event.button === 0) {
      const id = pressed;
      // a drag on a card moves it, it never selects the words on the card or on a group under it
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      const next = new Set(event.shiftKey ? selected : selected.has(id) ? selected : []);
      if (event.shiftKey && next.has(id)) next.delete(id);
      else next.add(id);
      setSelected(next);
      setSelectedEdge(null);
      if (editable) {
        // moving a group moves the cards inside it
        const moving = new Set(next);
        for (const node of data.nodes) {
          if (node.type !== 'group' || !next.has(node.id)) continue;
          for (const inner of data.nodes) {
            if (
              inner.x >= node.x &&
              inner.y >= node.y &&
              inner.x + inner.width <= node.x + node.width &&
              inner.y + inner.height <= node.y + node.height
            )
              moving.add(inner.id);
          }
        }
        interaction.current = {
          kind: 'move',
          startX: event.clientX,
          startY: event.clientY,
          origins: new Map(
            data.nodes
              .filter((node) => moving.has(node.id))
              .map((node) => [node.id, { x: node.x, y: node.y }]),
          ),
          moved: false,
        };
      }
    } else {
      if (!event.shiftKey) setSelected(new Set());
      setSelectedEdge(null);
      setEditing(null);
      interaction.current = { kind: 'pan', startX: event.clientX, startY: event.clientY, origin: view };
    }
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (fingers.current.has(event.pointerId))
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = interaction.current;
    if (!current) return;
    if (current.kind === 'pinch') {
      if (fingers.current.size < 2) return;
      const now = pinched();
      const zoom = clampZoom((current.origin.zoom * now.distance) / current.distance);
      setView({
        zoom,
        x: now.x - ((current.x - current.origin.x) / current.origin.zoom) * zoom,
        y: now.y - ((current.y - current.origin.y) / current.origin.zoom) * zoom,
      });
      return;
    }
    if (current.kind === 'draw') {
      // a stylus moves more often than the screen is drawn, all of its steps are in the event
      const steps = event.nativeEvent.getCoalescedEvents?.() ?? [];
      let added = false;
      for (const step of steps.length ? steps : [event.nativeEvent]) {
        const point = toWorld(step.clientX, step.clientY);
        const last = current.points.length;
        // points closer than a pixel add nothing but weight
        if (
          Math.hypot(point.x - current.points[last - 2]!, point.y - current.points[last - 1]!) * view.zoom <
          1.5
        )
          continue;
        current.points.push(point.x, point.y);
        current.pressure?.push(penForce(step.pressure));
        added = true;
      }
      if (added) setDraft(inkStroke([...current.points], current.pressure ? [...current.pressure] : null));
      return;
    }
    if (current.kind === 'erase') {
      const point = toWorld(event.clientX, event.clientY);
      eraseAt(point.x, point.y);
      return;
    }
    if (current.kind === 'pan') {
      setView({
        ...current.origin,
        x: current.origin.x + event.clientX - current.startX,
        y: current.origin.y + event.clientY - current.startY,
      });
    } else if (current.kind === 'move') {
      const dx = (event.clientX - current.startX) / view.zoom;
      const dy = (event.clientY - current.startY) / view.zoom;
      if (!current.moved && Math.hypot(dx, dy) < 3) return;
      if (!current.moved) remember();
      current.moved = true;
      const nodes = dataRef.current.nodes.map((node) => {
        const origin = current.origins.get(node.id);
        return origin ? { ...node, x: Math.round(origin.x + dx), y: Math.round(origin.y + dy) } : node;
      });
      setData({ ...dataRef.current, nodes });
    } else if (current.kind === 'resize') {
      const dx = current.axis === 'y' ? 0 : event.clientX - current.startX;
      const dy = current.axis === 'x' ? 0 : event.clientY - current.startY;
      const width = Math.max(60, Math.round(current.width + dx / view.zoom));
      const height = Math.max(40, Math.round(current.height + dy / view.zoom));
      setData({
        ...dataRef.current,
        nodes: dataRef.current.nodes.map((node) =>
          node.id === current.id ? { ...node, width, height } : node,
        ),
      });
    } else if (current.kind === 'connect') {
      setLink({ from: current.from, side: current.side, ...toWorld(event.clientX, event.clientY) });
    }
  };

  const onPointerUp = (event: React.PointerEvent) => {
    fingers.current.delete(event.pointerId);
    const current = interaction.current;
    interaction.current = null;
    if (!current) return;
    if (current.kind === 'draw') {
      setDraft(null);
      finishStroke(current.points, current.pressure);
      return;
    }
    if (current.kind === 'erase') {
      if (current.removed) commit(dataRef.current, false);
      else forget();
      return;
    }
    if (current.kind === 'move' && current.moved) commit(dataRef.current, false);
    else if (current.kind === 'resize') {
      const resized = dataRef.current.nodes.find((node) => node.id === current.id);
      if (
        resized?.type === 'drawing' &&
        (resized.width !== current.width || resized.height !== current.height)
      ) {
        const sx = resized.width / current.width;
        const sy = resized.height / current.height;
        const strokes = resized.strokes.map((stroke) => ({
          ...stroke,
          points: stroke.points.map((value, index) => (index % 2 === 0 ? value * sx : value * sy)),
        }));
        dataRef.current = {
          ...dataRef.current,
          nodes: dataRef.current.nodes.map((node) =>
            node.id === resized.id ? { ...resized, strokes } : node,
          ),
        };
      }
      remember({
        ...dataRef.current,
        nodes: dataRef.current.nodes.map((node) =>
          node.id === current.id ? { ...node, width: current.width, height: current.height } : node,
        ),
      });
      commit(dataRef.current, false);
    } else if (current.kind === 'connect') {
      setLink(null);
      const point = toWorld(event.clientX, event.clientY);
      // let go on one of a card's dots, the line joins that dot. anywhere else on a card, the side nearest
      // the pointer
      const dot = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.canvas-handle[data-node]');
      const onDot =
        dot && dot.dataset.node !== current.from
          ? data.nodes.find((n) => n.id === dot.dataset.node)
          : undefined;
      const target =
        onDot ??
        [...data.nodes]
          .reverse()
          .find(
            (node) =>
              node.id !== current.from &&
              node.type !== 'group' &&
              point.x >= node.x &&
              point.x <= node.x + node.width &&
              point.y >= node.y &&
              point.y <= node.y + node.height,
          );
      if (target) {
        const edge: CanvasEdge = {
          id: newNodeId(),
          fromNode: current.from,
          toNode: target.id,
          fromSide: current.side,
          toSide: onDot ? (dot!.dataset.handle as CanvasSide) : facing(target, point.x, point.y),
        };
        commit({ ...data, edges: [...data.edges, edge] });
      } else {
        // dropping in empty space makes a new card joined to this one
        const card = {
          type: 'text' as const,
          text: '',
          x: Math.round(point.x - 125),
          y: Math.round(point.y - 30),
          width: 250,
          height: 60,
        };
        const id = newNodeId();
        const node = { ...card, id } as CanvasNode;
        commit({
          ...data,
          nodes: [...data.nodes, node],
          edges: [
            ...data.edges,
            {
              id: `${id}e`,
              fromNode: current.from,
              toNode: id,
              fromSide: current.side,
              toSide: facing(
                node,
                anchor(
                  data.nodes.find((n) => n.id === current.from)!,
                  current.side,
                ).x,
                anchor(
                  data.nodes.find((n) => n.id === current.from)!,
                  current.side,
                ).y,
              ),
            },
          ],
        });
        setSelected(new Set([id]));
        setEditing(id);
      }
    }
  };

  const onDoubleClick = (event: React.MouseEvent) => {
    // two quick dots of the pen are dots, not a new card
    if (tool !== 'select') return;
    // the canvas captures the pointer while a card is pressed, so the double click arrives on the canvas itself.
    // what was under the pointer says which card it was meant for
    const target = (document.elementFromPoint(event.clientX, event.clientY) ?? event.target) as HTMLElement;
    if (!rootRef.current?.contains(target) || inOpenPage(target)) return;
    const card = cardAt(rootRef.current, target);
    if (card) {
      const node = data.nodes.find((item) => item.id === card);
      if (node?.type === 'link') openExternal(node.url);
      else if (node?.type === 'file') show(node);
      else if (!editable) return;
      else if (node?.type === 'text') setEditing(node.id);
      else if (node?.type === 'page') writeOnPage(node, { x: event.clientX, y: event.clientY });
      else if (node?.type === 'group') nameGroup(node);
      return;
    }
    if (!editable || target.closest('.canvas-toolbar')) return;
    addCardAt(toWorld(event.clientX, event.clientY));
  };

  const addCardAt = (point: { x: number; y: number }) =>
    addNode(
      {
        type: 'text',
        text: '',
        x: Math.round(point.x - 125),
        y: Math.round(point.y - 30),
        width: 250,
        height: 60,
      } as Omit<CanvasNode, 'id'>,
      true,
    );
  const addGroupAt = (point: { x: number; y: number }) =>
    addNode({
      type: 'group',
      label: t('canvas.group'),
      x: Math.round(point.x),
      y: Math.round(point.y),
      width: 400,
      height: 300,
    } as Omit<CanvasNode, 'id'>);

  // the menu is for what is under the pointer. a card that was not picked becomes the picked one, so what the menu
  // does is seen on it
  const onContextMenu = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (isMobile || event.defaultPrevented || !rootRef.current?.contains(target)) return;
    if (target.closest('.canvas-toolbar, textarea, input')) return;
    const point = toWorld(event.clientX, event.clientY);
    const card = cardAt(rootRef.current, target);
    const node = data.nodes.find((item) => item.id === card);
    const edge = data.edges.find(
      (item) => item.id === target.closest<SVGElement>('[data-edge]')?.dataset.edge,
    );
    if (node) {
      const picked = selected.has(node.id) ? selected : new Set([node.id]);
      setSelected(picked);
      setSelectedEdge(null);
      showContextMenu(
        event,
        t('canvas.cardOptions'),
        cardEntries(node, picked.size > 1, editable, {
          write: () => {
            if (node.type === 'group') nameGroup(node);
            else if (node.type === 'page') writeOnPage(node);
            else setEditing(node.id);
          },
          show: () => node.type === 'file' && show(node),
          writes: node.type !== 'page' || canWriteOnCanvas(getState(), node.pageId),
          colour: (color) => colourNodes(picked, color),
          duplicate: () => {
            const copy = copyCards(data, picked, newNodeId);
            commit(copy.data);
            setSelected(copy.copied);
          },
          remove: () => removeNodes(picked),
        }),
      );
    } else if (edge && editable) {
      setSelected(new Set());
      setSelectedEdge(edge.id);
      showContextMenu(
        event,
        t('canvas.cardOptions'),
        lineEntries(edge.color, {
          write: () => nameEdge(edge),
          colour: (color) => colourEdge(edge.id, color),
          remove: () => removeEdge(edge.id),
        }),
      );
    } else {
      setSelected(new Set());
      setSelectedEdge(null);
      const from = pointerPlace(event);
      showContextMenu(
        event,
        t('canvas.canvasTools'),
        canvasEntries(editable, handwriting, data.nodes.length === 0, {
          card: () => addCardAt(point),
          files: () => pickFor(point),
          page: () => setPageAnchor({ from, at: { x: Math.round(point.x), y: Math.round(point.y) } }),
          group: () => addGroupAt(point),
          pickAll: () => setSelected(new Set(data.nodes.map((item) => item.id))),
          fit,
          saveImage: () => void saveImage(),
        }),
      );
    }
  };

  // files let go over the canvas become cards there. over a page being written in they go on that page
  const takesDrop = (event: React.DragEvent) =>
    editable &&
    !event.defaultPrevented &&
    carriesFiles(event.dataTransfer) &&
    !!rootRef.current?.contains(event.target as Element);
  const onDragOver = (event: React.DragEvent) => {
    if (!takesDrop(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: React.DragEvent) => {
    if (!takesDrop(event)) return;
    event.preventDefault();
    // a canvas shown inside a page keeps them to itself
    event.stopPropagation();
    const at = toWorld(event.clientX, event.clientY);
    rootRef.current?.focus({ preventScroll: true });
    void droppedFiles(event.dataTransfer, pageId).then((files) => addFiles(files, at));
  };
  const onPaste = (event: React.ClipboardEvent) => {
    const target = event.target as HTMLElement;
    if (!editable || !rootRef.current?.contains(target)) return;
    if (target.closest('input, textarea') || inOpenPage(target)) return;
    const pasted = pastedFiles(event.clipboardData, pageId);
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    void pasted.then((files) => addFiles(files));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!rootRef.current?.contains(target)) return;
    if (editing) {
      // a page has its own uses for escape first, such as closing a list
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      stopWriting();
      return;
    }
    if (target.closest('input, textarea') || inOpenPage(target)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod && editable && !event.altKey) {
      const key = event.key.toLowerCase();
      const chosen: Tool | null =
        key === 'v'
          ? 'select'
          : key === 'p'
            ? 'pen'
            : key === 'h'
              ? 'highlighter'
              : key === 'e'
                ? 'eraser'
                : null;
      if (chosen) {
        event.preventDefault();
        chooseTool(chosen);
        return;
      }
      if (event.key === 'Escape' && tool !== 'select') {
        chooseTool('select');
        return;
      }
    }
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redo();
    } else if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelected(new Set(data.nodes.map((node) => node.id)));
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && editable) {
      event.preventDefault();
      removeSelection();
    } else if (event.key === 'Escape') {
      setSelected(new Set());
      setSelectedEdge(null);
    } else if (event.key === 'Enter' && selected.size === 1) {
      const node = data.nodes.find((item) => selected.has(item.id));
      if (node?.type !== 'file' && !(editable && (node?.type === 'text' || node?.type === 'page'))) return;
      event.preventDefault();
      if (node.type === 'file') show(node);
      else if (node.type === 'page') writeOnPage(node);
      else setEditing(node.id);
    } else if (event.key.startsWith('Arrow') && selected.size > 0 && editable) {
      event.preventDefault();
      const step = event.shiftKey ? 50 : 10;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      commit({
        ...data,
        nodes: data.nodes.map((node) =>
          selected.has(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node,
        ),
      });
    }
  };

  const byId = useMemo(() => new Map(data.nodes.map((node) => [node.id, node])), [data.nodes]);
  const ordered = useMemo(
    () => [
      ...data.nodes.filter((node) => node.type === 'group'),
      ...data.nodes.filter((node) => node.type !== 'group'),
    ],
    [data.nodes],
  );
  const selectedNodes = data.nodes.filter((node) => selected.has(node.id));

  return (
    <div
      ref={rootRef}
      className={`canvas-view tool-${tool}${handwriting ? ` paper-${paper}` : ''}${link ? ' is-connecting' : ''}${capturing ? ' is-capturing' : ''}`}
      tabIndex={0}
      role="application"
      aria-label={t(handwriting ? 'canvas.handwritingAria' : 'canvas.canvasAria')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPaste={onPaste}
      style={
        {
          '--grid-size': `${24 * view.zoom}px`,
          '--grid-x': `${view.x}px`,
          '--grid-y': `${view.y}px`,
        } as React.CSSProperties
      }
    >
      <div
        className="canvas-world"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        <svg className="canvas-edges" width="1" height="1" aria-hidden="true">
          {draft && <InkStroke stroke={draft} />}
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>
          {data.edges.map((edge) => {
            const from = byId.get(edge.fromNode);
            const to = byId.get(edge.toNode);
            if (!from || !to) return null;
            const toCenter = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
            const fromSide = edge.fromSide ?? facing(from, toCenter.x, toCenter.y);
            const start = anchor(from, fromSide);
            const toSide = edge.toSide ?? facing(to, start.x, start.y);
            const finish = anchor(to, toSide);
            const path = edgePath(start, fromSide, finish, toSide);
            const mid = { x: (start.x + finish.x) / 2, y: (start.y + finish.y) / 2 };
            return (
              <g
                key={edge.id}
                className={`canvas-edge${selectedEdge === edge.id ? ' is-selected' : ''}${edge.color ? ` canvas-color-${edge.color}` : ''}`}
                style={colorStyle(edge.color)}
              >
                <path
                  d={path}
                  className="canvas-edge-hit"
                  data-edge={edge.id}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelectedEdge(edge.id);
                    setSelected(new Set());
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    if (editable) nameEdge(edge);
                  }}
                />
                <path
                  d={path}
                  className="canvas-edge-line"
                  markerEnd={edge.toEnd === 'none' ? undefined : `url(#${arrowId})`}
                  markerStart={edge.fromEnd === 'arrow' ? `url(#${arrowId})` : undefined}
                />
                {edge.label && (
                  <text
                    x={mid.x}
                    y={mid.y}
                    className="canvas-edge-label"
                    textAnchor="middle"
                    dominantBaseline="middle"
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {link && byId.get(link.from) && (
            <path
              d={edgePath(anchor(byId.get(link.from)!, link.side), link.side, link, null)}
              className="canvas-edge-line is-drafting"
            />
          )}
        </svg>
        {ordered.map((node) => (
          <CanvasCard
            key={node.id}
            node={node}
            selected={selected.has(node.id)}
            editing={editing === node.id}
            editable={editable}
            readable={capturing || view.zoom >= READABLE_ZOOM}
            writeAt={writeAt}
            onDone={stopWriting}
            onFit={(height) => growNode(node.id, height, true)}
            onGrow={(height) => {
              // grows as the text does, saved together with the text when writing ends
              if (node.height < height) growNode(node.id, height);
            }}
            onText={(text) => {
              updateNode(node.id, { text } as Partial<CanvasNode>);
              stopWriting();
            }}
          />
        ))}
      </div>

      <div className="canvas-toolbar" role="toolbar" aria-label={t('canvas.canvasTools')}>
        {editable && (
          <>
            {(
              [
                ['select', MousePointer2, t('canvas.toolSelect')],
                ['pen', Pencil, t('canvas.toolPen')],
                ['highlighter', Highlighter, t('canvas.toolHighlighter')],
                ['eraser', Eraser, t('canvas.toolEraser')],
              ] as const
            ).map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                className={`icon-button${tool === value ? ' is-tool' : ''}`}
                title={label}
                aria-label={label}
                aria-pressed={tool === value}
                onClick={() => chooseTool(value)}
              >
                <Icon size={16} />
              </button>
            ))}
            {(tool === 'pen' || tool === 'highlighter') && (
              <>
                <span className="toolbar-divider" />
                {[undefined, ...CANVAS_COLORS].map((color) => (
                  <button
                    key={color ?? 'ink'}
                    type="button"
                    className={`canvas-swatch ink-swatch${ink.color === color ? ' is-active' : ''}`}
                    style={{ '--card-color': inkColor(color) } as React.CSSProperties}
                    aria-label={color ? t('canvas.inkColour', { color }) : t('canvas.inkDefault')}
                    onClick={() => setInk((current) => ({ ...current, color }))}
                  />
                ))}
                {INK_WIDTHS.map((width) => (
                  <button
                    key={width}
                    type="button"
                    className={`icon-button ink-width${ink.width === width ? ' is-tool' : ''}`}
                    aria-label={t('canvas.lineWidth', { width })}
                    onClick={() => setInk((current) => ({ ...current, width }))}
                  >
                    <span style={{ width: width + 4, height: width + 4 }} />
                  </button>
                ))}
              </>
            )}
            <span className="toolbar-divider" />
            <button
              type="button"
              className="icon-button"
              title={t('canvas.addACard')}
              aria-label={t('canvas.addACard')}
              onClick={() => {
                addNode(
                  { type: 'text', text: '', ...freeSpot(250, 60), width: 250, height: 60 } as Omit<
                    CanvasNode,
                    'id'
                  >,
                  true,
                );
              }}
            >
              <StickyNote size={16} />
            </button>
            <button
              type="button"
              className="icon-button"
              title={t('files.addFiles')}
              aria-label={t('files.addFiles')}
              onClick={() => pickFor()}
            >
              <Paperclip size={16} />
            </button>
            {handwriting ? (
              <button
                type="button"
                className="icon-button"
                title={t('canvas.paper', { paper: t(`canvas.papers.${paper}`) })}
                aria-label={t('canvas.paper', { paper: t(`canvas.papers.${paper}`) })}
                onClick={() =>
                  commit({
                    ...data,
                    paper: CANVAS_PAPERS[(CANVAS_PAPERS.indexOf(paper) + 1) % CANVAS_PAPERS.length]!,
                  })
                }
              >
                <Grid3x3 size={16} />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="icon-button"
                  title={t('canvas.addAPage')}
                  aria-label={t('canvas.addAPage')}
                  onClick={(event) => setPageAnchor({ from: event.currentTarget })}
                >
                  <FileText size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title={t('canvas.addAGroup')}
                  aria-label={t('canvas.addAGroup')}
                  onClick={() => {
                    const point = center();
                    addGroupAt({ x: point.x - 200, y: point.y - 150 });
                  }}
                >
                  <Group size={16} />
                </button>
              </>
            )}
            <span className="toolbar-divider" />
            <button
              type="button"
              className="icon-button"
              title={t('toasts.undo')}
              aria-label={t('toasts.undo')}
              onClick={undo}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              className="icon-button"
              title={t('canvas.redo')}
              aria-label={t('canvas.redo')}
              onClick={redo}
            >
              <Redo2 size={16} />
            </button>
            <span className="toolbar-divider" />
          </>
        )}
        <ZoomTools zoom={view.zoom} onZoom={zoomAt} onFit={fit} onSaveImage={() => void saveImage()} />
        {editable && (selectedNodes.length > 0 || selectedEdge) && (
          <>
            <span className="toolbar-divider" />
            {[undefined, ...CANVAS_COLORS].map((color) => (
              <button
                key={color ?? 'none'}
                type="button"
                className={`canvas-swatch${color ? ` canvas-color-${color}` : ''}`}
                aria-label={color ? t('canvas.colour', { color }) : t('canvas.noColour')}
                onClick={() =>
                  selectedEdge ? colourEdge(selectedEdge, color) : colourNodes(selected, color)
                }
              />
            ))}
            <button
              type="button"
              className="icon-button"
              title={t('common.delete')}
              aria-label={t('canvas.deleteSelection')}
              onClick={removeSelection}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}
      </div>
      {data.nodes.length === 0 && (
        <p className="canvas-empty muted">{t(handwriting ? 'canvas.handwritingHint' : 'canvas.emptyHint')}</p>
      )}
      {pageAnchor && (
        <PagePicker
          anchor={pageAnchor.from}
          exclude={pageId}
          onClose={() => setPageAnchor(null)}
          onPick={(id) => {
            addNode({
              type: 'page',
              pageId: id,
              ...(pageAnchor.at ?? freeSpot(460, 340)),
              width: 460,
              height: 340,
            } as Omit<CanvasNode, 'id'>);
            setPageAnchor(null);
          }}
        />
      )}
    </div>
  );
}

// the area lines cover
function inkBox(strokes: CanvasStroke[]) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { points } of strokes)
    for (let i = 0; i < points.length; i += 2) {
      box.left = Math.min(box.left, points[i]!);
      box.right = Math.max(box.right, points[i]!);
      box.top = Math.min(box.top, points[i + 1]!);
      box.bottom = Math.max(box.bottom, points[i + 1]!);
    }
  return box;
}

function CanvasCard({
  node,
  selected,
  editing,
  editable,
  readable,
  writeAt,
  onDone,
  onText,
  onGrow,
  onFit,
}: {
  node: CanvasNode;
  selected: boolean;
  editing: boolean;
  editable: boolean;
  readable: boolean;
  writeAt: RefObject<{ x: number; y: number } | null>;
  onDone: () => void;
  onText: (text: string) => void;
  onGrow: (height: number) => void;
  onFit: (height: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(editing);
  // written text shows headings larger than it was typed, so a card just written gets taller if it needs to.
  // cards are never resized just by being opened
  useLayoutEffect(() => {
    const finished = wasEditing.current && !editing;
    wasEditing.current = editing;
    if (!finished || node.type !== 'text') return;
    const text = ref.current?.querySelector<HTMLElement>('.canvas-text');
    if (text && text.scrollHeight > text.clientHeight + 1) onFit(Math.ceil(text.scrollHeight + 3));
  });
  const color =
    node.color && !node.color.startsWith('#')
      ? ` canvas-color-${node.color}`
      : node.color
        ? ' has-color'
        : '';
  return (
    <div
      ref={ref}
      className={`canvas-node canvas-${node.type}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${color}`}
      data-node={node.id}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height, ...colorStyle(node.color) }}
    >
      {node.type === 'group' && <span className="canvas-group-label">{node.label ?? ''}</span>}
      {node.type === 'text' &&
        (editing ? (
          <TextEditor text={node.text} onDone={onText} onGrow={onGrow} />
        ) : (
          <TextCard text={node.text} />
        ))}
      {node.type === 'page' && (
        <CanvasPageCard
          pageId={node.pageId}
          readable={readable}
          editable={editable}
          editing={editing}
          startAt={writeAt}
          onDone={onDone}
        />
      )}
      {node.type === 'drawing' && <DrawingCard node={node} />}
      {node.type === 'file' && <FileCard path={node.file} />}
      {node.type === 'link' && (
        <div className="canvas-link">
          <strong>{safeHost(node.url)}</strong>
          <span className="muted small">{node.url}</span>
        </div>
      )}
      {editable && node.type !== 'group' && node.type !== 'drawing' && (
        <>
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <span
              key={side}
              className={`canvas-handle canvas-handle-${side}`}
              data-handle={side}
              data-node={node.id}
            />
          ))}
        </>
      )}
      {editable && (
        // the right and bottom edges stretch a card one way, the corner both, without selecting it first
        <>
          <span className="canvas-resize-edge is-x" data-handle="resize-x" data-node={node.id} />
          <span className="canvas-resize-edge is-y" data-handle="resize-y" data-node={node.id} />
          <span className="canvas-resize" data-handle="resize" data-node={node.id} />
        </>
      )}
    </div>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function TextEditor({
  text,
  onDone,
  onGrow,
}: {
  text: string;
  onDone: (text: string) => void;
  onGrow: (height: number) => void;
}) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  // text that no longer fits makes the card taller, in canvas units since the view may be zoomed
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area || area.scrollHeight <= area.clientHeight + 1) return;
    onGrow(Math.ceil(area.scrollHeight + 3));
  });
  return (
    <textarea
      ref={ref}
      className="canvas-textarea"
      // arabic or hebrew reads from the right, like the card once it is done
      dir="auto"
      autoFocus
      // carries on where the text ends rather than in front of it
      onFocus={(event) => event.currentTarget.setSelectionRange(value.length, value.length)}
      aria-label={t('canvas.cardText')}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onDone(value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
          event.preventDefault();
          onDone(value);
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  );
}

// a picture is itself, any other file its kind and its name. a double click shows it
function FileCard({ path }: { path: string }) {
  const url = useFileUrl(isImagePath(path) ? path : null);
  const [broken, setBroken] = useState(false);
  const name = fileName(path);
  if (url && !broken)
    return (
      <img className="canvas-image" src={url} alt={name} draggable={false} onError={() => setBroken(true)} />
    );
  return (
    <div className="canvas-file-label">
      <FileIcon path={path} size={20} strokeWidth={1.75} />
      <span className="canvas-file-name">{name}</span>
    </div>
  );
}
