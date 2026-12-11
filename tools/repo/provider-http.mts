// A provider HTTP call goes through the kernel: `providerRequest` in TS and `provider_request`,
// `provider_request_async` or a `provider_stream` form in Python. They follow no redirect, give
// one timeout and map each status to one error code. A module with a `drivers` folder in TS or
// Python has provider drivers. This check finds a direct call in each `drivers` and `services`
// folder of those modules: a call of `fetch`, an httpx client, urllib or `http.client`. A TS `ui`
// or `browser` folder is browser code that calls the app's own API, so the check skips it. A
// fetch adapter that forwards its own arguments, `(url, init) => fetch(url, ...)`, is not a call:
// the call is where the adapter runs.
// tools/fixtures/provider-http/allowed.txt lists the files that hold one for a lasting reason, as
// `<path> <reason>`. The list only shrinks. A reason that starts with "not moved yet" fails.
//   node --import tsx tools/repo/provider-http.mts     check the tree
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOW_LIST = join('tools', 'fixtures', 'provider-http', 'allowed.txt');

export interface DirectCall {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  text: string;
}

const TS_CALL = /\b(?:fetch|fetchFn|doFetch|undiciFetch)\s*\(|\?\?\s*fetch\s*\)\s*\(/;
const TS_ADAPTER = /\((\w+),\s*(\w+)\)\s*=>\s*(?:this\.|globalThis\.)?\w*fetch\w*\s*\(\s*\1\s*,/i;
const PY_CALLS = [
  /\burlopen\s*\(/,
  /^\s*(?:import\s+urllib\.request|from\s+urllib\.request\s+import|from\s+urllib\s+import\s+request)\b/,
  /\bhttpx\.(?:get|post|put|patch|delete|head|options|request|stream)\s*\(/,
  /\bhttp\.client\.HTTPS?Connection\b/,
  /\b\w*(?:client|http)\w*(?:\(\))?\.(?:request|send|stream|get|post|put|patch|delete)\s*\((?!\s*\))/,
];

/** The folders whose files hold provider calls. */
const PARTS = new Set(['drivers', 'services']);
/** The TS folders of browser code. */
const BROWSER = new Set(['ui', 'browser']);

function files(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory() && e.name !== '__pycache__' && e.name !== 'node_modules') out.push(...files(path, ext));
    else if (e.isFile() && e.name.endsWith(ext)) out.push(path);
  }
  return out.sort();
}

/** The source text with each comment blanked, so the line numbers stay. */
function withoutComments(text: string, py: boolean): string {
  if (py) return text.replace(/#[^\n]*/g, '');
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function callsIn(root: string, path: string, py: boolean): DirectCall[] {
  const lines = withoutComments(readFileSync(path, 'utf8'), py).split('\n');
  const file = relative(root, path).split('\\').join('/');
  const out: DirectCall[] = [];
  lines.forEach((text, i) => {
    if (py ? PY_CALLS.some((re) => re.test(text)) : TS_CALL.test(text.replace(TS_ADAPTER, ''))) out.push({ file, line: i + 1, text: text.trim() });
  });
  return out;
}

/** The `py/src/launchwright/<package>` folder of a module. */
function pyPackage(root: string, m: string): string {
  return join(root, 'modules', m, 'py', 'src', 'launchwright', m.replaceAll('-', '_'));
}

function hasDrivers(dir: string): boolean {
  if (!existsSync(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some((e) => e.isDirectory() && (e.name === 'drivers' || hasDrivers(join(dir, e.name))));
}

/** The modules under `root` with a `drivers` folder in TS or Python, at any depth. The kernel holds the helpers. */
export function providerModules(root: string): string[] {
  const dir = join(root, 'modules');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'kernel')
    .map((e) => e.name)
    .filter((m) => hasDrivers(join(root, 'modules', m, 'ts', 'src')) || hasDrivers(pyPackage(root, m)))
    .sort();
}

/** The files under `dir` in a `drivers` or `services` folder, and in no browser folder of TS. */
function partFiles(dir: string, ext: string): string[] {
  return files(dir, ext).filter((f) => {
    const folders = relative(dir, f).split(/[\\/]/).slice(0, -1);
    return folders.some((d) => PARTS.has(d)) && (ext !== '.mts' || !folders.some((d) => BROWSER.has(d)));
  });
}

/** The direct HTTP calls in the drivers and services of the provider modules under `root`. */
export function directCalls(root: string): DirectCall[] {
  const out: DirectCall[] = [];
  for (const m of providerModules(root)) {
    for (const f of partFiles(join(root, 'modules', m, 'ts', 'src'), '.mts')) out.push(...callsIn(root, f, false));
    for (const f of partFiles(pyPackage(root, m), '.py')) out.push(...callsIn(root, f, true));
  }
  return out.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/** The paths of the allow list. A line is `<path> <reason>`; `#` starts a comment line. */
export function parseAllowList(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [path, ...reason] = line.split(/\s+/);
    out.set(path!, reason.join(' '));
  }
  return out;
}

/** A reason that only defers the move to the kernel helper. */
const DEFERRED = /^not moved yet\b/i;

/**
 * The calls in files that the allow list does not name, the listed files with no call, the entries
 * with no reason, and the entries whose reason only defers the move.
 */
export function compareAllowList(
  calls: DirectCall[],
  allowed: Map<string, string>,
): { unlisted: DirectCall[]; stale: string[]; unexplained: string[]; deferred: string[] } {
  const withCalls = new Set(calls.map((c) => c.file));
  return {
    unlisted: calls.filter((c) => !allowed.has(c.file)),
    stale: [...allowed.keys()].filter((f) => !withCalls.has(f)),
    unexplained: [...allowed].filter(([, reason]) => reason === '').map(([f]) => f),
    deferred: [...allowed].filter(([, reason]) => DEFERRED.test(reason)).map(([f]) => f),
  };
}

function main(): void {
  const root = join(fileURLToPath(import.meta.url), '..', '..', '..');
  const { unlisted, stale, unexplained, deferred } = compareAllowList(directCalls(root), parseAllowList(readFileSync(join(root, ALLOW_LIST), 'utf8')));
  for (const c of unlisted) process.stdout.write(`${c.file}:${c.line} ${c.text}: call the provider through providerRequest or provider_request\n`);
  for (const f of stale) process.stdout.write(`${f}: no direct call is left; delete its line from ${ALLOW_LIST}\n`);
  for (const f of unexplained) process.stdout.write(`${f}: the allow list gives no reason\n`);
  for (const f of deferred) process.stdout.write(`${f}: "not moved yet" is no lasting reason; call the provider through providerRequest or provider_request\n`);
  process.exitCode = unlisted.length + stale.length + unexplained.length + deferred.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
