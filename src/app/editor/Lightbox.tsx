// a picture shown over the whole window, the page faint behind it. arrows go through the page's pictures,
// the wheel, a pinch or the buttons zoom from half its size to twice it, a step at a time
import { ChevronLeft, ChevronRight, Download, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { downloadFile } from '../platform/attachments';
import { openExternal } from '../platform/desktop';
import { t } from '../i18n';

export interface LightboxPicture {
  src: string;
  alt: string;
  caption: string;
  fileId: string | null;
}

const MIN = 50;
const MAX = 200;
const clamp = (zoom: number) => Math.round(Math.min(MAX, Math.max(MIN, zoom)));

export function Lightbox({
  pictures,
  start,
  onClose,
}: {
  pictures: LightboxPicture[];
  start: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [zoom, setZoom] = useState(100);
  const stage = useRef<HTMLDivElement>(null);
  const picture = pictures[index];
  const many = pictures.length > 1;
  const go = (step: number) => {
    setIndex((current) => (current + step + pictures.length) % pictures.length);
    setZoom(100);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft' && many) go(-1);
      else if (event.key === 'ArrowRight' && many) go(1);
      else if (event.key === '+' || event.key === '=') setZoom((current) => clamp(current + 10));
      else if (event.key === '-') setZoom((current) => clamp(current - 10));
      else if (event.key === '0') setZoom(100);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // the wheel and a pinch on a touchpad, which arrives as the wheel with ctrl held, zoom in steps of 1%
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const step = Math.max(1, Math.round(Math.abs(event.deltaY) / (event.ctrlKey ? 2 : 8)));
      setZoom((current) => clamp(current + (event.deltaY < 0 ? step : -step)));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  if (!picture) return null;
  const save = () => {
    if (picture.fileId) void downloadFile(picture.fileId);
    else if (/^https?:\/\//i.test(picture.src)) openExternal(picture.src);
  };
  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={picture.alt || t('editor.lightbox.title')}
    >
      <div
        ref={stage}
        className="lightbox-stage"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <img
          src={picture.src}
          alt={picture.alt}
          draggable={false}
          style={{ transform: `scale(${zoom / 100})` }}
          onDoubleClick={() => setZoom((current) => (current === 100 ? 200 : 100))}
        />
        {picture.caption && <p className="lightbox-caption">{picture.caption}</p>}
      </div>
      <div className="lightbox-bar" role="toolbar" aria-label={t('editor.lightbox.title')}>
        {many && (
          <>
            <button
              type="button"
              className="icon-button"
              aria-label={t('editor.lightbox.previous')}
              title={t('editor.lightbox.previous')}
              onClick={() => go(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span className="lightbox-count">
              {index + 1} / {pictures.length}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={t('editor.lightbox.next')}
              title={t('editor.lightbox.next')}
              onClick={() => go(1)}
            >
              <ChevronRight size={18} />
            </button>
            <span className="lightbox-divider" />
          </>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={t('editor.lightbox.zoomOut')}
          title={t('editor.lightbox.zoomOut')}
          disabled={zoom <= MIN}
          onClick={() => setZoom((current) => clamp(current - 10))}
        >
          <Minus size={16} />
        </button>
        <button
          type="button"
          className="lightbox-zoom"
          title={t('editor.lightbox.actualSize')}
          onClick={() => setZoom(100)}
        >
          {zoom}%
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t('editor.lightbox.zoomIn')}
          title={t('editor.lightbox.zoomIn')}
          disabled={zoom >= MAX}
          onClick={() => setZoom((current) => clamp(current + 10))}
        >
          <Plus size={16} />
        </button>
        <span className="lightbox-divider" />
        {(picture.fileId || /^https?:\/\//i.test(picture.src)) && (
          <button
            type="button"
            className="icon-button"
            aria-label={t('editor.saveACopy')}
            title={t('editor.saveACopy')}
            onClick={save}
          >
            <Download size={16} />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={t('editor.lightbox.close')}
          title={t('editor.lightbox.close')}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

// the pictures on a page, as drawn, for the lightbox to go through
export function picturesIn(root: HTMLElement): { pictures: LightboxPicture[]; elements: HTMLElement[] } {
  const elements = [...root.querySelectorAll<HTMLElement>('.image-block')].filter((figure) => {
    const img = figure.querySelector('img');
    return !!img?.currentSrc && img.naturalWidth > 0;
  });
  return {
    elements,
    pictures: elements.map((figure) => {
      const img = figure.querySelector('img')!;
      return {
        src: img.currentSrc,
        alt: img.alt,
        caption: figure.querySelector('.image-caption')?.textContent?.trim() ?? '',
        fileId: figure.dataset.fileId || null,
      };
    }),
  };
}
