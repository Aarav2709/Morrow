// what there is to pick from in the menus of a base: the properties its files have, what each mostly holds and
// which values it has already
import { FILE } from './conditions';
import type { PropertyKind } from './conditions';
import { propertyId, readPropertyId } from './definition';
import type { PropertyId } from './definition';
import type { Base } from './run';
import { display, isBlank, isLink, isProblem, isTag, kindOf } from './values';
import type { Value } from './values';
import type { Vault } from './vault';

const FILE_KINDS = {
  name: 'text',
  folder: 'text',
  ctime: 'date',
  mtime: 'date',
  tags: 'list',
  links: 'list',
  backlinks: 'list',
  embeds: 'list',
  size: 'number',
  ext: 'text',
  path: 'text',
} as const satisfies Record<string, PropertyKind>;
// what every file has, in the order it is offered in
export const FILE_PROPERTIES: PropertyId[] = Object.keys(FILE_KINDS).map((name) => `file.${name}`);

const listed = new WeakMap<Vault, PropertyId[]>();

// the properties the pages of the vault have, by name. one written in more ways goes by the most common
export function noteProperties(vault: Vault): PropertyId[] {
  const known = listed.get(vault);
  if (known) return known;
  const spellings = new Map<string, Map<string, number>>();
  const count = (name: string) => {
    const key = name.toLowerCase();
    const ways = spellings.get(key) ?? new Map<string, number>();
    ways.set(name, (ways.get(name) ?? 0) + 1);
    spellings.set(key, ways);
  };
  for (const { page } of vault.entries) if (page) Object.keys(page.extra).forEach(count);
  for (const page of Object.values(vault.state.pages))
    if (page.trashedAt === null) page.database?.properties.forEach((prop) => count(prop.name));
  // tags are offered as those of the file, which also has the ones in its text
  for (const name of ['tags', 'tag', 'position']) spellings.delete(name);
  const names = [...spellings.values()].map((ways) => [...ways].sort((a, b) => b[1] - a[1])[0]![0]);
  const ids = names.sort((a, b) => a.localeCompare(b)).map((name) => propertyId(`note.${name}`));
  listed.set(vault, ids);
  return ids;
}

const ENOUGH = 60;

// the values of a property that has them, each one of a list by itself, until there are enough to go by
function* filled(base: Base, id: PropertyId, whole: boolean): Generator<Value> {
  for (const value of base.values(id)) {
    if (isProblem(value) || isBlank(value)) continue;
    if (whole || !Array.isArray(value)) yield value;
    else yield* value.filter((item) => !isBlank(item));
  }
}

const kinds = new WeakMap<Base, Map<PropertyId, PropertyKind>>();

export function propertyKind(base: Base, id: PropertyId): PropertyKind {
  if (id === FILE) return 'file';
  const { source, name } = readPropertyId(id);
  if (source === 'file')
    return Object.hasOwn(FILE_KINDS, name) ? FILE_KINDS[name as keyof typeof FILE_KINDS] : 'text';
  if (source === 'note' && /^tags?$/i.test(name)) return 'list';
  const known = kinds.get(base) ?? new Map<PropertyId, PropertyKind>();
  kinds.set(base, known);
  const before = known.get(id);
  if (before) return before;
  const counts = new Map<PropertyKind, number>();
  let seen = 0;
  for (const value of filled(base, id, true)) {
    const kind = kindOf(value);
    const is: PropertyKind =
      kind === 'number' || kind === 'date' || kind === 'list'
        ? kind
        : kind === 'boolean'
          ? 'checkbox'
          : 'text';
    counts.set(is, (counts.get(is) ?? 0) + 1);
    if (++seen >= ENOUGH) break;
  }
  const kind = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'text';
  known.set(id, kind);
  return kind;
}

// the values a property has in the vault, as they would be typed into a filter
export function knownValues(base: Base, id: PropertyId): string[] {
  const found = new Set<string>();
  for (const value of filled(base, id, false)) {
    if (typeof value === 'boolean') continue;
    const text = isLink(value) ? `[[${value.target}]]` : isTag(value) ? value.tag : display(value);
    if (text.length <= 100) found.add(text);
    if (found.size >= 200) break;
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

// what a new board could be grouped by: the words most of its pages share, of these properties before any other
export function boardProperty(base: Base, vault: Vault, shown: PropertyId[]): PropertyId | null {
  const best = (ids: PropertyId[]) => {
    const suited = ids.flatMap((id) => {
      if (readPropertyId(id).source !== 'note' || propertyKind(base, id) !== 'text') return [];
      const count = knownValues(base, id).length;
      return count > 1 && count <= 8 ? [{ id, count }] : [];
    });
    return suited.sort((a, b) => a.count - b.count)[0]?.id ?? null;
  };
  return best(shown) ?? best(noteProperties(vault));
}
