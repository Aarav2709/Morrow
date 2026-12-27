import { Check } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { Popover } from './Popover';

export interface PickerOption {
  value: string;
  label: string;
  icon?: LucideIcon;
  // more words it is found by, such as ts for typescript
  keywords?: string;
  // said faintly beside it, such as where a page is, and it is found by that too
  detail?: string;
}

// a long list is drawn this far, the rest is found by typing
const DRAWN = 200;

// a list to pick one thing from, with a box to find it by typing, drawn like morrow's menus. the arrows move
// through what is shown, enter picks, escape closes
export function SearchPicker({
  anchor,
  options,
  value,
  label,
  placeholder,
  typed,
  onPick,
  onClose,
}: {
  anchor: HTMLElement | DOMRect;
  options: PickerOption[];
  value: string;
  label: string;
  placeholder?: string;
  // something to pick made of what is typed itself, such as a web address
  typed?: (query: string) => PickerOption | null;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    if (!words) {
      const picked = options.findIndex((option) => option.value === value);
      const first = options.slice(0, DRAWN);
      return picked < DRAWN ? first : [options[picked]!, ...first];
    }
    const own = typed?.(query.trim());
    const starts = options.filter((option) => option.label.toLowerCase().startsWith(words));
    const rest = options.filter(
      (option) =>
        !starts.includes(option) &&
        `${option.label} ${option.value} ${option.keywords ?? ''} ${option.detail ?? ''}`
          .toLowerCase()
          .includes(words),
    );
    return [...(own ? [own] : []), ...starts, ...rest].slice(0, DRAWN);
  }, [options, query, typed, value]);
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      shown.findIndex((option) => option.value === value),
    ),
  );
  const list = useRef<HTMLUListElement>(null);
  const index = Math.min(active, Math.max(0, shown.length - 1));

  useEffect(() => {
    list.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [index, shown]);

  const pick = (option: PickerOption | undefined) => {
    if (!option) return;
    onPick(option.value);
    onClose();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} label={label} className="search-picker">
      <input
        className="search-picker-input"
        value={query}
        placeholder={placeholder ?? t('common.search')}
        aria-label={label}
        aria-controls="search-picker-list"
        aria-activedescendant={shown[index] ? `search-picker-${index}` : undefined}
        data-autofocus
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((index + step + shown.length) % Math.max(1, shown.length));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            pick(shown[index]);
          }
        }}
      />
      <ul className="search-picker-list" id="search-picker-list" role="listbox" aria-label={label} ref={list}>
        {shown.map((option, at) => {
          const Icon = option.icon;
          return (
            <li
              key={option.value}
              id={`search-picker-${at}`}
              role="option"
              aria-selected={option.value === value}
              className={`menu-item${at === index ? ' is-active' : ''}`}
              onPointerMove={() => at !== index && setActive(at)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(option)}
            >
              {Icon && <Icon size={14} />}
              <span className="search-picker-label">
                {option.label}
                {option.detail && <span className="search-picker-detail">{option.detail}</span>}
              </span>
              {option.value === value && <Check size={14} className="search-picker-check" />}
            </li>
          );
        })}
        {shown.length === 0 && <li className="search-picker-empty">{t('common.noResults')}</li>}
      </ul>
    </Popover>
  );
}
