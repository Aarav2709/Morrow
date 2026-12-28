// the language of obsidian's bases read into a tree: names, texts, numbers, lists, /patterns/, calls and the usual
// operators, the way a small javascript would have them
export type BaseProblem =
  | 'yaml'
  | 'quote'
  | 'pattern'
  | 'character'
  | 'expected'
  | 'endsSoon'
  | 'afterDot'
  | 'unexpected'
  | 'function'
  | 'method'
  | 'call'
  | 'circle'
  | 'filter';

const MISTAKES: Record<BaseProblem, string> = {
  yaml: 'The base is not valid YAML: {name}',
  quote: 'A text in quotes is not closed in “{source}”.',
  pattern: 'A pattern between slashes is not right in “{source}”.',
  character: 'Morrow does not understand “{name}” in “{source}”.',
  expected: 'Expected “{name}” in “{source}”.',
  endsSoon: '“{source}” ends too soon.',
  afterDot: 'A name should follow the dot in “{source}”.',
  unexpected: 'Morrow did not expect “{name}” in “{source}”.',
  function: 'Morrow does not know {name}().',
  method: 'Morrow does not know .{name}().',
  call: 'Only a function can have brackets after it.',
  circle: 'The formula “{name}” needs itself.',
  filter: 'A filter should be an expression, or and, or or not with a list.',
};

// what is wrong with a base. the interface has words of its own for each problem, in the reader's language
export class BaseError extends Error {
  constructor(
    readonly problem: BaseProblem,
    readonly about: { source?: string; name?: string } = {},
  ) {
    super(MISTAKES[problem].replace(/\{(source|name)\}/g, (_, key: 'source' | 'name') => about[key] ?? ''));
  }
}

export type Expr =
  | { type: 'literal'; value: string | number | boolean | null }
  | { type: 'pattern'; value: RegExp }
  | { type: 'name'; name: string }
  | { type: 'member'; object: Expr; name: string }
  | { type: 'call'; callee: Expr; args: Expr[] }
  | { type: 'index'; object: Expr; index: Expr }
  | { type: 'unary'; op: string; value: Expr }
  | { type: 'binary'; op: string; left: Expr; right: Expr }
  | { type: 'list'; items: Expr[] };

type Token = { at: number } & (
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'pattern'; value: RegExp }
  | { kind: 'name'; value: string }
  | { kind: 'op'; value: string }
);

// letters of any language, and signs such as £ or an emoji, but none that mean something in an expression
const NAME = /^(?![+<=>|~^`])[\p{L}\p{S}_](?:(?![+<=>|~^`])[\p{L}\p{M}\p{N}\p{S}_\u200d])*/u;
const DASHED = new RegExp(`${NAME.source}(?:-(?:(?![+<=>|~^\`])[\\p{L}\\p{M}\\p{N}\\p{S}_])+)+`, 'u');

// whether a name can stand in an expression as it is. with a dash in it, it would be read as two
export const isPlainName = (text: string): boolean => NAME.exec(text)?.[0] === text;

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

// the part of a long formula its mistake is in
function near(source: string, at: number): string {
  const [from, to] = [Math.max(0, at - 40), Math.min(source.length, at + 20)];
  const part = source.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from > 0 ? '…' : ''}${part}${to < source.length ? '…' : ''}`;
}

function tokenize(source: string, dashed: ReadonlySet<string>): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    const at = i;
    const rest = source.slice(i);
    if (char === '"' || char === "'") {
      let value = '';
      i++;
      while (i < source.length && source[i] !== char) {
        if (source[i] === '\\' && i + 1 < source.length) {
          i++;
          value += ESCAPES[source[i]!] ?? source[i];
        } else value += source[i];
        i++;
      }
      if (i >= source.length) throw new BaseError('quote', { source: near(source, at) });
      i++;
      tokens.push({ at, kind: 'string', value });
      continue;
    }
    const last = tokens[tokens.length - 1];
    // a slash divides what is before it, with nothing there to divide it starts a pattern
    if (char === '/' && (!last || (last.kind === 'op' && last.value !== ')' && last.value !== ']'))) {
      const pattern = /^\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])+)\/([a-z]*)/.exec(rest);
      if (!pattern) throw new BaseError('pattern', { source: near(source, at) });
      try {
        tokens.push({ at, kind: 'pattern', value: new RegExp(pattern[1]!, pattern[2]) });
      } catch {
        throw new BaseError('pattern', { source: near(source, at) });
      }
      i += pattern[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest);
    if (number) {
      tokens.push({ at, kind: 'number', value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    const name = nameAt(rest, dashed);
    if (name) {
      tokens.push({ at, kind: 'name', value: name });
      i += name.length;
      continue;
    }
    const op = /^(==|!=|>=|<=|&&|\|\||[-+*/%<>!().,[\]])/.exec(rest);
    if (!op)
      throw new BaseError('character', {
        source: near(source, at),
        name: String.fromCodePoint(source.codePointAt(i)!),
      });
    tokens.push({ at, kind: 'op', value: op[0] });
    i += op[0].length;
  }
  return tokens;
}

// due-date is one name when something in the vault is called that, otherwise it takes date from due
function nameAt(text: string, dashed: ReadonlySet<string>): string | null {
  let long = DASHED.exec(text)?.[0];
  while (long?.includes('-')) {
    if (dashed.has(long.toLowerCase())) return long;
    long = long.slice(0, long.lastIndexOf('-'));
  }
  return NAME.exec(text)?.[0] ?? null;
}

const PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '>': 4,
  '<=': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};

const NONE: ReadonlySet<string> = new Set();
const known = new Map<string, Expr>();

// dashed are the names with a dash in them that the vault has, in small letters
export function parseExpression(source: string, dashed: ReadonlySet<string> = NONE): Expr {
  const names = source.includes('-')
    ? [...dashed].filter((name) => source.toLowerCase().includes(name)).join()
    : '';
  const key = `${names}\n${source}`;
  const cached = known.get(key);
  if (cached) return cached;
  const result = parse(source, dashed);
  // each letter typed in a formula is an expression of its own, they are not all kept
  if (known.size > 2000) known.clear();
  known.set(key, result);
  return result;
}

function parse(source: string, dashed: ReadonlySet<string>): Expr {
  const tokens = tokenize(source, dashed);
  let position = 0;
  const peek = () => tokens[position];
  const isOp = (value: string) => peek()?.kind === 'op' && peek()!.value === value;
  const here = (token: Token | undefined) => near(source, token?.at ?? source.length);
  const expect = (value: string) => {
    if (!isOp(value)) throw new BaseError('expected', { source: here(peek()), name: value });
    position++;
  };
  const listUntil = (end: string): Expr[] => {
    const items: Expr[] = [];
    while (!isOp(end)) {
      items.push(expression(0));
      if (!isOp(end)) expect(',');
    }
    position++;
    return items;
  };
  const primary = (): Expr => {
    const token = tokens[position++];
    if (!token) throw new BaseError('endsSoon', { source: here(token) });
    if (token.kind === 'number' || token.kind === 'string') return { type: 'literal', value: token.value };
    if (token.kind === 'pattern') return { type: 'pattern', value: token.value };
    if (token.kind === 'name') {
      if (token.value === 'true' || token.value === 'false')
        return { type: 'literal', value: token.value === 'true' };
      if (token.value === 'null' || token.value === 'undefined') return { type: 'literal', value: null };
      return { type: 'name', name: token.value };
    }
    if (token.value === '(') {
      const inner = expression(0);
      expect(')');
      return inner;
    }
    if (token.value === '[') return { type: 'list', items: listUntil(']') };
    if (token.value === '!' || token.value === '-')
      return { type: 'unary', op: token.value, value: postfix(primary()) };
    throw new BaseError('unexpected', { source: here(token), name: token.value });
  };
  const postfix = (start: Expr): Expr => {
    let node = start;
    for (;;) {
      if (isOp('.')) {
        position++;
        const name = tokens[position++];
        if (name?.kind !== 'name') throw new BaseError('afterDot', { source: here(name) });
        node = { type: 'member', object: node, name: name.value };
      } else if (isOp('(')) {
        position++;
        node = { type: 'call', callee: node, args: listUntil(')') };
      } else if (isOp('[')) {
        position++;
        const index = expression(0);
        expect(']');
        node = { type: 'index', object: node, index };
      } else return node;
    }
  };
  const expression = (minimum: number): Expr => {
    let left = postfix(primary());
    for (;;) {
      const token = peek();
      const op = token?.kind === 'op' ? token.value : null;
      const precedence = op ? PRECEDENCE[op] : undefined;
      if (!op || precedence === undefined || precedence < minimum) return left;
      position++;
      const right = expression(precedence + 1);
      left = { type: 'binary', op, left, right };
    }
  };
  const result = expression(0);
  const extra = peek();
  if (extra) throw new BaseError('unexpected', { source: here(extra), name: String(extra.value) });
  return result;
}
