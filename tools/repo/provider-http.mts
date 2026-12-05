// A provider HTTP call of the provider modules goes through the kernel: `providerRequest` in TS and
// `provider_request` or `provider_request_async` in Python. They follow no redirect, give one
// timeout and map each status to one error code. This check finds a direct call in the drivers
// and services of those modules: a call of `fetch`, an httpx client or urllib.
// tools/fixtures/provider-http/allowed.txt lists the files that still hold one, as
// `<path> <reason>`. The list only shrinks.
//   node --import tsx tools/repo/provider-http.mts     check the tree
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROVIDER_MODULES = ['proxy', 'mail', 'notify', 'llm', 'payments'] as const;
export const ALLOW_LIST = join('tools', 'fixtures', 'provider-http', 'allowed.txt');

export interface DirectCall {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  text: string;
}

const TS_CALL = /\b(?:fetch|fetchFn|doFetch|undiciFetch)\s*\(|\?\?\s*fetch\s*\)\s*\(/;
const PY_CALLS = [
  /\burlopen\s*\(/,
  /^\s*(?:import\s+urllib\.request|from\s+urllib\.request\s+import|from\s+urllib\s+import\s+request)\b/,
  /\bhttpx\.(?:get|post|put|patch|delete|head|options|request|stream)\s*\(/,
  /\b\w*client\w*(?:\(\))?\.(?:request|send|stream|get|post|put|patch|delete)\s*\(/,
];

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
    if (py ? PY_CALLS.some((re) => re.test(text)) : TS_CALL.test(text)) out.push({ file, line: i + 1, text: text.trim() });
  });
  return out;
}

/** The direct HTTP calls in the drivers and services of the provider modules under `root`. */
export function directCalls(root: string): DirectCall[] {
  const out: DirectCall[] = [];
  for (const m of PROVIDER_MODULES) {
    const ts = join(root, 'modules', m, 'ts', 'src');
    const py = join(root, 'modules', m, 'py', 'src', 'launchwright', m);
    for (const part of ['drivers', 'services']) {
      for (const f of files(join(ts, part), '.mts')) out.push(...callsIn(root, f, false));
      for (const f of files(join(py, part), '.py')) out.push(...callsIn(root, f, true));
    }
  }
  return out;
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

/** The calls in files that the allow list does not name, the listed files with no call, and the entries with no reason. */
export function compareAllowList(calls: DirectCall[], allowed: Map<string, string>): { unlisted: DirectCall[]; stale: string[]; unexplained: string[] } {
  const withCalls = new Set(calls.map((c) => c.file));
  return {
    unlisted: calls.filter((c) => !allowed.has(c.file)),
    stale: [...allowed.keys()].filter((f) => !withCalls.has(f)),
    unexplained: [...allowed].filter(([, reason]) => reason === '').map(([f]) => f),
  };
}

function main(): void {
  const root = join(fileURLToPath(import.meta.url), '..', '..', '..');
  const { unlisted, stale, unexplained } = compareAllowList(directCalls(root), parseAllowList(readFileSync(join(root, ALLOW_LIST), 'utf8')));
  for (const c of unlisted) process.stdout.write(`${c.file}:${c.line} ${c.text}: call the provider through providerRequest or provider_request\n`);
  for (const f of stale) process.stdout.write(`${f}: no direct call is left; delete its line from ${ALLOW_LIST}\n`);
  for (const f of unexplained) process.stdout.write(`${f}: the allow list gives no reason\n`);
  process.exitCode = unlisted.length + stale.length + unexplained.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
