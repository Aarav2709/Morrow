// the lines between cards, the same on a canvas and in a mind map
import type { CanvasNode, CanvasSide } from '../../core/canvas';

export function anchor(node: CanvasNode, side: CanvasSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 };
    default:
      return { x: node.x + node.width, y: node.y + node.height / 2 };
  }
}

// the side of a card that faces a point, used when an edge does not say
export function facing(node: CanvasNode, x: number, y: number): CanvasSide {
  const dx = x - (node.x + node.width / 2);
  const dy = y - (node.y + node.height / 2);
  if (Math.abs(dx) / node.width > Math.abs(dy) / node.height) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

const NORMAL: Record<CanvasSide, { x: number; y: number }> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function edgePath(
  from: { x: number; y: number },
  fromSide: CanvasSide,
  to: { x: number; y: number },
  toSide: CanvasSide | null,
): string {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const bend = Math.min(150, Math.max(30, distance / 2));
  const a = NORMAL[fromSide];
  const b = toSide ? NORMAL[toSide] : { x: 0, y: 0 };
  return `M ${from.x} ${from.y} C ${from.x + a.x * bend} ${from.y + a.y * bend}, ${to.x + b.x * bend} ${to.y + b.y * bend}, ${to.x} ${to.y}`;
}

export function colorStyle(color: string | undefined): React.CSSProperties | undefined {
  return color?.startsWith('#') ? ({ '--card-color': color } as React.CSSProperties) : undefined;
}
