import { computePosition, flip, offset, shift } from '@floating-ui/dom';
import type { Placement } from '@floating-ui/dom';
import { ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isMobile } from '../platform/desktop';
import { Emoji } from './Emoji';

export type MenuEntry =
  | {
      label: string;
      icon?: LucideIcon;
      // an emoji or flat icon shown in place of icon, such as one a vault was given
      emoji?: string | null;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      onSelect: () => void;
    }
  // a row that opens more choices beside the menu, the way nested menus work everywhere
  | { label: string; icon?: LucideIcon; emoji?: string | null; checked?: boolean; submenu: MenuEntry[] }
  | { separator: true }
  | { heading: string; title?: string };

// what a menu opens from, a button or a place such as where the pointer was
export type MenuAnchor = HTMLElement | DOMRect;

interface MenuProps {
  anchor: MenuAnchor;
  entries: MenuEntry[];
  onClose: () => void;
  placement?: Placement;
  label: string;
  // set on a submenu: picking in it closes the whole menu, not only the submenu
  onPicked?: () => void;
  // whether the keys go to the menu. a submenu opened by hovering leaves them with the row it belongs to, and the
  // menu of a block with the page, where they still delete or move the block
  takesFocus?: boolean;
}

// menus open now, the last one on top. escape closes the top one wherever the focus is, as a menu opened
// from the page can leave the keys going to the page
const openMenus: Array<() => void> = [];

export function Menu({
  anchor,
  entries,
  onClose,
  placement = 'bottom-start',
  label,
  onPicked,
  takesFocus = true,
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const isSubmenu = onPicked !== undefined;
  const before = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState<{ index: number; button: HTMLButtonElement; focus: boolean } | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const reference = anchor instanceof HTMLElement ? anchor : { getBoundingClientRect: () => anchor };
    // opened by a right click its corner is right at the pointer, whichever corner has the room
    const atPointer = !(anchor instanceof HTMLElement) && anchor.width === 0 && anchor.height === 0;
    // on a phone the focus given back afterwards would bring the keyboard up again
    if (!isMobile && !element.contains(document.activeElement))
      before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // the first row takes the keys once the menu is placed and shown, a hidden element can not have the focus
    let focused = false;
    const place = () =>
      void computePosition(reference, element, {
        placement,
        strategy: 'fixed',
        // shifted on both axes, so a tall menu opened near an edge is moved back in rather than cut off
        middleware: [
          offset(atPointer ? 0 : 4),
          flip({
            padding: 8,
            ...(atPointer ? { fallbackPlacements: ['bottom-end', 'top-start', 'top-end'] } : {}),
          }),
          shift({ padding: 8, crossAxis: true }),
        ],
      }).then(({ x, y }) => {
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        element.style.visibility = 'visible';
        if (focused) return;
        focused = true;
        if (takesFocus) element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        else if (isSubmenu && anchor instanceof HTMLElement) anchor.focus({ preventScroll: true });
      });
    place();
    // rows can come in while it is open, such as the words a misspelled one might have meant
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor, placement, takesFocus, isSubmenu]);

  useEffect(() => {
    const trigger = anchor instanceof HTMLElement ? anchor : null;
    const back = trigger ?? before.current;
    const onPointer = (event: PointerEvent) => {
      if (ref.current?.contains(event.target as Node)) return;
      // a submenu opened from this one is part of it
      if (!isSubmenu && (event.target as Element | null)?.closest?.('[data-submenu]')) return;
      if (trigger?.contains(event.target as Node)) return;
      closeRef.current();
    };
    const onBlurWindow = () => closeRef.current();
    const close = () => closeRef.current();
    openMenus.push(close);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || openMenus[openMenus.length - 1] !== close)
        return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onEscape, true);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('blur', onBlurWindow);
    window.addEventListener('resize', onBlurWindow);
    return () => {
      openMenus.splice(openMenus.indexOf(close), 1);
      window.removeEventListener('keydown', onEscape, true);
      document.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('blur', onBlurWindow);
      window.removeEventListener('resize', onBlurWindow);
      // give focus back to whatever opened the menu, or had it before a right click did
      if (back?.isConnected && document.activeElement === document.body) back.focus({ preventScroll: true });
    };
  }, [anchor, isSubmenu]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    // keys pressed in a submenu reach this menu too through react, they belong to the submenu
    if (!ref.current?.contains(event.target as Node)) return;
    const buttons = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    );
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      buttons[(index + 1) % buttons.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      buttons[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    } else if (event.key === 'ArrowRight') {
      const button = document.activeElement as HTMLButtonElement;
      const index = Number(button?.dataset.submenuIndex);
      if (button && Number.isInteger(index)) {
        event.preventDefault();
        setOpen({ index, button, focus: true });
      }
    } else if (event.key === 'ArrowLeft' && onPicked) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return createPortal(
    <div
      ref={ref}
      className="menu popover floating-layer"
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ visibility: 'hidden' }}
      data-submenu={onPicked ? '' : undefined}
    >
      {entries.map((entry, index) => {
        if ('separator' in entry) return <div key={index} className="menu-separator" role="separator" />;
        if ('heading' in entry)
          return (
            <div key={index} className="menu-section" title={entry.title}>
              {entry.heading}
            </div>
          );
        if ('submenu' in entry)
          return (
            <button
              key={index}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open?.index === index}
              data-submenu-index={index}
              className={`menu-item${open?.index === index ? ' is-open' : ''}`}
              onMouseEnter={(event) => setOpen({ index, button: event.currentTarget, focus: false })}
              onClick={(event) => setOpen({ index, button: event.currentTarget, focus: true })}
            >
              <MenuIcon entry={entry} />
              <span className="menu-label">{entry.label}</span>
              {entry.checked && <span className="menu-check">✓</span>}
              <span className="menu-arrow">
                <ChevronRight size={14} strokeWidth={1.75} />
              </span>
            </button>
          );
        return (
          <button
            key={index}
            type="button"
            role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={entry.checked}
            className={`menu-item${entry.danger ? ' is-danger' : ''}`}
            disabled={entry.disabled}
            onMouseEnter={() => setOpen(null)}
            onClick={() => {
              (onPicked ?? onClose)();
              entry.onSelect();
            }}
          >
            <MenuIcon entry={entry} />
            <span className="menu-label">{entry.label}</span>
            {entry.checked && <span className="menu-check">✓</span>}
            {entry.shortcut && <kbd className="menu-shortcut">{entry.shortcut}</kbd>}
          </button>
        );
      })}
      {open && 'submenu' in (entries[open.index] ?? {}) && (
        <Menu
          key={`${open.index}${open.focus}`}
          anchor={open.button}
          entries={(entries[open.index] as { submenu: MenuEntry[] }).submenu}
          label={(entries[open.index] as { label: string }).label}
          placement="right-start"
          takesFocus={open.focus}
          onClose={() => {
            setOpen(null);
            open.button.focus({ preventScroll: true });
          }}
          onPicked={onPicked ?? onClose}
        />
      )}
    </div>,
    // inside the main landmark so assistive tech finds the menu where the page lives
    document.querySelector('main') ?? document.body,
  );
}

// the icon cell is kept even when empty, so every label in a menu starts at the same place
function MenuIcon({ entry }: { entry: { icon?: LucideIcon; emoji?: string | null } }) {
  const Icon = entry.icon;
  return (
    <span className="menu-icon">
      {entry.emoji ? <Emoji emoji={entry.emoji} /> : Icon && <Icon size={15} strokeWidth={1.75} />}
    </span>
  );
}
