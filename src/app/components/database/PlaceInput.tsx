import { Copy, ExternalLink, Map as MapIcon, MapPin, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  knownPlaces,
  mapEmbedUrl,
  mapsUrl,
  parsePlace,
  placeSuggestions,
  placeText,
  placeValue,
} from '../../../core/place';
import type { PlaceMatch } from '../../../core/place';
import type { PageMeta, PropDef, PropValue } from '../../../core/model';
import { getLocale, t } from '../../i18n';
import { canLookUpPlaces, copyText, desktop, lookUpPlace, openExternal } from '../../platform/desktop';
import { toast } from '../../ui';
import { useWorkspace } from '../../workspace';
import { Popover } from '../Popover';
import { setValue } from './data';

// a place on a card or in a list, opened on openstreetmap's website in the browser when clicked
export function PlaceLink({ value }: { value: PropValue }) {
  const text = placeText(value);
  const href = mapsUrl(value);
  if (!text || !href) return null;
  const open = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    openExternal(href);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      className="prop-text prop-contact prop-place"
      title={t('database.placeOpenInMaps')}
      onClick={open}
      onKeyDown={(event) => event.key === 'Enter' && open(event)}
    >
      <MapPin size={12} />
      <span className="prop-place-text">{text}</span>
    </span>
  );
}

// a place property's cell: its address, and a panel to change it, look it up and see it on a map
export function PlaceInput({
  prop,
  row,
  label,
  editable,
}: {
  prop: PropDef;
  row: PageMeta;
  label: string;
  editable: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const value = row.properties[prop.id] ?? null;
  const text = placeText(value);
  // a place that can't be changed still opens on the map
  if (!editable) return <span className="prop-place-cell">{text && <PlaceLink value={value} />}</span>;
  return (
    <>
      <button
        type="button"
        className="prop-select prop-place-cell"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {text ? (
          <span className="prop-text prop-place" title={text}>
            <MapPin size={12} />
            <span className="prop-place-text">{text}</span>
          </span>
        ) : (
          <span className="prop-empty">{t('database.empty')}</span>
        )}
      </button>
      {anchor && <PlacePicker prop={prop} row={row} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}

type Choice =
  { kind: 'typed'; text: string } | { kind: 'known'; value: string } | { kind: 'found'; match: PlaceMatch };

// the panel for one row's place. what is typed is matched against the places already in the vault, which never
// leaves the computer. openstreetmap is asked for an address or its map only when the button for it is clicked
export function PlacePicker({
  prop,
  row,
  anchor,
  onClose,
}: {
  prop: PropDef;
  row: PageMeta;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const state = useWorkspace();
  const value = row.properties[prop.id] ?? null;
  const current = parsePlace(value);
  const [query, setQuery] = useState(() => placeText(value));
  const [active, setActive] = useState(-1);
  const [search, setSearch] = useState<{
    query: string;
    status: 'searching' | 'done' | 'failed';
    matches: PlaceMatch[];
  } | null>(null);
  const [map, setMap] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = query.trim();
  // the address as it was, spaces aside, is no new address and keeps the point it had
  const unchanged = !!current && placeValue(typed, null) === placeValue(placeText(value), null);
  const saved = typeof value === 'string' ? value.trim() : '';
  const places = useMemo(() => knownPlaces(state), [state]);
  const known = placeSuggestions(places, typed).filter((candidate) => candidate !== saved);
  // the answers of a search are for what was typed then, typing something else puts them away
  const found = search && search.query === typed ? search : null;
  const choices: Choice[] = [
    ...(typed && !unchanged ? [{ kind: 'typed' as const, text: typed }] : []),
    ...known.map((candidate) => ({ kind: 'known' as const, value: candidate })),
    ...(found?.matches ?? []).map((match) => ({ kind: 'found' as const, match })),
  ];

  // the choice moved to with the arrow keys stays in sight in a long list
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const save = (next: string | null) => {
    if (next !== (typeof value === 'string' ? value : null)) setValue(row.id, prop.id, next);
    onClose();
  };
  const choose = (choice: Choice) => {
    if (choice.kind === 'known') return save(choice.value);
    if (choice.kind === 'found')
      return save(placeValue(choice.match.label, { lat: choice.match.lat, lng: choice.match.lng }));
    save(placeValue(choice.text, null));
  };
  const submit = () => {
    const picked = choices[active];
    if (picked) return choose(picked);
    if (unchanged) return onClose();
    save(placeValue(typed, null));
  };
  const lookUp = async () => {
    if (!typed || found?.status === 'searching') return;
    setSearch({ query: typed, status: 'searching', matches: [] });
    try {
      const matches = await lookUpPlace(typed, getLocale());
      setSearch({ query: typed, status: 'done', matches });
    } catch {
      setSearch({ query: typed, status: 'failed', matches: [] });
    }
  };
  const showMap = async () => {
    if (!current?.point) return;
    const src = mapEmbedUrl(current.point);
    // the window lets openstreetmap load in the frame rather than sending it to the browser
    await desktop?.allowFrame?.(src).catch(() => false);
    setMap(src);
  };
  const copy = async () => {
    if (await copyText(placeText(value))) toast(t('toasts.textCopied'));
  };
  const href = mapsUrl(value);

  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={t('database.chooseAria', { name: prop.name })}
      className="db-panel place-picker"
    >
      <input
        className="text-input small"
        data-autofocus
        placeholder={t('database.placePlaceholder')}
        aria-label={prop.name}
        role="combobox"
        aria-expanded={choices.length > 0}
        aria-autocomplete="list"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(-1);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!choices.length) return;
            event.preventDefault();
            // past the last one comes back to the field, where enter keeps what is typed
            if (event.key === 'ArrowDown')
              setActive((index) => (index + 1 < choices.length ? index + 1 : -1));
            else setActive((index) => (index < 0 ? choices.length - 1 : index - 1));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            submit();
          }
        }}
      />
      {choices.length > 0 && (
        <ul ref={list} className="relation-list place-list" role="listbox" aria-label={prop.name}>
          {choices.map((choice, index) => {
            const key =
              choice.kind === 'typed'
                ? 'typed'
                : choice.kind === 'known'
                  ? `known:${choice.value}`
                  : `found:${index}:${choice.match.label}`;
            const first = choices.findIndex((other) => other.kind === choice.kind) === index;
            return (
              <li key={key} role="presentation">
                {first && choice.kind !== 'typed' && (
                  <div className="place-list-heading muted small" role="presentation">
                    {choice.kind === 'known' ? t('database.placeUsedBefore') : t('database.placeFound')}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  className={`relation-option${index === active ? ' is-active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(choice)}
                >
                  <MapPin size={13} />
                  <span>
                    {choice.kind === 'typed'
                      ? t('database.placeUse', { address: choice.text })
                      : choice.kind === 'known'
                        ? placeText(choice.value)
                        : choice.match.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {canLookUpPlaces && typed && (
        <div className="place-lookup">
          <button
            type="button"
            className="button small"
            disabled={found?.status === 'searching'}
            onClick={() => void lookUp()}
          >
            <Search size={13} /> {t('database.placeLookUp')}
          </button>
          <p className="muted small" role="status">
            {found?.status === 'searching'
              ? t('database.placeSearching')
              : found?.status === 'failed'
                ? t('database.placeLookUpFailed')
                : found?.status === 'done' && found.matches.length === 0
                  ? t('database.placeNoneFound')
                  : t('database.placeLookUpNotice')}
          </p>
        </div>
      )}
      {current && (
        <div className="place-actions">
          {current.point ? (
            map ? (
              <iframe
                className="place-map"
                src={map}
                title={t('database.placeMapTitle', { place: placeText(value) })}
                // the map's own scripts, never the window it is in
                sandbox="allow-scripts allow-same-origin"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : (
              <button
                type="button"
                className="button small"
                title={t('database.placeMapNotice')}
                onClick={() => void showMap()}
              >
                <MapIcon size={13} /> {t('database.placeShowMap')}
              </button>
            )
          ) : (
            canLookUpPlaces && <p className="muted small">{t('database.placeNoPoint')}</p>
          )}
          <div className="place-buttons">
            {href && (
              <button type="button" className="button small" onClick={() => openExternal(href)}>
                <ExternalLink size={13} /> {t('database.placeOpenInMaps')}
              </button>
            )}
            <button type="button" className="button small" onClick={() => void copy()}>
              <Copy size={13} /> {t('database.placeCopy')}
            </button>
            <button type="button" className="button small" onClick={() => save(null)}>
              <X size={13} /> {t('database.clear')}
            </button>
          </div>
        </div>
      )}
    </Popover>
  );
}
