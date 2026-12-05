// The GitHub Actions expression subset that the ci workflow stubs use. A construct outside the
// subset is a parse error, so the runner
// refuses a workflow it would misread instead of guessing.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The status functions. `cancelled()` is not in the subset: a local run is never cancelled. */
const STATUS_FUNCTIONS = new Set(['success', 'failure', 'always']);
/** Every function the subset knows, with its argument count (min, max). */
const FUNCTIONS: Record<string, [number, number]> = {
  success: [0, 0],
  failure: [0, 0],
  always: [0, 0],
  contains: [2, 2],
  startsWith: [2, 2],
  format: [1, Number.POSITIVE_INFINITY],
  toJSON: [1, 1],
  fromJSON: [1, 1],
};
const TWO_CHAR = new Set(['==', '!=', '&&', '||']);
const ONE_CHAR = new Set(['(', ')', '[', ']', '.', ',', '!']);
const JSON_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

interface Lexeme {
  t: 'str' | 'num' | 'id' | 'op';
  v: string | number;
}

export type Node =
  | { type: 'lit'; value: string | number | boolean | null }
  | { type: 'ctx'; name: string }
  | { type: 'prop'; obj: Node; name: string }
  | { type: 'index'; obj: Node; key: Node }
  | { type: 'not'; expr: Node }
  | { type: 'and' | 'or' | 'eq' | 'ne'; left: Node; right: Node }
  | { type: 'call'; name: string; args: Node[] };

/** The contexts an expression reads, and the status of the steps or jobs before it. */
export interface Scope {
  contexts: Record<string, unknown>;
  status: { success(): boolean; failure(): boolean };
}

function exprError(message: string, src: string): LaunchwrightError {
  return new LaunchwrightError('ci.expr', `${message} in: ${src}`, { context: { expression: src } });
}

function tokenize(src: string): Lexeme[] {
  const tokens: Lexeme[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i += 1;
    } else if (c === "'") {
      const [value, end] = readString(src, i);
      tokens.push({ t: 'str', v: value });
      i = end;
    } else if (TWO_CHAR.has(src.slice(i, i + 2))) {
      tokens.push({ t: 'op', v: src.slice(i, i + 2) });
      i += 2;
    } else if (ONE_CHAR.has(c)) {
      tokens.push({ t: 'op', v: c });
      i += 1;
    } else {
      const rest = src.slice(i);
      const num = /^-?\d+(\.\d+)?/.exec(rest);
      const id = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(rest);
      const m = num ?? id;
      if (!m) throw exprError(`unsupported character ${JSON.stringify(c)} at ${i}`, src);
      tokens.push(num ? { t: 'num', v: Number(m[0]) } : { t: 'id', v: m[0] });
      i += m[0].length;
    }
  }
  return tokens;
}

/** A single-quoted literal. `''` is the one escape. */
function readString(src: string, start: number): [string, number] {
  let value = '';
  let j = start + 1;
  for (;;) {
    if (j >= src.length) throw exprError('unterminated string', src);
    if (src[j] !== "'") {
      value += src[j];
      j += 1;
    } else if (src[j + 1] === "'") {
      value += "'";
      j += 2;
    } else {
      return [value, j + 1];
    }
  }
}

/** Recursive descent: `||` < `&&` < `==` `!=` < `!` < postfix. */
class Parser {
  private readonly tokens: Lexeme[];
  private pos = 0;

  constructor(private readonly src: string) {
    this.tokens = tokenize(src);
  }

  private peek(t: Lexeme['t'], v?: string): Lexeme | undefined {
    const tok = this.tokens[this.pos];
    return tok !== undefined && tok.t === t && (v === undefined || tok.v === v) ? tok : undefined;
  }

  private take(t: Lexeme['t'], v?: string): Lexeme {
    const tok = this.peek(t, v);
    if (!tok) throw exprError(`expected ${v ?? t} at token ${this.pos}`, this.src);
    this.pos += 1;
    return tok;
  }

  parse(): Node {
    if (this.tokens.length === 0) throw exprError('empty expression', this.src);
    const node = this.or();
    if (this.pos !== this.tokens.length) throw exprError('trailing tokens', this.src);
    return node;
  }

  private or(): Node {
    let left = this.and();
    while (this.peek('op', '||')) {
      this.pos += 1;
      left = { type: 'or', left, right: this.and() };
    }
    return left;
  }

  private and(): Node {
    let left = this.equality();
    while (this.peek('op', '&&')) {
      this.pos += 1;
      left = { type: 'and', left, right: this.equality() };
    }
    return left;
  }

  private equality(): Node {
    let left = this.unary();
    while (this.peek('op', '==') || this.peek('op', '!=')) {
      const op = String(this.take('op').v);
      left = { type: op === '==' ? 'eq' : 'ne', left, right: this.unary() };
    }
    return left;
  }

  private unary(): Node {
    if (this.peek('op', '!')) {
      this.pos += 1;
      return { type: 'not', expr: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Node {
    let node = this.primary();
    for (;;) {
      if (this.peek('op', '.')) {
        this.pos += 1;
        node = { type: 'prop', obj: node, name: String(this.take('id').v) };
      } else if (this.peek('op', '[')) {
        this.pos += 1;
        const key = this.or();
        this.take('op', ']');
        node = { type: 'index', obj: node, key };
      } else {
        return node;
      }
    }
  }

  private primary(): Node {
    const lit = this.peek('str') ?? this.peek('num');
    if (lit) {
      this.pos += 1;
      return { type: 'lit', value: lit.v };
    }
    if (this.peek('op', '(')) {
      this.pos += 1;
      const node = this.or();
      this.take('op', ')');
      return node;
    }
    const name = String(this.take('id').v);
    if (name === 'true' || name === 'false') return { type: 'lit', value: name === 'true' };
    if (name === 'null') return { type: 'lit', value: null };
    if (!this.peek('op', '(')) return { type: 'ctx', name };
    const arity = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!arity) throw exprError(`unsupported function ${name}()`, this.src);
    this.pos += 1;
    const args: Node[] = [];
    while (!this.peek('op', ')')) {
      if (args.length > 0) this.take('op', ',');
      args.push(this.or());
    }
    this.pos += 1;
    if (args.length < arity[0] || args.length > arity[1]) throw exprError(`${name}() takes ${arity[0] === arity[1] ? arity[0] : `at least ${arity[0]}`} arguments`, this.src);
    return { type: 'call', name, args };
  }
}

/** Parses one expression body (the text inside `${{ }}`). Throws LaunchwrightError `ci.expr`. */
export function parseExpression(src: string): Node {
  return new Parser(src).parse();
}

/** GitHub's coercion for a comparison across types: null 0, booleans 1 or 0, text a number or NaN. */
function toNumber(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return v === '' ? 0 : JSON_NUMBER.test(v.trim()) ? Number(v) : Number.NaN;
  return Number.NaN;
}

/** GitHub's `==`: text compares without case, mixed types compare as numbers. */
export function looseEquals(a: unknown, b: unknown): boolean {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  if (typeof x === 'string' && typeof y === 'string') return x.toLowerCase() === y.toLowerCase();
  if (x !== null && y !== null && typeof x === typeof y) return x === y;
  return toNumber(x) === toNumber(y);
}

/** GitHub's truthiness: `false`, `0`, `''` and `null` are false. Everything else is true. */
export function truthy(v: unknown): boolean {
  return !(v === null || v === undefined || v === false || v === 0 || v === '');
}

function member(obj: unknown, key: string): unknown {
  if (obj === null || obj === undefined || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  if (Object.hasOwn(rec, key)) return rec[key] ?? null;
  const lower = key.toLowerCase();
  const hit = Object.keys(rec).find((k) => k.toLowerCase() === lower);
  return hit === undefined ? null : (rec[hit] ?? null);
}

/** What a value becomes inside text: null is empty, a number or boolean is its text. */
export function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') throw new LaunchwrightError('ci.expr', 'a structure cannot be put into text; use toJSON()');
  return String(v);
}

export function evaluate(node: Node, scope: Scope): unknown {
  switch (node.type) {
    case 'lit':
      return node.value;
    case 'ctx':
      if (!Object.hasOwn(scope.contexts, node.name)) {
        throw new LaunchwrightError('ci.expr', `unknown context: ${node.name}`, { context: { name: node.name } });
      }
      return scope.contexts[node.name];
    case 'prop':
      return member(evaluate(node.obj, scope), node.name);
    case 'index':
      return member(evaluate(node.obj, scope), toText(evaluate(node.key, scope)));
    case 'not':
      return !truthy(evaluate(node.expr, scope));
    case 'and': {
      const left = evaluate(node.left, scope);
      return truthy(left) ? evaluate(node.right, scope) : left;
    }
    case 'or': {
      const left = evaluate(node.left, scope);
      return truthy(left) ? left : evaluate(node.right, scope);
    }
    case 'eq':
      return looseEquals(evaluate(node.left, scope), evaluate(node.right, scope));
    case 'ne':
      return !looseEquals(evaluate(node.left, scope), evaluate(node.right, scope));
    case 'call':
      return call(node, scope);
  }
}

/** `format('{0} and {1}', a, b)`. `{{` and `}}` are literal braces. */
function format(template: string, args: unknown[]): string {
  return template.replace(/\{\{|\}\}|\{(\d+)\}/g, (m, index: string | undefined) => {
    if (m === '{{') return '{';
    if (m === '}}') return '}';
    const i = Number(index);
    if (i >= args.length) throw new LaunchwrightError('ci.expr', `format() has no argument {${i}}`);
    return toText(args[i]);
  });
}

function call(node: Extract<Node, { type: 'call' }>, scope: Scope): unknown {
  if (STATUS_FUNCTIONS.has(node.name)) {
    if (node.name === 'always') return true;
    return node.name === 'success' ? scope.status.success() : scope.status.failure();
  }
  const args = node.args.map((a) => evaluate(a, scope));
  switch (node.name) {
    case 'contains': {
      const [search, item] = args;
      if (Array.isArray(search)) return search.some((v) => looseEquals(v, item));
      return toText(search).toLowerCase().includes(toText(item).toLowerCase());
    }
    case 'startsWith':
      return toText(args[0]).toLowerCase().startsWith(toText(args[1]).toLowerCase());
    case 'format':
      return format(toText(args[0]), args.slice(1));
    case 'toJSON':
      return JSON.stringify(args[0] ?? null, null, 2);
    case 'fromJSON':
      try {
        return JSON.parse(toText(args[0])) as unknown;
      } catch (err) {
        throw new LaunchwrightError('ci.expr', 'fromJSON() got text that is not JSON', { cause: err });
      }
    default:
      throw new LaunchwrightError('ci.expr', `unsupported function ${node.name}()`);
  }
}

const PLACEHOLDER = /\$\{\{([\s\S]*?)\}\}/g;

/** Every `${{ }}` body in a text, in order. */
export function expressionsIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => (m[1] as string).trim());
}

/** Replaces each `${{ }}` in `text` with the text of its value. */
export function interpolate(text: string, scope: Scope): string {
  return text.replace(PLACEHOLDER, (_, body: string) => toText(evaluate(parseExpression(body.trim()), scope)));
}

/** True when the expression calls a status function. An `if:` without one gets `success() &&`. */
export function mentionsStatusFunction(src: string): boolean {
  return /\b(success|failure|always)\s*\(/.test(src);
}

/** The bare expression of an `if:`, with one optional `${{ }}` wrapper removed. */
export function conditionSource(src: unknown): string {
  const trimmed = String(src).trim();
  const wrapped = /^\$\{\{([\s\S]*)\}\}$/.exec(trimmed);
  return (wrapped ? (wrapped[1] as string) : trimmed).trim();
}
