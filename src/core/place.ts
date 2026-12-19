// place values: an address as written, and where it is on the map once that is known. kept as one line of text,
// such as Rua Augusta 10, Lisboa (geo:38.7101,-9.1368), so the file reads the same in any other app. the map
// and the search for an address are only ever asked of openstreetmap when someone clicks for them
import type { PageId, PropValue, WorkspaceState } from './model';
import { childrenOf } from './tree';

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface Place {
  address: string;
  point: MapPoint | null;
}

// one answer of a search for an address
export interface PlaceMatch {
  label: string;
  lat: number;
  lng: number;
}

const NUMBER = /^[-+]?\d{1,3}(?:\.\d+)?$/;

// the latitude and longitude of a geo: address, its height and anything after a ; left out
function pointOf(text: string): MapPoint | null {
  const [lat = '', lng = ''] = text
    .split(';')[0]!
    .split(',')
    .map((part) => part.trim());
  if (!NUMBER.test(lat) || !NUMBER.test(lng)) return null;
  const point = { lat: Number(lat), lng: Number(lng) };
  return Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 ? point : null;
}

// a place property's value as its address and point. an address with (geo:…) after it, a geo: address alone,
// or a latitude and longitude written as two numbers, the way obsidian's map view keeps one
export function parsePlace(value: PropValue | undefined): Place | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  const tagged = /^(.*?)\s*\(\s*geo:([^()]*)\)$/i.exec(text);
  if (tagged) {
    const point = pointOf(tagged[2]!);
    if (point) return { address: tagged[1]!.trim(), point };
  }
  const geo = /^geo:(.*)$/i.exec(text);
  if (geo) {
    const point = pointOf(geo[1]!);
    if (point) return { address: '', point };
  }
  if (/^[-+]?[\d.]+\s*,\s*[-+]?[\d.]+$/.test(text)) {
    const point = pointOf(text);
    if (point) return { address: '', point };
  }
  return { address: text, point: null };
}

// six places after the point is about ten centimetres, closer than any address needs
function round(coordinate: number): number {
  return Math.round(coordinate * 1e6) / 1e6;
}

export function formatPoint(point: MapPoint): string {
  return `${round(point.lat)}, ${round(point.lng)}`;
}

// what a place shows and is searched, sorted and filtered by: its address, or where it is when it has none
export function placeText(value: PropValue | undefined): string {
  const place = parsePlace(value);
  if (!place) return '';
  return place.address || (place.point ? formatPoint(place.point) : '');
}

// the value written for an address and a point, null when there is neither
export function placeValue(address: string, point: MapPoint | null): string | null {
  // one line, and nothing that would read back as a point of its own
  const clean = address.replace(/\s+/g, ' ').trim();
  if (!point) return clean || null;
  const geo = `geo:${round(point.lat)},${round(point.lng)}`;
  return clean ? `${clean} (${geo})` : geo;
}

// the place on openstreetmap's website, opened in the browser: the point when it is known, else a search
export function mapsUrl(value: PropValue | undefined): string | null {
  const place = parsePlace(value);
  if (!place) return null;
  if (place.point) {
    const lat = round(place.point.lat);
    const lng = round(place.point.lng);
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  }
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(place.address)}`;
}

// openstreetmap's own map of the streets around a point, with a marker on it, for a frame in the page
export function mapEmbedUrl(point: MapPoint): string {
  const span = 0.004;
  // a degree of longitude gets shorter away from the equator, so the map stays about as wide as it is tall
  const wide = Math.min(180, span / Math.max(0.05, Math.cos((point.lat * Math.PI) / 180)));
  const clamp = (value: number, limit: number) => round(Math.max(-limit, Math.min(limit, value)));
  const box = [
    clamp(point.lng - wide, 180),
    clamp(point.lat - span, 90),
    clamp(point.lng + wide, 180),
    clamp(point.lat + span, 90),
  ].join(',');
  return (
    'https://www.openstreetmap.org/export/embed.html' +
    `?bbox=${encodeURIComponent(box)}&layer=mapnik&marker=${encodeURIComponent(`${round(point.lat)},${round(point.lng)}`)}`
  );
}

// openstreetmap's search for an address, at most five answers in the language morrow is shown in
export function placeSearchUrl(query: string, language: string): string {
  const params = new URLSearchParams({ format: 'jsonv2', limit: '5', q: query.trim() });
  if (language) params.set('accept-language', language);
  return `https://nominatim.openstreetmap.org/search?${params.toString()}`;
}

// the answers of that search, any without a usable point left out
export function placeMatches(json: unknown): PlaceMatch[] {
  if (!Array.isArray(json)) return [];
  const matches: PlaceMatch[] = [];
  for (const item of json) {
    if (!item || typeof item !== 'object') continue;
    const { display_name: label, lat, lon } = item as Record<string, unknown>;
    if (typeof label !== 'string' || !label.trim()) continue;
    const point = pointOf(`${String(lat)},${String(lon)}`);
    if (point) matches.push({ label: label.trim(), ...point });
    if (matches.length === 5) break;
  }
  return matches;
}

// a place already written in one of the vault's place properties, and how many rows have it
export interface KnownPlace {
  value: string;
  text: string;
  count: number;
}

// the places already written in the vault's place properties, one of each, so an address is written once and
// picked after that without anything leaving the computer. the one with a point when an address is there both
// ways
export function knownPlaces(state: WorkspaceState): KnownPlace[] {
  const placeProps = new Map<PageId, string[]>();
  for (const page of Object.values(state.pages)) {
    if (page.kind !== 'database' || !page.database || page.trashedAt !== null) continue;
    const ids = page.database.properties.filter((prop) => prop.type === 'place').map((prop) => prop.id);
    if (ids.length) placeProps.set(page.id, ids);
  }
  const found = new Map<string, KnownPlace & { point: boolean }>();
  for (const [dbId, ids] of placeProps) {
    for (const row of childrenOf(state.pages, dbId)) {
      for (const id of ids) {
        const value = row.properties[id];
        const place = parsePlace(value);
        if (!place || typeof value !== 'string') continue;
        const text = placeText(value);
        const known = found.get(text.toLowerCase());
        if (!known)
          found.set(text.toLowerCase(), { value: value.trim(), text, count: 1, point: !!place.point });
        else {
          known.count += 1;
          if (!known.point && place.point) Object.assign(known, { value: value.trim(), point: true });
        }
      }
    }
  }
  return [...found.values()].map(({ value, text, count }) => ({ value, text, count }));
}

// the known places that have every word typed, those starting with what is typed and those used most first
export function placeSuggestions(known: KnownPlace[], query: string, limit = 8): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = query.trim().toLowerCase();
  const starts = (place: KnownPlace) => Number(place.text.toLowerCase().startsWith(wanted));
  return known
    .filter((place) => words.every((word) => place.text.toLowerCase().includes(word)))
    .sort((a, b) => starts(b) - starts(a) || b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, limit)
    .map((place) => place.value);
}

// a column whose every value is a place with its point written as geo:, the way morrow writes one. an address
// alone can't be told from any other text, so it stays text
export function looksLikePlaces(texts: string[]): boolean {
  return texts.length > 0 && texts.every((text) => /geo:/i.test(text) && !!parsePlace(text)?.point);
}
