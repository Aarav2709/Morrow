import { computePosition, flip, offset, shift } from '@floating-ui/dom';
import type { Placement } from '@floating-ui/dom';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// a floating panel anchored to an element, closed by escape or a click outside
export function Popover({
  anchor,
  onClose,
  children,
  placement = 'bottom-start',
  label,
  className,
}: {
  anchor: HTMLElement | DOMRect;
  onClose: () => void;
  children: ReactNode;
  placement?: Placement;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const reference = anchor instanceof HTMLElement ? anchor : { getBoundingClientRect: () => anchor };
    // focus waits until the panel is placed and shown, a hidden element can not take it
    let focused = false;
    const place = () =>
      void computePosition(reference, element, {
        placement,
        strategy: 'fixed',
        // shifted on both axes, so a tall menu opened near an edge is moved back in rather than cut off
        middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })],
      }).then(({ x, y }) => {
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        element.style.visibility = 'visible';
        if (focused) return;
        focused = true;
        element.querySelector<HTMLElement>('[data-autofocus], input, select, button')?.focus();
      });
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    // a field that grows as things are picked in its panel, a list of reminders, moves the panel with it
    if (anchor instanceof HTMLElement) observer.observe(anchor);
    return () => observer.disconnect();
  }, [anchor, placement]);

  useEffect(() => {
    const trigger = anchor instanceof HTMLElement ? anchor : null;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || trigger?.contains(target)) return;
      // menus opened from inside the popover live in their own layer
      if ((target as HTMLElement).closest?.('.floating-layer')) return;
      // a field being typed in saves as it loses focus, which it never gets to do once it is taken away
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && ref.current?.contains(typing)) typing.blur();
      closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // a picker opened from inside this panel, the reminders of a calendar, closes alone and leaves
      // this one open
      const layer = (event.target as HTMLElement | null)?.closest?.('.floating-layer');
      if (layer && layer !== ref.current) return;
      // the list of an @ being typed in this panel is put away first
      if (ref.current?.contains(event.target as Node) && document.querySelector('.suggestion-menu')) return;
      event.stopPropagation();
      closeRef.current();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={ref}
      className={`popover floating-layer panel-popover${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-label={label}
      style={{ visibility: 'hidden' }}
    >
      {children}
    </div>,
    document.querySelector('main') ?? document.body,
  );
}
