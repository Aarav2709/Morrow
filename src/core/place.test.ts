import { describe, expect, it } from 'vitest';
import { formulaAs } from './automations';
import { convertValue, formatValue, formulaResult, inferType, matchesFilter, sortRows } from './database';
import { newPageMeta, PROP_TYPES } from './model';
import type { DatabaseDef, PageMeta, PropDef } from './model';
import {
  knownPlaces,
  looksLikePlaces,
  mapEmbedUrl,
  mapsUrl,
  parsePlace,
  placeMatches,
  placeSearchUrl,
  placeSuggestions,
  placeText,
  placeValue,
} from './place';
import { inferFrontmatterType } from './properties';
import { databaseHtml } from './site';

const where: PropDef = { id: 'w', name: 'Where', type: 'place', options: [] };
const lisbon = 'Rua Augusta 10, Lisboa (geo:38.7101,-9.1368)';

describe('place properties', () => {
  it('are offered in the type menu after phone numbers', () => {
    expect(PROP_TYPES[PROP_TYPES.indexOf('phone') + 1]).toBe('place');
  });

  it('read an address, its point, or a point alone', () => {
    expect(parsePlace(lisbon)).toEqual({
      address: 'Rua Augusta 10, Lisboa',
      point: { lat: 38.7101, lng: -9.1368 },
    });
    expect(parsePlace('Central Park')).toEqual({ address: 'Central Park', point: null });
    expect(parsePlace('geo:51.5,-0.12')).toEqual({ address: '', point: { lat: 51.5, lng: -0.12 } });
    // a geo: address may carry a height and more after a ;
    expect(parsePlace('Peak (geo:27.98,86.92,8848;u=10)')?.point).toEqual({ lat: 27.98, lng: 86.92 });
    // the way obsidian's map view writes one
    expect(parsePlace('51.5, -0.12')).toEqual({ address: '', point: { lat: 51.5, lng: -0.12 } });
    // brackets of the address's own, and a point off the globe, stay part of the address
    expect(parsePlace('Café (downtown)')).toEqual({ address: 'Café (downtown)', point: null });
    expect(parsePlace('Nowhere (geo:91,0)')).toEqual({ address: 'Nowhere (geo:91,0)', point: null });
    expect(parsePlace('1.2.3, 4')).toEqual({ address: '1.2.3, 4', point: null });
    expect(parsePlace('  ')).toBeNull();
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace(42)).toBeNull();
  });

  it('show the address alone, or where it is when there is none', () => {
    expect(placeText(lisbon)).toBe('Rua Augusta 10, Lisboa');
    expect(placeText('geo:51.5,-0.12')).toBe('51.5, -0.12');
    expect(formatValue(where, lisbon)).toBe('Rua Augusta 10, Lisboa');
    expect(formatValue(where, null)).toBe('');
  });

  it('are written as one line, the point rounded to what an address needs', () => {
    expect(placeValue('  Rua Augusta 10,\n Lisboa ', { lat: 38.71012345, lng: -9.13681234 })).toBe(
      'Rua Augusta 10, Lisboa (geo:38.710123,-9.136812)',
    );
    expect(placeValue('', { lat: 1, lng: 2 })).toBe('geo:1,2');
    expect(placeValue('Central Park', null)).toBe('Central Park');
    expect(placeValue('  ', null)).toBeNull();
    // what is written reads back the same
    const written = placeValue('Praça do Comércio', { lat: 38.7075, lng: -9.1364 });
    expect(parsePlace(written)).toEqual({
      address: 'Praça do Comércio',
      point: { lat: 38.7075, lng: -9.1364 },
    });
  });

  it('open on openstreetmap at their point, or as a search for the address', () => {
    expect(mapsUrl(lisbon)).toBe(
      'https://www.openstreetmap.org/?mlat=38.7101&mlon=-9.1368#map=17/38.7101/-9.1368',
    );
    expect(mapsUrl('Rua & Co 5/7, São Paulo?')).toBe(
      'https://www.openstreetmap.org/search?query=Rua%20%26%20Co%205%2F7%2C%20S%C3%A3o%20Paulo%3F',
    );
    expect(mapsUrl(null)).toBeNull();
  });

  it('show a map of the streets around their point', () => {
    const url = new URL(mapEmbedUrl({ lat: 38.7101, lng: -9.1368 }));
    expect(url.origin + url.pathname).toBe('https://www.openstreetmap.org/export/embed.html');
    expect(url.searchParams.get('marker')).toBe('38.7101,-9.1368');
    expect(url.searchParams.get('layer')).toBe('mapnik');
    const [west, south, east, north] = url.searchParams.get('bbox')!.split(',').map(Number);
    expect(south).toBeLessThan(38.7101);
    expect(north).toBeGreaterThan(38.7101);
    expect(west).toBeLessThan(-9.1368);
    expect(east).toBeGreaterThan(-9.1368);
    // near a pole the box stays on the globe
    const polar = new URL(mapEmbedUrl({ lat: 90, lng: 180 })).searchParams
      .get('bbox')!
      .split(',')
      .map(Number);
    expect(polar.every((value, index) => Math.abs(value) <= (index % 2 ? 90 : 180))).toBe(true);
  });

  it('are searched for with what was typed and nothing else', () => {
    const url = new URL(placeSearchUrl(' Rua Augusta 10, Lisboa ', 'pt'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      format: 'jsonv2',
      limit: '5',
      q: 'Rua Augusta 10, Lisboa',
      'accept-language': 'pt',
    });
  });

  it('take the answers of a search that have a point', () => {
    expect(
      placeMatches([
        { display_name: 'Rua Augusta, Lisboa', lat: '38.7101', lon: '-9.1368' },
        { display_name: 'Off the globe', lat: '95', lon: '0' },
        { display_name: '', lat: '1', lon: '1' },
        { display_name: 'No point' },
        null,
      ]),
    ).toEqual([{ label: 'Rua Augusta, Lisboa', lat: 38.7101, lng: -9.1368 }]);
    expect(placeMatches({ error: 'Too many requests' })).toEqual([]);
    const many = Array.from({ length: 8 }, (_, index) => ({ display_name: `P${index}`, lat: '1', lon: '2' }));
    expect(placeMatches(many)).toHaveLength(5);
  });

  it('suggest the places already in the vault, one of each, without leaving the computer', () => {
    const database: DatabaseDef = { properties: [where], views: [] };
    const db = newPageMeta({ id: 'db', parentId: null, title: 'Trips', kind: 'database', database });
    const other = newPageMeta({
      id: 'db2',
      parentId: null,
      title: 'Cafés',
      kind: 'database',
      order: 1,
      database: { properties: [{ id: 'at', name: 'At', type: 'place', options: [] }], views: [] },
    });
    const row = (id: string, parentId: string, properties: PageMeta['properties'], order = 0) =>
      newPageMeta({ id, parentId, title: id, order, properties });
    const pages: Record<string, PageMeta> = {
      db,
      db2: other,
      a: row('a', 'db', { w: 'Rua Augusta 10, Lisboa' }),
      b: row('b', 'db', { w: lisbon }, 1),
      c: row('c', 'db', { w: 'rua augusta 10, lisboa' }, 2),
      d: row('d', 'db2', { at: 'Café Lisboa, Porto' }),
      e: row('e', 'db2', { at: 'Lisbon Road, London' }, 1),
      trashed: { ...row('trashed', 'db', { w: 'Lisboa Secret' }, 3), trashedAt: 1 },
      loose: row('loose', 'nowhere', { w: 'Lisboa Loose' }),
    };
    const known = knownPlaces({ pages, docs: {} });
    expect(known).toHaveLength(3);
    // the one with a point stands for the address, counted for each row
    expect(known.find((place) => place.text.toLowerCase() === 'rua augusta 10, lisboa')).toEqual({
      value: lisbon,
      text: 'Rua Augusta 10, Lisboa',
      count: 3,
    });
    expect(placeSuggestions(known, 'lisboa')).toEqual([lisbon, 'Café Lisboa, Porto']);
    // those starting with what is typed come first
    expect(placeSuggestions(known, 'caf')).toEqual(['Café Lisboa, Porto']);
    expect(placeSuggestions(known, 'lis')[0]).toBe('Lisbon Road, London');
    expect(placeSuggestions(known, 'augusta lisboa')).toEqual([lisbon]);
    expect(placeSuggestions(known, '')).toHaveLength(3);
    expect(placeSuggestions(known, '', 1)).toEqual([lisbon]);
  });

  it('are filtered and sorted by their address', () => {
    const database: DatabaseDef = { properties: [where], views: [] };
    const make = (id: string, value: string) =>
      newPageMeta({ id, parentId: 'db', title: id, properties: { w: value } });
    const zurich = make('z', 'Zürich (geo:47.37,8.54)');
    const athens = make('a', 'Athens');
    expect(matchesFilter(zurich, { id: 'f', prop: 'w', op: 'contains', value: 'zür' }, database)).toBe(true);
    expect(matchesFilter(zurich, { id: 'f', prop: 'w', op: 'contains', value: 'geo' }, database)).toBe(false);
    expect(matchesFilter(zurich, { id: 'f', prop: 'w', op: 'is', value: 'zürich' }, database)).toBe(true);
    expect(sortRows([zurich, athens], [{ prop: 'w', dir: 'asc' }], database).map((row) => row.id)).toEqual([
      'a',
      'z',
    ]);
  });

  it('give formulas their address and become text without their point', () => {
    const formula: PropDef = { id: 'f', name: 'F', type: 'formula', options: [], formula: 'prop("Where")' };
    const database: DatabaseDef = { properties: [where, formula], views: [] };
    const page = newPageMeta({ id: 'r', parentId: 'db', title: 'R', properties: { w: lisbon } });
    expect(formulaResult(page, formula, database).value).toBe('Rua Augusta 10, Lisboa');
    const text: PropDef = { id: 't', name: 'T', type: 'text', options: [] };
    expect(convertValue(where, text, lisbon)).toBe('Rua Augusta 10, Lisboa');
    expect(convertValue(text, where, 'Athens')).toBe('Athens');
    expect(formulaAs(where, 'Athens')).toBe('Athens');
  });

  it('are recognised in a column only when each value carries its point', () => {
    expect(looksLikePlaces([lisbon, 'geo:51.5,-0.12'])).toBe(true);
    // an address alone, or two numbers, could be anything
    expect(looksLikePlaces([lisbon, 'Athens'])).toBe(false);
    expect(looksLikePlaces(['51.5, -0.12'])).toBe(false);
    expect(looksLikePlaces([])).toBe(false);
    expect(inferType([lisbon, '', 'Home (geo:51.5,-0.12)'])).toBe('place');
    expect(inferType(['Athens', 'Rome'])).not.toBe('place');
    expect(inferFrontmatterType([lisbon, 'geo:51.5,-0.12'])).toBe('place');
  });

  it('link to the map from an exported site', () => {
    const database: DatabaseDef = { properties: [where], views: [] };
    const db = newPageMeta({ id: 'db', parentId: null, title: 'Trips', kind: 'database', database });
    const trip = newPageMeta({ id: 'trip', parentId: 'db', title: 'Lisbon', properties: { w: lisbon } });
    const html = databaseHtml({ pages: { db, trip }, docs: {} }, db, {
      href: () => null,
      assetPath: (id: string) => id,
      titleOf: () => null,
      renderMath: undefined,
    });
    expect(html).toContain(
      '<a href="https://www.openstreetmap.org/?mlat=38.7101&amp;mlon=-9.1368#map=17/38.7101/-9.1368" rel="noopener noreferrer">Rua Augusta 10, Lisboa</a>',
    );
  });
});
