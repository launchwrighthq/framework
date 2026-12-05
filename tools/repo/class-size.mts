// No class in a `services/` folder of module source exceeds LIMIT lines, and no chain of abstract
// classes of one module is deeper than MAX_ABSTRACT_DEPTH. A split class is a facade over
// composed parts. tools/fixtures/class-size/allowed.txt lists the classes that still exceed the
// size, as `<path> <name>`. The list only shrinks.
//   node --import tsx tools/repo/class-size.mts            check the tree
//   node --import tsx tools/repo/class-size.mts --list     print every class over the limit and every deep chain
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import ts from 'typescript';
import { sourceFiles } from './function-length.mts';

export const LIMIT = 300;
export const MAX_ABSTRACT_DEPTH = 2;
export const ALLOW_LIST = join('tools', 'fixtures', 'class-size', 'allowed.txt');

export interface LongClass {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  name: string;
  length: number;
}

export interface AbstractChain {
  file: string;
  line: number;
  /** The abstract classes from the deepest one to the root of the chain. */
  chain: string[];
}

const inServices = (file: string): boolean => file.includes('/services/');
const moduleOf = (file: string): string => file.split('/').slice(0, 2).join('/');

interface TsClass {
  file: string;
  line: number;
  name: string;
  length: number;
  abstract: boolean;
  base: string | undefined;
}

function tsClasses(root: string, files: string[]): TsClass[] {
  const out: TsClass[] = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node): void => {
      if (ts.isClassDeclaration(node) && node.name !== undefined) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const length = source.getLineAndCharacterOfPosition(node.end).line + 2 - line;
        const heritage = node.heritageClauses?.find((h) => h.getText(source).startsWith('extends'))?.types[0]?.expression;
        const abstract = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) === true;
        out.push({ file, line, name: node.name.text, length, abstract, base: heritage !== undefined && ts.isIdentifier(heritage) ? heritage.text : undefined });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

/** The Python classes of `files` over `limit` lines, through `function_length.py --classes`. */
function longPyClasses(root: string, files: string[], limit: number): LongClass[] {
  if (files.length === 0) return [];
  const script = fileURLToPath(new URL('./function_length.py', import.meta.url));
  const run = spawnSync('uv', ['run', '--no-sync', 'python', script, '--classes', String(limit), ...files], { cwd: root, encoding: 'utf8' });
  if (run.error !== undefined) throw new LaunchwrightError('repo.class_size', `uv did not start: ${run.error.message}`, { cause: run.error });
  if (run.status !== 0) throw new LaunchwrightError('repo.class_size', `function_length.py exited ${run.status}: ${run.stderr.trim()}`);
  return run.stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as LongClass);
}

const byPlace = (a: { file: string; line: number }, b: { file: string; line: number }): number => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);

/** Every class of a `services/` folder of module source under `root` over `limit` lines. */
export function longClasses(root: string, limit = LIMIT): LongClass[] {
  const { ts: tsFiles, py } = sourceFiles(root);
  const tsLong = tsClasses(root, tsFiles.filter(inServices))
    .filter((c) => c.length > limit)
    .map(({ file, line, name, length }) => ({ file, line, name, length }));
  return [...tsLong, ...longPyClasses(root, py.filter(inServices), limit)].sort(byPlace);
}

/** The abstract classes of a `services/` folder whose chain of abstract bases in the same module is deeper than `max`. */
export function abstractChains(root: string, max = MAX_ABSTRACT_DEPTH): AbstractChain[] {
  const classes = tsClasses(root, sourceFiles(root).ts);
  const abstracts = new Map(classes.filter((c) => c.abstract).map((c) => [`${moduleOf(c.file)} ${c.name}`, c]));
  const chainOf = (c: TsClass): string[] => {
    const seen = [c.name];
    let next = c.base === undefined ? undefined : abstracts.get(`${moduleOf(c.file)} ${c.base}`);
    while (next !== undefined && !seen.includes(next.name)) {
      seen.push(next.name);
      next = next.base === undefined ? undefined : abstracts.get(`${moduleOf(next.file)} ${next.base}`);
    }
    return seen;
  };
  return classes
    .filter((c) => c.abstract && inServices(c.file))
    .map((c) => ({ file: c.file, line: c.line, chain: chainOf(c) }))
    .filter((c) => c.chain.length > max)
    .sort(byPlace);
}

export const formatEntry = (c: LongClass): string => `${c.file} ${c.name}`;

/** The entries of the allow list: `<path> <name>` per line, `#` lines skipped. */
export function parseAllowList(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => {
      if (!/^\S+ \S+$/.test(l)) throw new LaunchwrightError('repo.class_size', `${ALLOW_LIST}: "${l}" is not "<path> <name>"`);
      return l;
    });
}

/** The long classes that no entry lists, and the entries that name no long class. */
export function compareAllowList(found: LongClass[], allowed: string[]): { unlisted: LongClass[]; stale: string[] } {
  const seen = new Set(found.map(formatEntry));
  return { unlisted: found.filter((c) => !allowed.includes(formatEntry(c))), stale: allowed.filter((e) => !seen.has(e)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const found = longClasses(root);
  const chains = abstractChains(root);
  if (process.argv.includes('--list')) {
    for (const c of found) console.log(`${formatEntry(c)} (${c.length} lines, line ${c.line})`);
    for (const c of chains) console.log(`${c.file}:${c.line} ${c.chain.join(' < ')}`);
    process.exit(0);
  }
  const { unlisted, stale } = compareAllowList(found, parseAllowList(readFileSync(join(root, ALLOW_LIST), 'utf8')));
  for (const c of unlisted) console.error(`${c.file}:${c.line} ${c.name}: ${c.length} lines, over ${LIMIT}; split it into composed parts behind a facade`);
  for (const e of stale) console.error(`${e}: no longer over ${LIMIT} lines; delete the line from ${ALLOW_LIST}`);
  for (const c of chains) console.error(`${c.file}:${c.line} ${c.chain.join(' < ')}: a chain of ${c.chain.length} abstract classes; compose the parts`);
  if (unlisted.length + stale.length + chains.length > 0) process.exit(1);
  console.log(`class-size: no service class over ${LIMIT} lines beyond ${ALLOW_LIST}, and no abstract chain over ${MAX_ABSTRACT_DEPTH}`);
}
