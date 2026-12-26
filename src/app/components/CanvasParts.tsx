// pieces a canvas and a mind map both show
import { ImageDown, Maximize, Minus, Plus } from 'lucide-react';
import { memo, useState } from 'react';
import { inkColor, strokeShape } from '../../core/canvas';
import type { CanvasNode, CanvasStroke } from '../../core/canvas';
import { displayTitle } from '../../core/model';
import type { PageId } from '../../core/model';
import { findPagesByTitle } from '../../core/search';
import { getState } from '../workspace';
import { Popover } from './Popover';
import { t } from '../i18n';

export function ZoomTools({
  zoom,
  onZoom,
  onFit,
  onSaveImage,
}: {
  zoom: number;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onSaveImage: () => void;
}) {
  return (
    <>
      <button
        type="button"
        className="icon-button"
        title={t('canvas.zoomOut')}
        aria-label={t('canvas.zoomOut')}
        onClick={() => onZoom(1 / 1.25)}
      >
        <Minus size={16} />
      </button>
      <span className="canvas-zoom">{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        className="icon-button"
        title={t('canvas.zoomIn')}
        aria-label={t('canvas.zoomIn')}
        onClick={() => onZoom(1.25)}
      >
        <Plus size={16} />
      </button>
      <button
        type="button"
        className="icon-button"
        title={t('canvas.fitEverythingInView')}
        aria-label={t('canvas.fitEverythingInView')}
        onClick={onFit}
      >
        <Maximize size={16} />
      </button>
      <button
        type="button"
        className="icon-button"
        title={t('canvas.saveImage')}
        aria-label={t('canvas.saveImage')}
        onClick={onSaveImage}
      >
        <ImageDown size={16} />
      </button>
    </>
  );
}

export function PagePicker({
  anchor: element,
  exclude,
  onClose,
  onPick,
}: {
  anchor: HTMLElement | DOMRect;
  exclude: PageId;
  onClose: () => void;
  onPick: (id: PageId) => void;
}) {
  const [query, setQuery] = useState('');
  const pages = findPagesByTitle(getState(), query, 10).filter((page) => page.id !== exclude);
  return (
    <Popover anchor={element} onClose={onClose} label={t('canvas.addAPage')} className="option-picker">
      <input
        className="text-input small"
        data-autofocus
        placeholder={t('dialogs.move.placeholder')}
        aria-label={t('dialogs.move.placeholder')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && pages[0]) onPick(pages[0].id);
        }}
      />
      <ul className="option-list">
        {pages.map((page) => (
          <li key={page.id}>
            <button type="button" className="option-row" onClick={() => onPick(page.id)}>
              {displayTitle(page)}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

// card text is markdown, headings and lists are shown lightly styled. each line reads from the right when
// it starts in arabic or hebrew
export function TextCard({ text }: { text: string }) {
  if (!text.trim()) return <span className="canvas-placeholder">{t('canvas.emptyCard')}</span>;
  return (
    <div className="canvas-text">
      {text.split('\n').map((line, index) => {
        const heading = /^(#{1,3})\s+(.*)$/.exec(line);
        if (heading)
          return (
            <p key={index} dir="auto" className={`canvas-h${heading[1]!.length}`}>
              {heading[2]}
            </p>
          );
        const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
        if (bullet)
          return (
            <p key={index} dir="auto" className="canvas-bullet">
              • {bullet[1]}
            </p>
          );
        return (
          <p key={index} dir="auto">
            {line || ' '}
          </p>
        );
      })}
    </div>
  );
}

export function InkStroke({ stroke }: { stroke: CanvasStroke }) {
  const { path, width, filled } = strokeShape(stroke);
  const color = inkColor(stroke.color);
  return (
    <path
      d={path}
      fill={filled ? color : 'none'}
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={stroke.highlighter ? 0.35 : 1}
    />
  );
}

// kept as drawn until its own lines change, a page of handwriting has many of them
export const DrawingCard = memo(function DrawingCard({
  node,
}: {
  node: Extract<CanvasNode, { type: 'drawing' }>;
}) {
  return (
    <svg
      className="canvas-drawing"
      width={node.width}
      height={node.height}
      viewBox={`0 0 ${node.width} ${node.height}`}
      aria-label={t('canvas.drawing')}
    >
      {node.strokes.map((stroke, index) => (
        <InkStroke key={index} stroke={stroke} />
      ))}
    </svg>
  );
});
