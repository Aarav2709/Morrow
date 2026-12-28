// properties of a page changed by their names, which is how a base knows them. in a database's row that is the
// database's own property of that name, anywhere else the page's frontmatter
import type { Command } from '../commands';
import { findDatabaseOf } from '../database';
import { COMPUTED_TYPES } from '../model';
import type { PageId, PropDef, PropValue, WorkspaceState } from '../model';
import { findKey, MANAGED_KEYS, readTags } from '../vault/frontmatter';
import { readProperty } from '../vault/pageFile';
import { dateText, isBlank, isDate, isFile, isLink, isObject, isTag, isUrl } from './values';
import type { Value } from './values';

// a value the way frontmatter holds it, undefined for one it can't hold
export function writtenValue(value: Value): unknown {
  if (isBlank(value)) return undefined;
  if (Array.isArray(value)) return value.map(writtenValue).filter((item) => item !== undefined);
  if (typeof value !== 'object' || value === null) return value;
  if (isDate(value)) {
    // the seconds are the one part of a time that is never shown
    const seconds = new Date(value.date).getSeconds();
    const [day, time = '00:00'] = dateText(value.date).split(' ');
    return time === '00:00' && !seconds ? day : `${day}T${time}:${String(seconds).padStart(2, '0')}`;
  }
  if (isLink(value)) return `[[${value.target}]]`;
  if (isFile(value)) return `[[${value.file.replace(/\.md$/i, '')}]]`;
  if (isUrl(value)) return value.label === value.url ? value.url : `[${value.label}](${value.url})`;
  if (isTag(value)) return value.tag;
  if (isObject(value))
    return Object.fromEntries(Object.entries(value.object).map(([key, item]) => [key, writtenValue(item)]));
  return undefined;
}

export const isTagsName = (name: string): boolean => /^tags?$/i.test(name);

// the database's property a name means on one of its rows, unless the row has frontmatter of its own by that name
export function rowProperty(
  state: WorkspaceState,
  id: PageId,
  name: string,
): { database: PageId; prop: PropDef } | null {
  const page = state.pages[id];
  const database = page && findKey(page.extra, name) === undefined ? findDatabaseOf(state, page) : null;
  const prop = database?.database?.properties.find((item) => item.name.toLowerCase() === name.toLowerCase());
  return database && prop ? { database: database.id, prop } : null;
}

// the commands that give a page these values, undefined takes one away. a select gets an option it didn't have
export function setByName(
  state: WorkspaceState,
  id: PageId,
  values: Record<string, unknown>,
  now: number,
  newId: () => string,
): Command[] {
  const page = state.pages[id];
  if (!page) return [];
  const commands: Command[] = [];
  const own: Record<string, PropValue> = {};
  const options = new Map<string, PropDef['options']>();
  const extra = { ...page.extra };
  let changed = false;
  for (const [name, raw] of Object.entries(values)) {
    const row = rowProperty(state, id, name);
    if (row) {
      const { prop } = row;
      if (COMPUTED_TYPES.has(prop.type)) continue;
      const read = readProperty(prop, raw, newId);
      if (read.added.length) options.set(prop.id, read.added);
      own[prop.id] = read.value;
      continue;
    }
    const key = findKey(extra, name);
    if (key === undefined && isTagsName(name)) {
      commands.push({ type: 'page.setTags', id, tags: readTags(raw), now });
      continue;
    }
    // what kind of page it is, its icon and the like are not for a base to change
    if (key === undefined && MANAGED_KEYS.has(name.toLowerCase())) continue;
    if (raw === undefined) delete extra[key ?? name];
    else extra[key ?? name] = raw;
    changed = true;
  }
  const database = findDatabaseOf(state, page);
  if (database?.database && options.size)
    commands.unshift({
      type: 'database.set',
      id: database.id,
      database: {
        ...database.database,
        properties: database.database.properties.map((prop) =>
          options.has(prop.id) ? { ...prop, options: [...prop.options, ...options.get(prop.id)!] } : prop,
        ),
      },
      now,
    });
  if (Object.keys(own).length) commands.push({ type: 'page.setProperties', id, values: own, now });
  if (changed) commands.push({ type: 'page.setFields', id, extra, now });
  return commands;
}
