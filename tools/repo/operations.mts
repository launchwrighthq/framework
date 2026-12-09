// The operations contract: contracts/operations/<module>.json lists the public operations of each
// shared module, and of each verify surface (`[surface]` of a ts or py module), per runtime. A
// public operation is a value that the TS `.` entry or `./server` entry exports, or a name of the
// Python `__all__`.
// An entry pairs the name of each runtime (`Class.method` names a method of an exported class).
// An entry with one runtime names its reason: free text, or an id of contracts/operations/reasons.json.
//   node --import tsx tools/repo/operations.mts            check the tree
//   node --import tsx tools/repo/operations.mts --write    add each unlisted export as a stub entry
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export const OPERATIONS_DIR = join('contracts', 'operations');
export const REASONS_FILE = 'reasons.json';

export type Runtime = 'ts' | 'py';

export interface OperationEntry {
  ts?: string;
  py?: string;
  /** Why one runtime has no copy: text, or an id of `reasons.json`. Required when `ts` or `py` is missing. */
  reason?: string;
}

export interface OperationsFile {
  module: string;
  /** `shared` checks every export of both runtimes; `surface` checks the surface runtime only. */
  scope: 'shared' | 'surface';
  operations: Record<string, OperationEntry>;
}

/** The exports of one runtime: `values` must be listed, `types` may pair with a value of the other runtime. */
export interface Exports {
  values: Set<string>;
  types: Set<string>;
}

export interface Finding {
  module: string;
  message: string;
}

interface Manifest {
  role?: string;
  surface?: { ts?: string[]; py?: string[] };
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function resolveTs(from: string, specifier: string): string | null {
  const base = join(dirname(from), specifier);
  return [base, `${base}.mts`, `${base}.ts`, `${base}.tsx`, join(base, 'index.mts')].find((p) => existsSync(p) && !p.endsWith('/')) ?? null;
}

/** The value and type exports of one TS entry file, with each `export *` followed. */
export function tsEntryExports(file: string, seen = new Set<string>()): Exports {
  const out: Exports = { values: new Set(), types: new Set() };
  if (seen.has(file)) return out;
  seen.add(file);
  const code = stripComments(readFileSync(file, 'utf8'));
  const decl = /^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|const|let|var|enum|interface|type|namespace)\s+([A-Za-z_$][\w$]*)/gm;
  for (const m of code.matchAll(decl)) (m[1] === 'interface' || m[1] === 'type' ? out.types : out.values).add(m[2]!);
  for (const m of code.matchAll(/^\s*export\s+(type\s+)?\{([^}]*)\}/gm)) {
    for (const item of m[2]!.split(',')) {
      const text = item.trim();
      if (text === '') continue;
      const isType = m[1] !== undefined || text.startsWith('type ');
      const parts = text.replace(/^type\s+/, '').split(/\s+as\s+/);
      (isType ? out.types : out.values).add((parts[1] ?? parts[0])!.trim());
    }
  }
  for (const m of code.matchAll(/^\s*export\s+(type\s+)?\*\s+as\s+([A-Za-z_$][\w$]*)\s+from/gm)) (m[1] ? out.types : out.values).add(m[2]!);
  for (const m of code.matchAll(/^\s*export\s+(type\s+)?\*\s+from\s+['"]([^'"]+)['"]/gm)) {
    const target = m[2]!.startsWith('.') ? resolveTs(file, m[2]!) : null;
    if (target === null) throw new LaunchwrightError('operations.export', `${file}: export * from ${m[2]} cannot be read; export the names one by one`);
    const inner = tsEntryExports(target, seen);
    for (const v of inner.values) (m[1] ? out.types : out.values).add(v);
    for (const t of inner.types) out.types.add(t);
  }
  return out;
}

/** The names of `__all__` of a Python file. A package `__init__.py` without `__all__` exports nothing. */
export function pythonAll(text: string): string[] {
  const all = /^__all__\s*(?::[^=]*)?=\s*[[(]([\s\S]*?)[\])]/m.exec(text);
  return all ? [...all[1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!) : [];
}

/** The `.` entry of `ts/package.json` (else `ts/src/index.mts`), then its `./server` entry when it has one. */
function tsEntries(moduleDir: string): string[] {
  const pkgPath = join(moduleDir, 'ts', 'package.json');
  if (!existsSync(pkgPath)) return [];
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { exports?: unknown };
  const named = typeof pkg.exports === 'string' ? { '.': pkg.exports } : ((pkg.exports as Record<string, unknown> | undefined) ?? {});
  const leaf = (value: unknown): unknown => (typeof value === 'string' ? value : (value as Record<string, unknown> | undefined)?.import);
  const leaves = [leaf(named['.']) ?? './src/index.mts', leaf(named['./server'])].filter((l): l is string => typeof l === 'string');
  return leaves.map((l) => join(moduleDir, 'ts', l)).filter((file) => existsSync(file));
}

export function runtimeExports(moduleDir: string, module: string, runtime: Runtime): Exports {
  if (runtime === 'ts') {
    const out: Exports = { values: new Set(), types: new Set() };
    for (const entry of tsEntries(moduleDir)) {
      const found = tsEntryExports(entry);
      for (const v of found.values) out.values.add(v);
      for (const t of found.types) out.types.add(t);
    }
    return out;
  }
  const init = join(moduleDir, 'py', 'src', 'launchwright', module.replaceAll('-', '_'), '__init__.py');
  return { values: new Set(existsSync(init) ? pythonAll(readFileSync(init, 'utf8')) : []), types: new Set() };
}

function readManifest(moduleDir: string): Manifest {
  const path = join(moduleDir, 'module.toml');
  return existsSync(path) ? (parseToml(readFileSync(path, 'utf8')) as Manifest) : {};
}

/** The modules that need an operations file, with the scope of each. */
export function covered(root: string): Map<string, OperationsFile['scope']> {
  const out = new Map<string, OperationsFile['scope']>();
  const modules = join(root, 'modules');
  for (const name of readdirSync(modules).sort()) {
    const m = readManifest(join(modules, name));
    if (m.role === 'shared') out.set(name, 'shared');
    else if (m.surface?.ts !== undefined || m.surface?.py !== undefined) out.set(name, 'surface');
  }
  return out;
}

export function readOperations(root: string, module: string): OperationsFile | null {
  const path = join(root, OPERATIONS_DIR, `${module}.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as OperationsFile) : null;
}

/** The runtimes whose every export must be listed: both for a shared module, the surface runtime else. */
function checkedRuntimes(scope: OperationsFile['scope'], manifest: Manifest): Runtime[] {
  if (scope === 'shared') return ['ts', 'py'];
  return manifest.surface?.py !== undefined ? ['py'] : ['ts'];
}

export function readReasons(root: string): Record<string, string> {
  const path = join(root, OPERATIONS_DIR, REASONS_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>) : {};
}

/** A reason is text with a space, or the id of a reason in `reasons.json`. */
function reasonProblem(reason: string | undefined, reasons: Record<string, string>): string | null {
  const text = (reason ?? '').trim();
  if (text === '') return 'with no reason; add the other runtime or a "reason"';
  if (!/\s/.test(text) && reasons[text] === undefined) return `with reason ${text}, which ${REASONS_FILE} does not define`;
  return null;
}

function entryFindings(module: string, file: OperationsFile, exports: Record<Runtime, Exports>, reasons: Record<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [name, entry] of Object.entries(file.operations)) {
    for (const runtime of ['ts', 'py'] as const) {
      const listed = entry[runtime]?.split('.')[0];
      if (listed === undefined) continue;
      const have = exports[runtime];
      if (!have.values.has(listed) && !have.types.has(listed)) {
        findings.push({ module, message: `operation ${name}: ${runtime} ${listed} is not exported; fix or delete the entry` });
      }
    }
    if (entry.ts !== undefined && entry.py !== undefined) continue;
    const problem = reasonProblem(entry.reason, reasons);
    if (problem !== null) findings.push({ module, message: `operation ${name}: ${entry.ts !== undefined ? 'ts' : 'py'} only, ${problem}` });
  }
  return findings;
}

/** The findings of one module: unlisted exports, entries that name no export, one-runtime entries with no reason. */
export function checkModule(root: string, module: string, scope: OperationsFile['scope']): Finding[] {
  const moduleDir = join(root, 'modules', module);
  const file = readOperations(root, module);
  if (file === null) return [{ module, message: `${OPERATIONS_DIR}/${module}.json is missing; run tools/repo/operations.mts --write` }];
  const exports = { ts: runtimeExports(moduleDir, module, 'ts'), py: runtimeExports(moduleDir, module, 'py') };
  const findings = entryFindings(module, file, exports, readReasons(root));
  for (const runtime of checkedRuntimes(scope, readManifest(moduleDir))) {
    const listed = new Set(Object.values(file.operations).map((e) => e[runtime]));
    for (const name of [...exports[runtime].values].sort()) {
      if (!listed.has(name)) findings.push({ module, message: `${runtime} exports ${name}, which ${OPERATIONS_DIR}/${module}.json does not list; add an entry` });
    }
  }
  return findings;
}

export function checkAll(root: string): Finding[] {
  const findings: Finding[] = [];
  const modules = covered(root);
  for (const [module, scope] of modules) findings.push(...checkModule(root, module, scope));
  const dir = join(root, OPERATIONS_DIR);
  for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json') && n !== REASONS_FILE) : []) {
    const module = f.slice(0, -'.json'.length);
    if (!modules.has(module)) findings.push({ module, message: `${OPERATIONS_DIR}/${f} names a module that is not shared and has no surface; delete it` });
  }
  return findings;
}

/** The keys that pair a name across runtimes: `verifySession` and `verify_session` match, and so do `cacheConfig` and `CacheSettings`. */
export function nameKeys(name: string): string[] {
  const key = name.replace(/_/g, '').toLowerCase();
  if (key.endsWith('config')) return [key, `${key.slice(0, -'config'.length)}settings`];
  return key.endsWith('settings') ? [key, `${key.slice(0, -'settings'.length)}config`] : [key];
}

/** Adds an entry for each unlisted export, paired by `nameKeys`. A one-runtime stub gets an empty reason to fill in. */
export function stubEntries(root: string, module: string, scope: OperationsFile['scope']): OperationsFile {
  const moduleDir = join(root, 'modules', module);
  const file = readOperations(root, module) ?? { module, scope, operations: {} };
  const exports = { ts: runtimeExports(moduleDir, module, 'ts'), py: runtimeExports(moduleDir, module, 'py') };
  const runtimes = checkedRuntimes(scope, readManifest(moduleDir));
  const listed = { ts: new Set(Object.values(file.operations).map((e) => e.ts)), py: new Set(Object.values(file.operations).map((e) => e.py)) };
  const pool = (r: Runtime): Map<string, string> => new Map([...exports[r].types, ...exports[r].values].filter((n) => !listed[r].has(n)).map((n) => [n.replace(/_/g, '').toLowerCase(), n]));
  const free = { ts: pool('ts'), py: pool('py') };
  for (const runtime of runtimes) {
    const other: Runtime = runtime === 'ts' ? 'py' : 'ts';
    for (const name of [...exports[runtime].values].sort()) {
      if (listed[runtime].has(name)) continue;
      const key = nameKeys(name).find((k) => free[other].has(k));
      const pair = key === undefined ? undefined : free[other].get(key);
      if (key !== undefined) free[other].delete(key);
      const ts = runtime === 'ts' ? name : pair;
      const py = runtime === 'py' ? name : pair;
      const entry: OperationEntry = { ...(ts !== undefined ? { ts } : {}), ...(py !== undefined ? { py } : {}), ...(pair === undefined ? { reason: '' } : {}) };
      const id = [ts, py].find((n) => n !== undefined && file.operations[n] === undefined) ?? `${name} (${runtime})`;
      file.operations[id] = entry;
      listed[runtime].add(name);
      if (pair !== undefined) listed[other].add(pair);
    }
  }
  const order = (a: string, b: string): number => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
  file.operations = Object.fromEntries(Object.entries(file.operations).sort(([a], [b]) => order(a, b)));
  return file;
}

function main(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (process.argv.includes('--write')) {
    for (const [module, scope] of covered(root)) {
      writeFileSync(join(root, OPERATIONS_DIR, `${module}.json`), `${JSON.stringify(stubEntries(root, module, scope), null, 2)}\n`);
    }
  }
  const findings = checkAll(root);
  for (const f of findings) process.stdout.write(`${f.module}: ${f.message}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
