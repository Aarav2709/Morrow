import {
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  FileText,
  ListPlus,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CANVAS_COLORS } from '../../core/canvas';
import type { CanvasData, CanvasNode } from '../../core/canvas';
import {
  addTopic,
  branchOf,
  childrenIn,
  colorBranch,
  hiddenTopics,
  isCollapsed,
  layoutMindMap,
  mindTree,
  moveBranch,
  nudgeTopic,
  removeBranch,
  toggleBranch,
  topicTowards,
} from '../../core/mindmap';
import type { MindDrop, MindSide } from '../../core/mindmap';
import { displayTitle } from '../../core/model';
import type { PageId } from '../../core/model';
import { openExternal } from '../platform/desktop';
import { newId } from '../platform/files';
import { openPage } from '../router';
import { useWorkspace } from '../workspace';
import { PagePicker, TextCard, ZoomTools } from './CanvasParts';
import { anchor, colorStyle, edgePath } from './canvasShapes';
import { useCanvasData, useCanvasPicture, useCanvasViewport } from './canvasState';
import type { Viewport } from './canvasState';
import type { CanvasProps } from './CanvasView';
import { Emoji } from './Emoji';
import { t } from '../i18n';

type Interaction =
  | { kind: 'pan'; startX: number; startY: number; origin: Viewport }
  | { kind: 'topic'; id: string; startX: number; startY: number; moved: boolean; drop: MindDrop | null };

type Sizes = Map<string, { width: number; height: number }>;

const topicId = () => newId().replace(/-/g, '').slice(0, 16);

// topics that set themselves out around a middle one. it is a canvas underneath, with an arrow from each
// topic to the ones under it, so its file opens as a canvas in other apps
export function MindMapView({ pageId, doc, editable, embedded = false }: CanvasProps) {
  const interaction = useRef<Interaction | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { data, dataRef, pending, forget, commit, undo, redo } = useCanvasData(pageId, doc, interaction);
  // how large each topic turned out on screen, which its text and font decide
  const [sizes, setSizes] = useState<Sizes>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; fresh: boolean } | null>(null);
  const [pageAnchor, setPageAnchor] = useState<HTMLElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; drop: MindDrop | null } | null>(
    null,
  );
  const title = displayTitle(useWorkspace().pages[pageId]);

  const tree = useMemo(() => mindTree(data), [data]);
  const shown = useMemo<CanvasData>(() => {
    const hidden = hiddenTopics(data, tree);
    const laid = layoutMindMap(data, sizes, hidden);
    return {
      ...laid,
      nodes: laid.nodes.filter((node) => !hidden.has(node.id)),
      edges: laid.edges.filter((edge) => !hidden.has(edge.fromNode) && !hidden.has(edge.toNode)),
    };
  }, [data, tree, sizes]);
  const byId = useMemo(() => new Map(shown.nodes.map((node) => [node.id, node])), [shown]);
  const main = tree.roots[0] ?? null;

  const viewport = useCanvasViewport(rootRef, shown, embedded);
  const { view, setView, toWorld, fit, zoomAt } = viewport;
  const { capturing, saveImage } = useCanvasPicture({
    pageId,
    rootRef,
    // the middle topic shows the title of the page while it has no words of its own
    data: {
      ...shown,
      nodes: shown.nodes.map((node) =>
        node.id === main && node.type === 'text' && !node.text.trim() ? { ...node, text: title } : node,
      ),
    },
    embedded,
    viewport,
    clear: () => {
      setSelected(null);
      setEditing(null);
    },
  });

  // the file gets every topic in its place too, those folded away as well, for apps that show it as a canvas
  const change = (next: CanvasData, record = true) => {
    if (next !== dataRef.current) commit(layoutMindMap(next, sizes), record);
  };

  // topics are measured as they are drawn. their new sizes are saved along with a change about to be saved,
  // never by themselves: opening a map leaves its file alone
  const known = useRef<Sizes>(sizes);
  const measured = useRef<(entries: ResizeObserverEntry[]) => void>(() => undefined);
  // set before anything is painted, the first sizes come in right after that
  useLayoutEffect(() => {
    measured.current = (entries) => {
      const next: Sizes = new Map(known.current);
      let changed = false;
      for (const { target } of entries) {
        const element = target as HTMLElement;
        const id = element.dataset.topic;
        const size = { width: element.offsetWidth, height: element.offsetHeight };
        const was = id && next.get(id);
        if (!id || !size.width || (was && was.width === size.width && was.height === size.height)) continue;
        next.set(id, size);
        changed = true;
      }
      if (!changed) return;
      known.current = next;
      setSizes(next);
      if (pending.current) commit(layoutMindMap(pending.current, next), false);
    };
  });
  const observer = useRef<{ watch: ResizeObserver; seen: WeakSet<Element> } | null>(null);
  useLayoutEffect(() => {
    observer.current ??= {
      watch: new ResizeObserver((entries) => measured.current(entries)),
      seen: new WeakSet(),
    };
    const { watch, seen } = observer.current;
    for (const element of rootRef.current?.querySelectorAll('[data-topic]') ?? [])
      if (!seen.has(element)) {
        seen.add(element);
        watch.observe(element);
      }
  });
  useEffect(
    () => () => {
      observer.current?.watch.disconnect();
      observer.current = null;
    },
    [],
  );

  // fitted into view once the topics have been measured
  const fitted = useRef<PageId | null>(null);
  useEffect(() => {
    if (fitted.current === pageId || sizes.size === 0) return;
    fitted.current = pageId;
    fit();
  });

  // a topic picked with the keys or just made is brought into view when it is outside of it
  const reveal = useRef<string | null>(null);
  useEffect(() => {
    const node = reveal.current ? byId.get(reveal.current) : undefined;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!node || !rect) return;
    reveal.current = null;
    const room = 40;
    const left = node.x * view.zoom + view.x;
    const top = node.y * view.zoom + view.y;
    const right = left + node.width * view.zoom;
    // the toolbar lies over the bottom of the map
    const bottom = top + node.height * view.zoom + 50;
    const dx = left < room ? room - left : right > rect.width - room ? rect.width - room - right : 0;
    const dy = top < room ? room - top : bottom > rect.height - room ? rect.height - room - bottom : 0;
    if (dx || dy) setView({ ...view, x: view.x + dx, y: view.y + dy });
  });

  const select = (id: string | null) => {
    reveal.current = id;
    setSelected(id);
  };

  const add = (from: CanvasData, parent: string, after?: string) => {
    const id = topicId();
    change(addTopic(from, parent, id, after ? { after } : {}));
    select(id);
    setEditing({ id, fresh: true });
  };
  const addUnder = (id = selected ?? main) => {
    if (id) add(dataRef.current, id);
  };
  // beside the middle topic there is nothing, a topic goes under it instead
  const addBeside = (id = selected ?? main) => {
    if (!id) return;
    const parent = tree.parent.get(id);
    if (parent) add(dataRef.current, parent, id);
    else addUnder(id);
  };

  const finishText = (id: string, text: string, then?: 'child') => {
    const fresh = editing?.fresh === true;
    setEditing(null);
    rootRef.current?.focus({ preventScroll: true });
    // a topic left without words was not meant to be there
    if (fresh && !text.trim()) {
      const parent = tree.parent.get(id) ?? null;
      undo();
      forget(true);
      select(parent);
      return;
    }
    const node = data.nodes.find((item) => item.id === id);
    const next: CanvasData =
      node?.type === 'text' && node.text !== text
        ? { ...data, nodes: data.nodes.map((item) => (item === node ? { ...node, text } : item)) }
        : data;
    // making a topic and writing it is one step to undo
    change(next, !fresh);
    if (!then) return;
    add(next, id);
  };

  const remove = () => {
    if (!selected) return;
    const parent = tree.parent.get(selected);
    // the last middle topic stays, a map without one has nothing to add to
    if (!parent && tree.roots.length < 2) return;
    const beside = parent ? childrenIn(tree, parent) : tree.roots;
    const at = beside.indexOf(selected);
    change(removeBranch(data, selected));
    select(beside[at + 1] ?? beside[at - 1] ?? parent ?? null);
  };

  const fold = (id: string) => {
    if (childrenIn(tree, id).length) change(toggleBranch(data, id));
    // the keys go on working on the map rather than on the button
    rootRef.current?.focus({ preventScroll: true });
  };

  const open = (node: CanvasNode) => {
    if (node.type === 'page') openPage(node.pageId);
    else if (node.type === 'link') openExternal(node.url);
    else if (editable && node.type === 'text') setEditing({ id: node.id, fresh: false });
  };

  // where a topic let go here would go: on another one under it, at its top or bottom edge before or after
  // it, and in the open on the other side of the middle one, to that side
  const dropAt = (id: string, clientX: number, clientY: number): MindDrop | null => {
    const over = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-topic]');
    const target = over && rootRef.current?.contains(over) ? over.dataset.topic! : null;
    if (target) {
      if (branchOf(tree, id).includes(target)) return null;
      const rect = over!.getBoundingClientRect();
      const part = (clientY - rect.top) / rect.height;
      if (tree.parent.has(target) && (part < 0.25 || part > 0.75))
        return { kind: part < 0.25 ? 'before' : 'after', target };
      return { kind: 'under', target };
    }
    const parent = tree.parent.get(id);
    const middle = parent && !tree.parent.has(parent) ? byId.get(parent) : undefined;
    if (!middle) return null;
    const side: MindSide = toWorld(clientX, clientY).x < middle.x + middle.width / 2 ? 'left' : 'right';
    return side === tree.side.get(id) ? null : { kind: 'under', target: middle.id, side };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as HTMLElement;
    if (target.closest('.canvas-toolbar, textarea, input, button')) return;
    rootRef.current?.focus();
    const id = target.closest<HTMLElement>('[data-topic]')?.dataset.topic;
    if (id && event.button === 0) {
      if (editing?.id === id) return;
      event.preventDefault();
      setSelected(id);
    } else setSelected(null);
    // the middle topic holds the map, dragging it moves everything
    interaction.current =
      id && editable && event.button === 0 && tree.parent.has(id)
        ? { kind: 'topic', id, startX: event.clientX, startY: event.clientY, moved: false, drop: null }
        : { kind: 'pan', startX: event.clientX, startY: event.clientY, origin: view };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const current = interaction.current;
    if (!current) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (current.kind === 'pan') {
      setView({ ...current.origin, x: current.origin.x + dx, y: current.origin.y + dy });
      return;
    }
    if (!current.moved && Math.hypot(dx, dy) < 4) return;
    current.moved = true;
    current.drop = dropAt(current.id, event.clientX, event.clientY);
    setDrag({ id: current.id, dx: dx / view.zoom, dy: dy / view.zoom, drop: current.drop });
  };

  const onPointerUp = (event: React.PointerEvent) => {
    const current = interaction.current;
    interaction.current = null;
    setDrag(null);
    if (current?.kind === 'topic' && current.drop && event.type === 'pointerup')
      change(moveBranch(data, current.id, current.drop));
  };

  const onDoubleClick = (event: React.MouseEvent) => {
    // the map captures the pointer, so what was under it says which topic was meant
    const under = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    if (!under || under.closest('.canvas-toolbar, button, textarea')) return;
    const node = byId.get(under.closest<HTMLElement>('[data-topic]')?.dataset.topic ?? '');
    if (node) open(node);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (editing || (event.target as HTMLElement).closest('input, textarea')) return;
    // on a button these keys press it or leave it
    if ((event.target as HTMLElement).closest('button') && ['Enter', ' ', 'Tab'].includes(event.key)) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const node = selected ? byId.get(selected) : undefined;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (mod && editable && (key.toLowerCase() === 'z' || key.toLowerCase() === 'y')) {
      handled();
      if (key.toLowerCase() === 'y' || event.shiftKey) redo();
      else undo();
    } else if (event.altKey && selected && editable && (key === 'ArrowUp' || key === 'ArrowDown')) {
      handled();
      change(nudgeTopic(data, selected, key === 'ArrowUp' ? -1 : 1));
      reveal.current = selected;
    } else if (mod || event.altKey) return;
    else if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      handled();
      const next = selected ? topicTowards(shown, selected, key) : main;
      if (next) select(next);
    } else if (key === 'Escape' && selected) {
      handled();
      setSelected(null);
    } else if (!node || !editable) return;
    else if (key === 'Tab' && !event.shiftKey) {
      handled();
      addUnder();
    } else if (key === 'Enter') {
      handled();
      addBeside();
    } else if (key === 'F2' || key === ' ') {
      handled();
      open(node);
    } else if (key === 'Delete' || key === 'Backspace') {
      handled();
      remove();
    }
  };

  const chosen = selected ? byId.get(selected) : undefined;
  const moving = new Set(drag ? branchOf(tree, drag.id) : []);
  const canFold =
    chosen?.type === 'text' && tree.parent.has(chosen.id) && childrenIn(tree, chosen.id).length > 0;
  const button = (
    label: string,
    Icon: typeof Plus,
    onClick: (event: React.MouseEvent<HTMLElement>) => void,
  ) => (
    <button type="button" className="icon-button" title={label} aria-label={label} onClick={onClick}>
      <Icon size={16} />
    </button>
  );

  return (
    <div
      ref={rootRef}
      className={`canvas-view mind-map tool-select${capturing ? ' is-capturing' : ''}${drag ? ' is-dragging' : ''}`}
      tabIndex={0}
      role="application"
      aria-label={t('mindMap.aria')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      <div
        className="canvas-world"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        <svg className="canvas-edges" width="1" height="1" aria-hidden="true">
          {shown.edges.map((edge) => {
            const from = byId.get(edge.fromNode);
            const to = byId.get(edge.toNode);
            if (!from || !to || moving.has(edge.toNode)) return null;
            // an arrow that is not part of a branch, such as one drawn in another app, is a dashed line
            const own = tree.edge.get(to.id) === edge;
            const side = own ? tree.side.get(to.id)! : from.x < to.x ? 'right' : 'left';
            const back = side === 'right' ? 'left' : 'right';
            return (
              <g
                key={edge.id}
                className={`canvas-edge${edge.color ? ` canvas-color-${edge.color}` : ''}`}
                style={colorStyle(edge.color)}
              >
                <path
                  d={edgePath(anchor(from, side), side, anchor(to, back), back)}
                  className={`canvas-edge-line${own ? '' : ' is-extra'}`}
                />
              </g>
            );
          })}
        </svg>
        {shown.nodes.map((node) => {
          if (node.type === 'group' || node.type === 'drawing') return null;
          const middle = !tree.parent.has(node.id);
          const side = tree.side.get(node.id) ?? 'right';
          const under = childrenIn(tree, node.id).length;
          const folded = isCollapsed(node) && under > 0;
          const drop = drag?.drop?.target === node.id ? ` is-drop-${drag.drop.kind}` : '';
          return (
            <div
              key={node.id}
              data-topic={node.id}
              className={`mind-topic${middle ? ' is-middle' : ''}${selected === node.id ? ' is-selected' : ''}${moving.has(node.id) ? ' is-moving' : ''}${drop}${node.color ? (node.color.startsWith('#') ? ' has-color' : ` canvas-color-${node.color}`) : ''}`}
              style={{
                left: node.x,
                top: node.y,
                ...(drag && moving.has(node.id)
                  ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` }
                  : {}),
                ...colorStyle(node.color),
              }}
            >
              {editing?.id === node.id && node.type === 'text' ? (
                <TopicEditor text={node.text} onDone={(text, then) => finishText(node.id, text, then)} />
              ) : (
                <TopicWords node={node} placeholder={middle ? title : t('mindMap.empty')} />
              )}
              {!editing && !drag && (
                <span className={`mind-tools is-${side}`}>
                  {under > 0 && !middle && node.type === 'text' && (editable || folded) && (
                    <button
                      type="button"
                      className={`mind-fold${folded ? ' is-folded' : ''}`}
                      title={t(folded ? 'mindMap.unfold' : 'mindMap.fold')}
                      aria-label={t(folded ? 'mindMap.unfold' : 'mindMap.fold')}
                      disabled={!editable}
                      onClick={() => fold(node.id)}
                    >
                      {folded ? branchOf(tree, node.id).length - 1 : '−'}
                    </button>
                  )}
                  {editable && (
                    <button
                      type="button"
                      className="mind-add"
                      title={t('mindMap.addUnder')}
                      aria-label={t('mindMap.addUnder')}
                      onClick={() => addUnder(node.id)}
                    >
                      <Plus size={12} />
                    </button>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <div className="canvas-toolbar" role="toolbar" aria-label={t('mindMap.tools')}>
        {editable && (
          <>
            {button(t('mindMap.addUnderKey'), CornerDownRight, () => addUnder())}
            {button(t('mindMap.addBesideKey'), ListPlus, () => addBeside())}
            {button(t('mindMap.addPage'), FileText, (event) => setPageAnchor(event.currentTarget))}
            <span className="toolbar-divider" />
            {button(t('toasts.undo'), Undo2, undo)}
            {button(t('canvas.redo'), Redo2, redo)}
            <span className="toolbar-divider" />
          </>
        )}
        <ZoomTools zoom={view.zoom} onZoom={zoomAt} onFit={fit} onSaveImage={() => void saveImage()} />
        {editable && chosen && (
          <>
            <span className="toolbar-divider" />
            {[undefined, ...CANVAS_COLORS].map((color) => (
              <button
                key={color ?? 'none'}
                type="button"
                className={`canvas-swatch${color ? ` canvas-color-${color}` : ''}`}
                aria-label={color ? t('canvas.colour', { color }) : t('canvas.noColour')}
                onClick={() => change(colorBranch(data, chosen.id, color))}
              />
            ))}
            {canFold &&
              button(
                t(isCollapsed(chosen) ? 'mindMap.unfold' : 'mindMap.fold'),
                isCollapsed(chosen) ? ChevronsUpDown : ChevronsDownUp,
                () => fold(chosen.id),
              )}
            {(tree.parent.has(chosen.id) || tree.roots.length > 1) &&
              button(t('mindMap.remove'), Trash2, remove)}
          </>
        )}
      </div>
      {editable && data.nodes.length === 1 && !editing && (
        <p className="canvas-empty mind-hint muted">{t('mindMap.hint')}</p>
      )}
      {pageAnchor && (
        <PagePicker
          anchor={pageAnchor}
          exclude={pageId}
          onClose={() => setPageAnchor(null)}
          onPick={(id) => {
            setPageAnchor(null);
            const parent = selected ?? main;
            if (!parent) return;
            const topic = topicId();
            change(addTopic(data, parent, topic, { content: { pageId: id } }));
            select(topic);
          }}
        />
      )}
    </div>
  );
}

function TopicWords({ node, placeholder }: { node: CanvasNode; placeholder: string }) {
  const { pages } = useWorkspace();
  if (node.type === 'text')
    return node.text.trim() ? (
      <TextCard text={node.text} />
    ) : (
      <div className="canvas-text mind-placeholder">{placeholder}</div>
    );
  if (node.type === 'page') {
    const page = pages[node.pageId];
    return (
      <div className="canvas-text mind-page">
        {page?.icon ? <Emoji emoji={page.icon} /> : <FileText size={14} />}
        {page ? displayTitle(page) : t('canvas.pageMissing')}
      </div>
    );
  }
  const words = node.type === 'link' ? node.url : node.type === 'file' ? node.file.split('/').pop() : '';
  return <div className="canvas-text">{words}</div>;
}

// a topic being written, as wide as its words: a copy of them under the text field gives it its size
function TopicEditor({ text, onDone }: { text: string; onDone: (text: string, then?: 'child') => void }) {
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const finish = (then?: 'child') => {
    if (done.current) return;
    done.current = true;
    onDone(value, then);
  };
  return (
    <div className="canvas-text mind-editor">
      <span aria-hidden="true">{`${value}\u200b`}</span>
      <textarea
        dir="auto"
        autoFocus
        rows={1}
        aria-label={t('mindMap.topic')}
        value={value}
        onFocus={(event) => event.currentTarget.setSelectionRange(value.length, value.length)}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => finish()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation();
          // enter that picks a word from an input method's list is not the end of the topic
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
            event.preventDefault();
            finish();
          } else if (event.key === 'Tab' && !event.shiftKey) {
            event.preventDefault();
            finish('child');
          }
        }}
      />
    </div>
  );
}
