// changes to a base made in the text of its yaml, so its comments, the order of its keys and whatever morrow does
// not know about stay the way they are
import { isMap, isScalar, isSeq, parseDocument, YAMLMap, YAMLSeq } from 'yaml';
import type { Document, Node } from 'yaml';
import { propertyId, writtenId, yamlMistake } from './definition';
import type { BaseSort, PropertyId } from './definition';

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

// how the text is laid out, kept when it is written again
function layoutOf(source: string) {
  const inner = /^[^\s#-][^\n]*:[ \t]*\n(?:[ \t]*#[^\n]*\n)*( +)\S/m.exec(source)?.[1]?.length;
  return {
    lineWidth: 0,
    indent: inner === 4 ? 4 : 2,
    indentSeq: !/^[^\s#-][^\n]*:[ \t]*\n(?:[ \t]*#[^\n]*\n)*- /m.test(source),
    flowCollectionPadding: /[[{] /.test(source),
  };
}

// a map or a list that holds nothing says nothing, so it is left out
const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (typeof value === 'object' && Object.keys(value).length === 0);

export class ViewText {
  constructor(
    private readonly doc: Document,
    private readonly map: YAMLMap,
  ) {}

  // nothing takes the key away
  set(key: string, value: YamlValue | undefined): this {
    put(this.doc, this.map, key, value);
    return this;
  }

  // the properties it shows. those it had already stay written as they were
  setOrder(ids: PropertyId[]): this {
    this.list('order', ids, (node) => (isScalar(node) ? String(node.value) : ''), writtenId, true);
    return this;
  }

  setSort(sorts: BaseSort[]): this {
    this.list(
      'sort',
      sorts.map((sort) => sort.property),
      (node) => (isMap(node) ? String(node.get('property') ?? '') : isScalar(node) ? String(node.value) : ''),
      (id) => ({ property: writtenId(id), direction: 'ASC' }),
    );
    const list = this.map.get('sort');
    if (isSeq(list))
      list.items.forEach((item, at) => {
        const { property, direction } = sorts[at]!;
        if (isMap(item)) item.set('direction', direction);
        else list.items[at] = this.doc.createNode({ property: writtenId(property), direction });
      });
    return this;
  }

  setGroup(group: BaseSort | null): this {
    // the groups it listed are those of the property it was grouped by
    const before = this.map.get('groupBy');
    const same = isMap(before) && group && propertyId(String(before.get('property'))) === group.property;
    if (!same) this.map.delete('groupOrder');
    return this.set(
      'groupBy',
      group ? { property: writtenId(group.property), direction: group.direction } : undefined,
    );
  }

  // the groups it shows and their order, null for all of them
  setGroupOrder(values: YamlValue[] | null): this {
    // an empty list is an order too, one that shows no group
    if (values) this.map.set('groupOrder', this.doc.createNode(values));
    else this.map.delete('groupOrder');
    return this;
  }

  // the property with the picture of each card
  setImage(id: PropertyId | null): this {
    return this.set('image', id ?? undefined);
  }

  // what it keeps for one property, such as the width of its column
  setFor(key: 'columnSize' | 'summaries', id: PropertyId, value: YamlValue | undefined): this {
    const map = this.map.get(key);
    const all = isMap(map) ? map : new YAMLMap();
    // obsidian writes the widths of columns with where a property is from, and their totals without
    putFor(this.doc, all, id, value, key === 'columnSize' ? id : writtenId(id));
    if (all.items.length) this.map.set(key, all);
    else this.map.delete(key);
    return this;
  }

  // everything about one property
  forget(id: PropertyId): void {
    const about = (node: unknown) => {
      const written = isMap(node) ? node.get('property') : isScalar(node) ? node.value : node;
      return propertyId(String(written ?? '')) === id;
    };
    for (const key of ['order', 'sort']) {
      const list = this.map.get(key);
      if (!isSeq(list)) continue;
      list.items = list.items.filter((item) => !about(item));
      if (!list.items.length) this.map.delete(key);
    }
    if (about(this.map.get('groupBy'))) this.setGroup(null);
    if (about(this.map.get('image'))) this.map.delete('image');
    this.setFor('columnSize', id, undefined).setFor('summaries', id, undefined);
  }

  // a list whose items are about one property each, put in another order without writing them anew
  private list(
    key: string,
    ids: PropertyId[],
    read: (node: unknown) => string,
    create: (id: PropertyId) => YamlValue,
    keepEmpty = false,
  ): void {
    const before = this.map.get(key);
    const list = isSeq(before) ? before : new YAMLSeq();
    const known = new Map(list.items.map((item) => [propertyId(read(item)), item]));
    list.items = ids.map((id) => known.get(id) ?? this.doc.createNode(create(id)));
    if (!ids.length && !keepEmpty) this.map.delete(key);
    else if (list !== before) this.map.set(key, list);
  }
}

export class BaseText {
  private readonly doc: Document;
  private readonly layout: ReturnType<typeof layoutOf>;

  constructor(private readonly source: string) {
    this.layout = layoutOf(source);
    this.doc = parseDocument(source, { uniqueKeys: false });
    if (this.doc.errors.length) throw yamlMistake(this.doc.errors[0]);
    if (!isMap(this.doc.contents)) this.doc.contents = new YAMLMap() as Document['contents'];
  }

  private get top(): YAMLMap {
    return this.doc.contents as unknown as YAMLMap;
  }

  // a base that lists no views has a table, which is written down once something about it changes
  private get views(): YAMLSeq {
    const views = this.top.get('views');
    if (isSeq(views) && views.items.length) return views;
    const made = this.doc.createNode([{ type: 'table', name: 'Table' }]) as YAMLSeq;
    this.top.set('views', made);
    return made;
  }

  view(index: number): ViewText {
    const { views } = this;
    const at = views.items[index];
    if (isMap(at)) return new ViewText(this.doc, at);
    const made = this.doc.createNode({ type: 'table' }) as YAMLMap;
    views.items[index] = made;
    return new ViewText(this.doc, made);
  }

  // null means the last place
  addView(view: { [key: string]: YamlValue }, at: number | null = null): this {
    const { items } = this.views;
    items.splice(at ?? items.length, 0, this.doc.createNode(view));
    return this;
  }

  copyView(index: number, name: string): this {
    const { items } = this.views;
    const copy = (items[index] as Node).clone() as YAMLMap;
    copy.set('name', name);
    items.splice(index + 1, 0, copy);
    return this;
  }

  removeView(index: number): this {
    this.views.items.splice(index, 1);
    return this;
  }

  moveView(from: number, to: number): this {
    const { items } = this.views;
    items.splice(to, 0, ...items.splice(from, 1));
    return this;
  }

  setFilters(filters: YamlValue | undefined): this {
    put(this.doc, this.top, 'filters', filters, true);
    return this;
  }

  // what a property is called above its column, nothing goes back to its own name
  setLabel(id: PropertyId, label: string): this {
    const before = this.top.get('properties');
    const all = isMap(before) ? before : new YAMLMap();
    const key = keyFor(all, id) ?? id;
    const config = all.get(key);
    const own = isMap(config) ? config : new YAMLMap();
    put(this.doc, own, 'displayName', label.trim() || undefined);
    if (own.items.length) all.set(key, own);
    else all.delete(key);
    if (all.items.length) putNode(this.top, 'properties', all, 'views');
    else this.top.delete('properties');
    return this;
  }

  // nothing takes the formula away
  setFormula(name: string, text: string | undefined): this {
    const before = this.top.get('formulas');
    const all = isMap(before) ? before : new YAMLMap();
    put(this.doc, all, name, text);
    if (all.items.length) putNode(this.top, 'formulas', all, 'properties', 'summaries', 'views');
    else this.top.delete('formulas');
    return this;
  }

  // takes a formula away with everything the views have about it. what mentions it in another formula is for
  // its writer to change
  removeFormula(name: string): this {
    const id = `formula.${name}`;
    this.setFormula(name, undefined).setLabel(id, '');
    const views = this.top.get('views');
    if (!isSeq(views)) return this;
    for (const map of views.items) if (isMap(map)) new ViewText(this.doc, map).forget(id);
    return this;
  }

  toString(): string {
    const text = this.top.items.length ? this.doc.toString(this.layout) : '';
    return this.source.trim() && !this.source.endsWith('\n') ? text.replace(/\n$/, '') : text;
  }
}

// a property may be written as author and as note.author, whichever is there is the one
function keyFor(map: YAMLMap, id: PropertyId): string | null {
  for (const { key } of map.items) {
    const written = isScalar(key) ? String(key.value) : String(key);
    if (propertyId(written) === id) return written;
  }
  return null;
}

function putFor(
  doc: Document,
  map: YAMLMap,
  id: PropertyId,
  value: YamlValue | undefined,
  fresh: string,
): void {
  put(doc, map, keyFor(map, id) ?? fresh, value);
}

function put(doc: Document, map: YAMLMap, key: string, value: YamlValue | undefined, first = false): void {
  if (isEmpty(value)) return void map.delete(key);
  const before = map.get(key, true);
  // a value on its own is changed where it is, with the comment after it and the quotes around it
  if (isScalar(before) && typeof value !== 'object') before.value = value;
  else if (before !== undefined || !first) map.set(key, doc.createNode(value));
  else map.items.unshift(doc.createPair(key, value));
}

// a new part goes before those that come after it in the files obsidian writes
function putNode(map: YAMLMap, key: string, node: Node, ...before: string[]): void {
  if (map.has(key)) return void map.set(key, node);
  const at = map.items.findIndex(({ key: other }) =>
    before.includes(isScalar(other) ? String(other.value) : String(other)),
  );
  map.set(key, node);
  if (at !== -1) map.items.splice(at, 0, ...map.items.splice(-1));
}

export function editBase(source: string, change: (base: BaseText) => unknown): string {
  const text = new BaseText(source);
  change(text);
  return text.toString();
}
