// Prompt files: one folder per project, one loader, one hash per call.
//
// `<feature>/<name>.prompt` is a call: YAML frontmatter, then one block per role (`system`, `user`).
// `<feature>/_<name>.prompt` is a fragment that a call includes. `<feature>/<name>.yaml` is a table
// of wording. `<feature>/<name>.json` is an output schema. Python reads the same folder with Jinja2;
// TS renders with nunjucks, held to the subset that both engines render the same way.
import { type Dirent, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative as relativePath, resolve, sep } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { pathKindSync, sha256 } from '@launchwrighthq/kernel/fs';
import nunjucks from 'nunjucks';
import { parse as parseYaml } from 'yaml';

export const ROLES = ['system', 'user'] as const;
export type Role = (typeof ROLES)[number];
export const PROMPT = '.prompt';
export const TABLE = '.yaml';
export const SCHEMA = '.json';
export const HASH_CHARS = 12;

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONT = /^---\n([\s\S]*?\n)---\n/;
const END = /\n(\{%-?\s*endblock\b)/g;
const CALL_KEYS = new Set(['description', 'reads', 'schema', 'service', 'task', 'variables']);
const FRAGMENT_KEYS = new Set(['description', 'variables']);

/** A prompt name, file or render that the format refuses. */
export class PromptError extends LaunchwrightError {
  constructor(message: string, context: Record<string, unknown> = {}) {
    super('llm.prompt', message, { context });
  }
}

/** One message of a rendered call. */
export interface PromptMessage {
  role: Role;
  content: string;
}

/**
 * What a model call sends, and the facts its ledger row keeps: the call name and its hash.
 * `task` is the routing task of the call (frontmatter `task`, else `service`). `schema` is the
 * parsed output schema when the call names one.
 */
export interface RenderedPrompt {
  name: string;
  hash: string;
  task: string;
  messages: PromptMessage[];
  schema?: Record<string, unknown>;
}

interface Parsed {
  name: string;
  front: Record<string, unknown>;
  body: string;
  root: any;
}

// nunjucks/src/nodes: the node classes carry `typename`.
const typeOf = (n: any): string => (n && typeof n === 'object' ? String(n.typename ?? '') : '');

/** Statements outside the format (variables, if, for, include), with the word a fault names. */
const STATEMENT_KINDS: Record<string, string> = {
  Set: 'set',
  Macro: 'macro',
  Caller: 'macro',
  Import: 'import',
  FromImport: 'import',
  Extends: 'extends',
  Super: 'super',
  Switch: 'switch',
  Capture: 'filter',
  CallExtension: 'extension',
  CallExtensionAsync: 'extension',
  IfAsync: 'if',
  AsyncEach: 'for',
  AsyncAll: 'for',
};

function children(n: any): any[] {
  if (!n || typeof n !== 'object') return [];
  if (Array.isArray(n)) return n;
  if (Array.isArray(n.children)) return n.children;
  const out: any[] = [];
  for (const f of (n.fields as string[] | undefined) ?? []) {
    const v = n[f];
    if (v && typeof v === 'object') out.push(v);
  }
  return out;
}

function walk(n: any, visit: (node: any) => void): void {
  if (!n || typeof n !== 'object') return;
  visit(n);
  for (const c of children(n)) walk(c, visit);
}

function splitFront(text: string, where: string): { front: Record<string, unknown>; body: string } {
  const found = FRONT.exec(text);
  if (!found) throw new PromptError(`${where}: no YAML frontmatter between two --- lines`, { file: where });
  let front: unknown;
  try {
    front = parseYaml(found[1] as string);
  } catch (cause) {
    throw new PromptError(`${where}: the frontmatter does not parse (${cause instanceof Error ? cause.name : 'Error'})`, { file: where });
  }
  if (!front || typeof front !== 'object' || Array.isArray(front)) throw new PromptError(`${where}: the frontmatter is not a mapping`, { file: where });
  return { front: front as Record<string, unknown>, body: text.slice(found[0].length).replace(END, '$1') };
}

/**
 * Removes `{# ... #}` comments the way Jinja2 with `trim_blocks` and `lstrip_blocks` does: the
 * whitespace before a comment that starts its line goes, and the newline after it goes. `{#-` and
 * `-#}` remove all whitespace on that side. nunjucks trims only after block tags, so the loader does it.
 */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const start = src.indexOf('{#', i);
    if (start < 0) {
      out += src.slice(i);
      break;
    }
    let before = src.slice(i, start);
    const end = src.indexOf('#}', start + 2);
    if (end < 0) throw new PromptError('a comment is not closed');
    const dashLeft = src[start + 2] === '-';
    const dashRight = src[end - 1] === '-';
    if (dashLeft) before = before.replace(/\s+$/, '');
    else {
      const tail = before.slice(before.lastIndexOf('\n') + 1);
      const atLineStart = before.includes('\n') || out === '' || out.endsWith('\n');
      if (atLineStart && /^[ \t]*$/.test(tail)) before = before.slice(0, before.length - tail.length);
    }
    out += before;
    i = end + 2;
    if (dashRight) while (i < src.length && /\s/.test(src[i] as string)) i += 1;
    else if (src[i] === '\n') i += 1;
    else if (src[i] === '\r' && src[i + 1] === '\n') i += 2;
  }
  return out;
}

/** The disk reads of a prompt library. A test passes a copy that counts them. */
export interface PromptDisk {
  read(path: string): Buffer;
  list(dir: string): Dirent[];
  kind(path: string): string;
}

export const NODE_DISK: PromptDisk = {
  read: (path) => readFileSync(path),
  list: (dir) => readdirSync(dir, { withFileTypes: true }),
  kind: (path) => pathKindSync(path),
};

/**
 * A prompt folder: the files on disk, with optional overrides (from `llm_prompts`) in their place.
 * The library reads each file and walks the folder once, and keeps each loaded call by name. A
 * change on disk shows in a new library. An override change makes a new library through `withOverrides`.
 */
export class PromptLibrary {
  readonly env: nunjucks.Environment;
  private readonly overrides: Map<string, string>;
  private readonly bytes = new Map<string, Buffer>();
  private readonly kinds = new Map<string, string>();
  private readonly calls = new Map<string, PromptCall>();
  private listed: string[] | undefined;

  constructor(
    readonly root: string,
    overrides: Record<string, string> | Map<string, string> = {},
    private readonly disk: PromptDisk = NODE_DISK,
  ) {
    this.overrides = overrides instanceof Map ? new Map(overrides) : new Map(Object.entries(overrides));
    const loader = {
      getSource: (name: string) => {
        if (!name.endsWith(PROMPT) || !this.exists(name)) throw new PromptError(`template not found: ${name}`, { file: name });
        const body = splitFront(this.text(name), name).body;
        return { src: stripComments(body).replace(/\n$/, ''), path: name, noCache: true };
      },
    };
    this.env = new nunjucks.Environment(loader as unknown as nunjucks.ILoader, { autoescape: false, throwOnUndefined: true, trimBlocks: true, lstripBlocks: true });
  }

  /** The same folder with more overrides: `relative` path to file text. */
  withOverrides(overrides: Record<string, string> | Map<string, string>): PromptLibrary {
    const merged = new Map(this.overrides);
    for (const [k, v] of overrides instanceof Map ? overrides : Object.entries(overrides)) merged.set(k, v);
    return new PromptLibrary(this.root, merged, this.disk);
  }

  private inside(relative: string): string {
    const path = resolve(this.root, relative);
    const rel = relativePath(resolve(this.root), path);
    if (rel.startsWith('..') || rel === '' || resolve(rel) === rel) throw new PromptError(`'${relative}' is outside the prompt folder`, { file: relative });
    return path;
  }

  exists(relative: string): boolean {
    if (this.overrides.has(relative)) return true;
    const path = this.inside(relative);
    const kind = this.kinds.get(path) ?? this.disk.kind(path);
    this.kinds.set(path, kind);
    return kind === 'file';
  }

  /** The bytes of a file: the override when there is one. A file on disk is read once per library. */
  read(relative: string): Buffer {
    const o = this.overrides.get(relative);
    if (o !== undefined) return Buffer.from(o, 'utf8');
    const path = this.inside(relative);
    const held = this.bytes.get(path);
    if (held !== undefined) return held;
    const data = this.disk.read(path);
    this.bytes.set(path, data);
    return data;
  }

  text(relative: string): string {
    return this.read(relative).toString('utf8');
  }

  /** Every file of the folder, relative, with `/`, sorted. The folder is walked once per library. */
  files(): string[] {
    if (this.listed !== undefined) return [...this.listed];
    const out = new Set<string>(this.overrides.keys());
    const visit = (dir: string): void => {
      if (this.disk.kind(dir) === 'missing') return;
      for (const e of this.disk.list(dir)) {
        if (e.name.startsWith('.') || e.name === '__pycache__') continue;
        const full = join(dir, e.name);
        if (e.isDirectory()) visit(full);
        else if (e.isFile() && !e.name.endsWith('.py') && !e.name.endsWith('.pyc')) out.add(relativePath(this.root, full).split(sep).join('/'));
      }
    };
    visit(this.root);
    this.listed = [...out].sort();
    return [...this.listed];
  }

  /** Every call name, sorted: a `.prompt` file whose name starts with no `_`. */
  names(): string[] {
    return this.files()
      .filter((f) => f.endsWith(PROMPT) && !posix.basename(f).startsWith('_'))
      .map((f) => f.slice(0, -PROMPT.length))
      .sort();
  }

  parsed(relative: string): Parsed {
    const { front, body } = splitFront(this.text(relative), relative);
    let root: any;
    try {
      root = (nunjucks as any).parser.parse(stripComments(body), [], { trimBlocks: true, lstripBlocks: true });
    } catch (cause) {
      throw new PromptError(`${relative}: ${messageOf(cause).split('\n')[0]}`, { file: relative });
    }
    return { name: relative, front, body, root };
  }

  /** A wording table, `chat/tone` for `chat/tone.yaml`. */
  table(name: string): unknown {
    return parseYaml(this.text(name + TABLE));
  }

  /**
   * The call `name`, as `chat/reply`. Refuses an unknown name, a fragment and a bad file. A loaded
   * call stays in this library, so a second load reads no file.
   */
  load(name: string): PromptCall {
    const held = this.calls.get(name);
    if (held !== undefined) return held;
    if (!this.names().includes(name)) throw new PromptError(`no prompt call is named '${name}'`, { name });
    const faults = this.check(name + PROMPT);
    if (faults.length > 0) throw new PromptError(`${name}: ${faults.join('; ')}`, { name, faults });
    const call = new PromptCall(this, name);
    this.calls.set(name, call);
    return call;
  }

  /** Every fault of one file against the format, empty when it passes. */
  check(relative: string): string[] {
    return [...new Set(faultsOf(this, relative))];
  }

  /** Every fault of every file of the folder. */
  checkAll(): string[] {
    return this.files().flatMap((f) => this.check(f));
  }
}

function* faultsOf(lib: PromptLibrary, relative: string): Generator<string> {
  const parts = relative.split('/');
  const base = parts.at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/^_/, '');
  const ext = dot > 0 ? base.slice(dot) : '';
  if (parts.length !== 2 || !NAME.test(parts[0] as string) || !NAME.test(stem)) yield `${relative}: a file is <feature>/<name>, both lowercase words joined by -`;
  if (ext === TABLE || ext === SCHEMA) {
    try {
      if (ext === TABLE) parseYaml(lib.text(relative));
      else JSON.parse(lib.text(relative));
    } catch (cause) {
      yield `${relative}: does not parse (${cause instanceof Error ? cause.name : 'Error'})`;
    }
    return;
  }
  if (ext !== PROMPT) {
    yield `${relative}: only .prompt, .yaml and .json files belong in the prompt folder`;
    return;
  }
  let parsed: Parsed;
  try {
    parsed = lib.parsed(relative);
  } catch (err) {
    yield messageOf(err);
    return;
  }
  const fragment = base.startsWith('_');
  yield* frontFaults(lib, parsed, fragment);
  yield* treeFaults(lib, parsed, fragment);
  const declared = new Set(Object.keys(declaredOf(parsed.front)));
  const used = usedVariables(lib, parsed.root);
  for (const name of [...used].filter((n) => !declared.has(n)).sort()) yield `${relative}: uses '${name}', which its frontmatter does not declare`;
  for (const name of [...declared].filter((n) => !used.has(n)).sort()) yield `${relative}: declares '${name}', which no line uses`;
}

const oneLine = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '' && !v.trim().includes('\n');

function* frontFaults(lib: PromptLibrary, parsed: Parsed, fragment: boolean): Generator<string> {
  const { front, name: where } = parsed;
  const allowed = fragment ? FRAGMENT_KEYS : CALL_KEYS;
  for (const key of Object.keys(front).filter((k) => !allowed.has(k)).sort()) yield `${where}: the frontmatter may not carry '${key}'`;
  if (!oneLine(front['description'])) yield `${where}: description is one line of text`;
  if (!fragment) {
    if (front['service'] === undefined && front['task'] === undefined) yield `${where}: a call names its service or its task`;
    for (const key of ['service', 'task']) if (front[key] !== undefined && !oneLine(front[key])) yield `${where}: ${key} is one line of text`;
  }
  const variables = front['variables'] ?? {};
  if (typeof variables !== 'object' || variables === null || Array.isArray(variables) || !Object.values(variables).every((v) => typeof v === 'string' && v.trim() !== '')) {
    yield `${where}: variables maps each name to a one-line meaning`;
  }
  const schema = front['schema'];
  if (schema !== undefined && (typeof schema !== 'string' || posix.dirname(schema) !== posix.dirname(where) || !safeExists(lib, schema + SCHEMA))) {
    yield `${where}: schema names a .json file beside it, as <feature>/<name>`;
  }
  const reads = front['reads'] ?? [];
  if (!Array.isArray(reads) || !reads.every((f) => typeof f === 'string' && (f.endsWith(PROMPT) || f.endsWith(TABLE)) && safeExists(lib, f))) {
    yield `${where}: reads lists the fragments and tables that code renders into this call, as <feature>/<file>`;
  }
}

function safeExists(lib: PromptLibrary, relative: string): boolean {
  try {
    return lib.exists(relative);
  } catch (err) {
    if (err instanceof PromptError) return false;
    throw err;
  }
}

/** The constant that a `table("...")` call names, or undefined for any other call. */
function tableName(call: any): string | undefined {
  if (typeOf(call.name) !== 'Symbol' || call.name.value !== 'table') return undefined;
  const args = call.args?.children ?? [];
  if (args.length !== 1 || typeOf(args[0]) !== 'Literal' || typeof args[0].value !== 'string') return undefined;
  return args[0].value as string;
}

function includeTarget(node: any): string | undefined {
  return typeOf(node.template) === 'Literal' && typeof node.template.value === 'string' ? node.template.value : undefined;
}

function* treeFaults(lib: PromptLibrary, parsed: Parsed, fragment: boolean): Generator<string> {
  const { name: where, root } = parsed;
  const found: string[] = [];
  walk(root, (n) => {
    const t = typeOf(n);
    const line = (n.lineno ?? 0) + 1;
    if (STATEMENT_KINDS[t]) found.push(`${where}: line ${line}: \`${STATEMENT_KINDS[t]}\` is outside the format (variables, if, for, include)`);
    else if (t === 'Filter') found.push(`${where}: line ${line}: a filter is outside the format (variables, if, for, include)`);
    else if (t === 'Is') found.push(`${where}: line ${line}: a test is outside the format (variables, if, for, include)`);
    else if (t === 'Include') {
      const target = includeTarget(n);
      if (!target || !posix.basename(target).startsWith('_') || !target.endsWith(PROMPT)) found.push(`${where}: line ${line} includes something other than one named _fragment.prompt`);
      else if (!safeExists(lib, target)) found.push(`${where}: line ${line} includes ${target}, which does not exist`);
    } else if (t === 'FunCall') {
      const name = tableName(n);
      if (name === undefined) found.push(`${where}: line ${line} calls something other than table("<feature>/<name>")`);
      else if (!safeExists(lib, name + TABLE)) found.push(`${where}: line ${line} reads table ${name}, which does not exist`);
    }
  });
  yield* found;
  const top: any[] = root.children ?? [];
  const blocks = top.filter((n) => typeOf(n) === 'Block');
  let nested = false;
  for (const b of blocks) walk(b.body, (n) => (nested = nested || typeOf(n) === 'Block'));
  if (fragment) {
    let any = false;
    walk(root, (n) => (any = any || typeOf(n) === 'Block'));
    if (any) yield `${where}: a fragment holds no block; its whole body is what an include inserts`;
    return;
  }
  const names = blocks.map((b) => String(b.name?.value));
  if (names.length === 0 || names.some((r) => !(ROLES as readonly string[]).includes(r)) || new Set(names).size !== names.length) {
    yield `${where}: a call holds one block per role, each of ${ROLES.join(', ')}, at most once`;
  }
  if (nested) yield `${where}: a block holds no other block`;
  for (const n of top) {
    if (typeOf(n) === 'Block') continue;
    const blank = typeOf(n) === 'Output' && (n.children ?? []).every((c: any) => typeOf(c) === 'TemplateData' && String(c.value).trim() === '');
    if (!blank) yield `${where}: line ${(n.lineno ?? 0) + 1} holds text outside a role block`;
  }
}

function declaredOf(front: Record<string, unknown>): Record<string, string> {
  const v = front['variables'];
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
}

/** Every variable that a tree reads, with its included fragments; `table` and `loop` are the loader's own. */
function usedVariables(lib: PromptLibrary, tree: any, seen: Set<string> = new Set()): Set<string> {
  const found = new Set<string>();
  const assigned = new Set<string>();
  const visit = (n: any, bound: Set<string>): void => {
    if (!n || typeof n !== 'object') return;
    const t = typeOf(n);
    if (t === 'Symbol') {
      if (!bound.has(n.value) && n.value !== 'table' && n.value !== 'loop') found.add(n.value);
      return;
    }
    if (t === 'For') {
      visit(n.arr, bound);
      const inner = new Set(bound);
      walk(n.name, (s) => typeOf(s) === 'Symbol' && inner.add(s.value));
      visit(n.body, inner);
      visit(n.else_, bound);
      return;
    }
    if (t === 'LookupVal') {
      visit(n.target, bound);
      if (typeOf(n.val) !== 'Literal') visit(n.val, bound);
      return;
    }
    if (t === 'Filter') {
      visit(n.args, bound);
      return;
    }
    if (t === 'Is') {
      visit(n.left, bound);
      return;
    }
    if (t === 'Set' || t === 'Macro') {
      // Outside the format; the check names the statement. Its names are assignments, as in Jinja2.
      walk(t === 'Set' ? n.targets : n.name, (s) => typeOf(s) === 'Symbol' && assigned.add(s.value));
      if (t === 'Macro') walk(n.args, (s) => typeOf(s) === 'Symbol' && assigned.add(s.value));
      visit(t === 'Set' ? n.value : n.body, bound);
      return;
    }
    if (t === 'FunCall') {
      if (tableName(n) !== undefined) return;
      visit(n.name, bound);
      visit(n.args, bound);
      return;
    }
    if (t === 'Block') {
      visit(n.body, bound);
      return;
    }
    for (const c of children(n)) visit(c, bound);
  };
  visit(tree, new Set());
  for (const a of assigned) found.delete(a);
  walk(tree, (n) => {
    if (typeOf(n) !== 'Include') return;
    const target = includeTarget(n);
    if (!target || seen.has(target) || !safeExists(lib, target)) return;
    for (const v of usedVariables(lib, lib.parsed(target).root, new Set([...seen, target]))) found.add(v);
  });
  return found;
}

/** The fragments and tables that a file names, transitively: every file that a render can read. */
function readsOf(lib: PromptLibrary, name: string, seen: Set<string>): void {
  if (seen.has(name)) return;
  seen.add(name);
  const root = lib.parsed(name).root;
  walk(root, (n) => {
    if (typeOf(n) === 'FunCall') {
      const t = tableName(n);
      if (t !== undefined) seen.add(t + TABLE);
    }
  });
  walk(root, (n) => {
    if (typeOf(n) !== 'Include') return;
    const target = includeTarget(n);
    if (target) readsOf(lib, target, seen);
  });
}

/** The blocks of a call body: the text between each block tag line and its end tag line. */
function blockBodies(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /[ \t]*\{%-?\s*block\s+([a-z_]+)\s*-?%\}\n?([\s\S]*?)\{%-?\s*endblock\b[^%]*-?%\}/g;
  for (let m = re.exec(body); m; m = re.exec(body)) out.set(m[1] as string, m[2] as string);
  return out;
}

/**
 * One call file, opened. `hash` covers every file that a render of it may read, known at load:
 * its fragments, the tables its templates name, its schema, and the files its frontmatter `reads`.
 */
export class PromptCall {
  readonly file: string;
  readonly front: Record<string, unknown>;
  private readonly root: any;
  private readonly body: string;
  private readonly digests = new Map<string, string>();

  constructor(
    readonly library: PromptLibrary,
    readonly name: string,
  ) {
    this.file = name + PROMPT;
    const parsed = library.parsed(this.file);
    this.front = parsed.front;
    this.root = parsed.root;
    this.body = parsed.body;
    const reads = new Set<string>();
    readsOf(library, this.file, reads);
    const schema = this.front['schema'];
    if (typeof schema === 'string') reads.add(schema + SCHEMA);
    for (const f of (this.front['reads'] as string[] | undefined) ?? []) {
      if (f.endsWith(PROMPT)) readsOf(library, f, reads);
      else reads.add(f);
    }
    for (const r of reads) this.note(r);
  }

  get description(): string {
    return String(this.front['description']);
  }

  /** The routing task: frontmatter `task`, else `service`. */
  get task(): string {
    return String(this.front['task'] ?? this.front['service']);
  }

  get variables(): Record<string, string> {
    return declaredOf(this.front);
  }

  /** Every file that a render of this call may read, sorted: the set that `hash` covers. */
  get files(): string[] {
    return [...this.digests.keys()].sort();
  }

  /** The first 12 hex characters of SHA-256 over `<path>\0<sha256 hex>\n` of each read file, by path. */
  get hash(): string {
    const joined = [...this.digests.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([p, d]) => `${p}\0${d}\n`)
      .join('');
    return sha256(joined).slice(0, HASH_CHARS);
  }

  private note(relative: string): Buffer {
    const data = this.library.read(relative);
    this.digests.set(relative, sha256(data));
    return data;
  }

  /** A wording table. Refuses one outside `files`, so a read never escapes the hash. */
  table(name: string): unknown {
    if (!this.digests.has(name + TABLE)) throw new PromptError(`${this.name} reads table ${name}, which its frontmatter's reads does not list`, { name: this.name, table: name });
    return parseYaml(this.note(name + TABLE).toString('utf8'));
  }

  /** The output schema that the frontmatter names. */
  schema(): Record<string, unknown> {
    const s = this.front['schema'];
    if (typeof s !== 'string') throw new PromptError(`${this.name} names no schema`, { name: this.name });
    return JSON.parse(this.note(s + SCHEMA).toString('utf8')) as Record<string, unknown>;
  }

  /** The role blocks of the file, in ROLES order. */
  blocks(): Role[] {
    const held = new Set((this.root.children ?? []).filter((n: any) => typeOf(n) === 'Block').map((n: any) => String(n.name.value)));
    return ROLES.filter((r) => held.has(r));
  }

  private blockNode(block: string): any {
    return (this.root.children ?? []).find((n: any) => typeOf(n) === 'Block' && n.name.value === block);
  }

  /**
   * One role block's text. Refuses a variable that the frontmatter does not declare, and a missing
   * one that the block reads. A value is never read as template syntax.
   */
  render(block: string, variables: Record<string, unknown>): string {
    const held = this.blockNode(block);
    if (!held) throw new PromptError(`${this.name} holds no '${block}' block`, { name: this.name, block });
    const extra = Object.keys(variables).filter((k) => !(k in this.variables)).sort();
    if (extra.length > 0) throw new PromptError(`${this.name}: ${extra.join(', ')} is not a declared variable`, { name: this.name, extra });
    const missing = [...usedVariables(this.library, held)].filter((k) => !(k in variables)).sort();
    if (missing.length > 0) throw new PromptError(`${this.name}: the ${block} block needs ${missing.join(', ')}`, { name: this.name, missing });
    const src = blockBodies(stripComments(this.body)).get(block) ?? '';
    try {
      return this.library.env.renderString(src, { ...variables, table: (n: string) => this.table(n) });
    } catch (cause) {
      if (cause instanceof PromptError) throw cause;
      throw new PromptError(`${this.name}: the ${block} block failed to render: ${messageOf(cause).split('\n').at(-1)?.trim()}`, {
        name: this.name,
        block,
      });
    }
  }

  /** Every role block, rendered with the same variables (each block gets the ones it reads). */
  messages(variables: Record<string, unknown>): RenderedPrompt {
    const messages = this.blocks().map((role) => {
      const wanted = usedVariables(this.library, this.blockNode(role));
      const own = Object.fromEntries(Object.entries(variables).filter(([k]) => wanted.has(k) || !(k in this.variables)));
      return { role, content: this.render(role, own) };
    });
    return { name: this.name, hash: this.hash, task: this.task, messages, ...(typeof this.front['schema'] === 'string' ? { schema: this.schema() } : {}) };
  }
}
