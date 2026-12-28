// obsidian's bases: views of the files in a vault, filtered, sorted, grouped and laid out as a table, cards, a list
// or a board, written as yaml. morrow reads the same yaml in .base files and ```base blocks, so what was made in
// obsidian shows here too
import { isRecord } from '../doc';
import type { PageId } from '../model';
import { readDefinition, readPropertyId } from './definition';
import type { BaseDefinition, PropertyId, ViewDefinition } from './definition';
import { attempt, evaluate, formula, Program } from './evaluate';
import type { BaseOptions, Scope } from './evaluate';
import { BaseError } from './expression';
import { isTotal, TOTALS } from './totals';
import { compare, identity, isBlank, truthy } from './values';
import type { Value } from './values';
import type { Entry, Vault } from './vault';

export interface BaseColumn {
  id: PropertyId;
  label: string;
}

export interface BaseRow {
  key: string;
  // null for a file that is not a page, a picture for one
  pageId: PageId | null;
  path: string;
  // what a property has for it, worked out when it is asked for
  value(id: PropertyId): Value;
}

export interface BaseGroup {
  key: string;
  value: Value;
  rows: BaseRow[];
}

export interface BaseView {
  definition: ViewDefinition;
  columns: BaseColumn[];
  rows: BaseRow[];
  // null when the view is not grouped
  groups: BaseGroup[] | null;
  // how many there are without its limit
  found: number;
  error: BaseError | null;
}

type Test = (scope: Scope) => boolean;

// a filter is an expression, or and, or and not with a list of them. one with nothing in it lets everything through
function readFilter(filter: unknown, program: Program): Test | null {
  if (filter === null || filter === undefined || (typeof filter === 'string' && !filter.trim())) return null;
  if (Array.isArray(filter)) return readFilter({ and: filter }, program);
  if (isRecord(filter)) {
    const tests = Object.entries(filter).flatMap(([key, list]): Test[] => {
      if (key !== 'and' && key !== 'or' && key !== 'not') throw new BaseError('filter');
      const parts = (Array.isArray(list) ? list : [list]).flatMap((item) => readFilter(item, program) ?? []);
      if (!parts.length) return [];
      if (key === 'and') return [(scope) => parts.every((test) => test(scope))];
      if (key === 'or') return [(scope) => parts.some((test) => test(scope))];
      return [(scope) => !parts.some((test) => test(scope))];
    });
    return tests.length ? (scope) => tests.every((test) => test(scope)) : null;
  }
  const expression = program.expression(String(filter));
  return (scope) => truthy(evaluate(expression, scope));
}

export function columnLabel(id: PropertyId, definition: Pick<BaseDefinition, 'names'>): string {
  if (definition.names[id]) return definition.names[id];
  const { source, name } = readPropertyId(id);
  if (source === 'file' && (name === 'name' || name === 'basename')) return 'Name';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

class Row implements BaseRow {
  constructor(
    private readonly entry: Entry,
    private readonly scope: Scope,
  ) {}

  get key(): string {
    return this.entry.key;
  }

  get pageId(): PageId | null {
    return this.entry.page?.id ?? null;
  }

  get path(): string {
    return this.entry.path;
  }

  value(id: PropertyId): Value {
    const { source, name } = readPropertyId(id);
    if (source === 'note') return this.entry.property(name);
    if (source === 'formula') return formula(name, this.scope);
    // the one place where a note's name goes without its .md
    return name === 'name' ? this.entry.name : (this.entry.field(name) ?? null);
  }
}

// rows without a value are last whichever way the others go
function inOrder(a: Value, b: Value, direction: 'ASC' | 'DESC'): number {
  if (isBlank(a) || isBlank(b)) return Number(isBlank(a)) - Number(isBlank(b));
  return direction === 'DESC' ? compare(b, a) : compare(a, b);
}

export class Base {
  readonly definition: BaseDefinition;
  private readonly program: Program;

  // fails with a BaseError when the yaml can not be read at all
  constructor(
    source: string,
    private readonly vault: Vault,
    options: BaseOptions = {},
  ) {
    this.definition = readDefinition(source);
    this.program = new Program(vault, this.definition.formulas, options);
  }

  view(index: number): BaseView {
    const definition = this.definition.views[index]!;
    const order = definition.order?.length ? definition.order : ['file.name'];
    const columns = order.map((id) => ({ id, label: columnLabel(id, this.definition) }));
    try {
      const { rows, found } = this.rows(definition);
      return { definition, columns, rows, groups: this.groups(rows, definition), found, error: null };
    } catch (error) {
      if (!(error instanceof BaseError)) throw error;
      return { definition, columns, rows: [], groups: null, found: 0, error };
    }
  }

  private rows({ filters, sort, limit }: ViewDefinition): { rows: BaseRow[]; found: number } {
    const { program, vault } = this;
    const tests = [this.definition.filters, filters].flatMap((filter) => readFilter(filter, program) ?? []);
    let rows: BaseRow[] = [];
    for (const entry of vault.entries) {
      const scope: Scope = { program, entry };
      if (tests.every((test) => test(scope))) rows.push(new Row(entry, scope));
    }
    if (sort.length)
      rows = rows
        .map((row) => ({ row, by: sort.map(({ property }) => row.value(property)) }))
        .sort((a, b) => {
          for (const [at, { direction }] of sort.entries()) {
            const difference = inOrder(a.by[at]!, b.by[at]!, direction);
            if (difference) return difference;
          }
          return 0;
        })
        .map(({ row }) => row);
    return { rows: limit ? rows.slice(0, limit) : rows, found: rows.length };
  }

  private groups(rows: BaseRow[], { groupBy, groupOrder }: ViewDefinition): BaseGroup[] | null {
    if (!groupBy) return null;
    const groups = new Map<string, BaseGroup>();
    for (const row of rows) {
      const value = row.value(groupBy.property);
      const key = identity(value);
      const group = groups.get(key);
      if (group) group.rows.push(row);
      else groups.set(key, { key, value: key ? value : null, rows: [row] });
    }
    // the groups a view names are the ones it shows, also when nothing is in them
    if (groupOrder)
      return groupOrder.map((written) => {
        const value = this.vault.read(written);
        const key = identity(value);
        return groups.get(key) ?? { key, value: key ? value : null, rows: [] };
      });
    return [...groups.values()].sort((a, b) => inOrder(a.value, b.value, groupBy.direction));
  }

  // the groups there would be if the view named none
  allGroups(rows: BaseRow[], view: ViewDefinition): BaseGroup[] {
    return this.groups(rows, { ...view, groupOrder: null }) ?? [];
  }

  // what every file has for a property, also those the filters leave out
  *values(id: PropertyId): Generator<Value> {
    const { program } = this;
    for (const entry of this.vault.entries) yield new Row(entry, { program, entry }).value(id);
  }

  // what a formula that is still being written gives for a row, or for any file. it fails with what is wrong
  tryFormula(source: string, row?: BaseRow): Value {
    const { program, vault } = this;
    const expression = program.expression(source);
    const entry = vault.entries.find((item) => !row || item.key === row.key);
    return entry ? evaluate(expression, { program, entry }) : null;
  }

  // what stands under a column: a total by its name, or one the base has a formula for
  total(name: string, values: Value[]): Value {
    const own = this.definition.summaries[name];
    if (own === undefined) return isTotal(name) ? TOTALS[name](values) : null;
    const { program } = this;
    return attempt(() => evaluate(program.expression(own), { program, entry: null, names: { values } }));
  }
}
