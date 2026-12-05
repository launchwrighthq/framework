// No function, method or arrow function of module or CLI source exceeds LIMIT lines. A function
// counts from its first line to its last, nested functions included. TS goes through the TypeScript parser, Python through function_length.py.
// tools/fixtures/function-length/offenders.txt lists the functions that still exceed it, as
// `<path>:<line> <name> <length>`; a listed function that no longer exceeds it is a stale entry.
//   node --import tsx tools/repo/function-length.mts            check the tree
//   node --import tsx tools/repo/function-length.mts --list     print every function over the limit
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import ts from 'typescript';

export const LIMIT = 150;
export const ALLOW_LIST = join('tools', 'fixtures', 'function-length', 'offenders.txt');

export interface LongFunction {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  name: string;
  length: number;
}

const TS_SOURCE = /\.(?:m?ts|tsx|mjs|cts)$/;
const SKIP = new Set(['node_modules', 'dist', '__pycache__']);

function walk(dir: string, pattern: RegExp, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) walk(join(dir, e.name), pattern, out);
    } else if (pattern.test(e.name) && !e.name.endsWith('.d.ts')) out.push(join(dir, e.name));
  }
  return out;
}

/** The source files of `modules/*\/ts/src`, `modules/*\/py/src` and `cli/src`, relative to `root`. */
export function sourceFiles(root: string): { ts: string[]; py: string[] } {
  const modules = existsSync(join(root, 'modules')) ? readdirSync(join(root, 'modules')).sort() : [];
  const rel = (files: string[]): string[] => files.map((f) => relative(root, f).split(sep).join('/')).sort();
  return {
    ts: rel([...modules.flatMap((m) => walk(join(root, 'modules', m, 'ts', 'src'), TS_SOURCE, [])), ...walk(join(root, 'cli', 'src'), TS_SOURCE, [])]),
    py: rel(modules.flatMap((m) => walk(join(root, 'modules', m, 'py', 'src'), /\.py$/, []))),
  };
}

/** The name of a function node: its own name, else the variable or property it is assigned to, with the class before a member. */
function functionName(node: ts.FunctionLikeDeclaration): string {
  const own = node.name !== undefined && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isPrivateIdentifier(node.name)) ? node.name.text : undefined;
  const parent = node.parent;
  let name = own;
  if (name === undefined && ts.isConstructorDeclaration(node)) name = 'constructor';
  if (name === undefined && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) && ts.isIdentifier(parent.name)) {
    name = parent.name.text;
  }
  const member = ts.isClassElement(node) ? node : ts.isPropertyDeclaration(parent) ? parent : undefined;
  const owner = member !== undefined && ts.isClassLike(member.parent) ? member.parent.name?.text : undefined;
  const base = (name ?? (ts.isFunctionDeclaration(node) ? 'default' : '<anonymous>')).replace(/\s+/g, '_');
  return owner === undefined ? base : `${owner}.${base}`;
}

/** The TS functions of `files` (relative to `root`) over `limit` lines. */
export function longTsFunctions(root: string, files: string[], limit = LIMIT): LongFunction[] {
  const out: LongFunction[] = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionLike(node) && 'body' in node && node.body !== undefined) {
        const fn = node as ts.FunctionLikeDeclaration;
        const line = source.getLineAndCharacterOfPosition(fn.getStart(source)).line + 1;
        const length = source.getLineAndCharacterOfPosition(fn.end).line + 2 - line;
        if (length > limit) out.push({ file, line, name: functionName(fn), length });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

/** The Python functions of `files` (relative to `root`) over `limit` lines, through `uv run --no-sync python`. */
export function longPyFunctions(root: string, files: string[], limit = LIMIT): LongFunction[] {
  if (files.length === 0) return [];
  const script = fileURLToPath(new URL('./function_length.py', import.meta.url));
  const run = spawnSync('uv', ['run', '--no-sync', 'python', script, String(limit), ...files], { cwd: root, encoding: 'utf8' });
  if (run.error !== undefined) throw new LaunchwrightError('repo.function_length', `uv did not start: ${run.error.message}`, { cause: run.error });
  if (run.status !== 0) throw new LaunchwrightError('repo.function_length', `function_length.py exited ${run.status}: ${run.stderr.trim()}`);
  return run.stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as LongFunction);
}

/** Every function of the module and CLI source of `root` over `limit` lines, by file and line. */
export function longFunctions(root: string, limit = LIMIT): LongFunction[] {
  const { ts: tsFiles, py } = sourceFiles(root);
  return [...longTsFunctions(root, tsFiles, limit), ...longPyFunctions(root, py, limit)].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/** One allow-list line: `<path>:<line> <name> <length>`. */
export const formatEntry = (f: LongFunction): string => `${f.file}:${f.line} ${f.name} ${f.length}`;

/** The entries of an allow-list text. A blank line and a `#` line are skipped. */
export function parseAllowList(text: string): LongFunction[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => {
      const m = /^(\S+):(\d+) (\S+) (\d+)$/.exec(l);
      if (m === null) throw new LaunchwrightError('repo.function_length', `${ALLOW_LIST}: "${l}" is not "<path>:<line> <name> <length>"`);
      return { file: m[1]!, line: Number(m[2]), name: m[3]!, length: Number(m[4]) };
    });
}

/**
 * The long functions that no entry lists, and the stale entries: an entry whose function is no
 * longer over the limit. An entry matches a function by path and name, so a moved line still matches.
 */
export function compareAllowList(found: LongFunction[], allowed: LongFunction[]): { unlisted: LongFunction[]; stale: LongFunction[] } {
  const key = (f: LongFunction): string => `${f.file} ${f.name}`;
  const left = new Map<string, LongFunction[]>();
  for (const e of allowed) left.set(key(e), [...(left.get(key(e)) ?? []), e]);
  const unlisted: LongFunction[] = [];
  for (const f of found) {
    const entries = left.get(key(f));
    if (entries !== undefined && entries.length > 0) entries.shift();
    else unlisted.push(f);
  }
  return { unlisted, stale: [...left.values()].flat() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const found = longFunctions(root);
  if (process.argv.includes('--list')) {
    for (const f of found) console.log(formatEntry(f));
    process.exit(0);
  }
  const { unlisted, stale } = compareAllowList(found, parseAllowList(readFileSync(join(root, ALLOW_LIST), 'utf8')));
  for (const f of unlisted) console.error(`${formatEntry(f)}: over ${LIMIT} lines; split it`);
  for (const f of stale) console.error(`${formatEntry(f)}: no longer over ${LIMIT} lines; delete the line from ${ALLOW_LIST}`);
  if (unlisted.length + stale.length > 0) process.exit(1);
  console.log(`function-length: no function of module or CLI source over ${LIMIT} lines beyond ${ALLOW_LIST}`);
}
