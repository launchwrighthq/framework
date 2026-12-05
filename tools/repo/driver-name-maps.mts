// A map keyed by driver name outside a Manager's `drivers` hides a driver fact from the driver: a
// new entry of that driver, or a second entry with `driver: <name>`, then misses it. A name map is
// an object or dict literal assigned to a name, with 2 or more keys, each a driver name of one
// kind. Driver names are the file names of each `drivers/<kind>/` folder of a module.
// tools/fixtures/driver-name-maps/allowed.txt lists the maps that still exist, as `<path> <name>`.
//   node --import tsx tools/repo/driver-name-maps.mts            check the tree
//   node --import tsx tools/repo/driver-name-maps.mts --list     print every name map
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sourceFiles } from './function-length.mts';

export const ALLOW_LIST = join('tools', 'fixtures', 'driver-name-maps', 'allowed.txt');

export interface NameMap {
  /** The path relative to the root, with `/` separators. */
  file: string;
  line: number;
  /** The name that the literal is assigned to. */
  name: string;
  /** The driver kind, as `<module>.<kind>`. */
  kind: string;
}

const SKIP_DRIVER_FILES = new Set(['contract', 'index', '__init__']);
const TS_START = /^\s*(?:export\s+)?(?:(?:const|let|var)\s+|(?:(?:private|protected|public|readonly|static|override)\s+)+)(\w+)\b[^=]*=\s*\{/;
const PY_START = /^\s*(\w+)\s*(?::[^=]+)?=\s*\{/;
const KEY = /\[?['"]?([A-Za-z][\w-]*)['"]?\]?\s*:/y;

function dirs(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
}

/** The driver names of each kind: `<module>.<kind>` to the file names of its driver folders, `_` read as `-`. */
export function driverNames(root: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (kind: string, dir: string, ext: string): void => {
    const names = readdirSync(dir)
      .filter((f) => f.endsWith(ext))
      .map((f) => f.slice(0, -ext.length))
      .filter((n) => !SKIP_DRIVER_FILES.has(n));
    out.set(kind, new Set([...(out.get(kind) ?? []), ...names.map((n) => n.replaceAll('_', '-'))]));
  };
  for (const m of dirs(join(root, 'modules'))) {
    const ts = join(root, 'modules', m, 'ts', 'src', 'drivers');
    for (const kind of dirs(ts)) add(`${m}.${kind}`, join(ts, kind), '.mts');
    const py = join(root, 'modules', m, 'py', 'src', 'launchwright');
    for (const pkg of dirs(py)) {
      const drivers = join(py, pkg, 'drivers');
      for (const kind of dirs(drivers)) add(`${m}.${kind}`, join(drivers, kind), '.py');
    }
  }
  return out;
}

/** The index after the comment that starts at `i`, else `i`. `#` starts a comment in Python only. */
function afterComment(text: string, i: number, py: boolean): number {
  const two = text.slice(i, i + 2);
  if (two === '//' || (py && text[i] === '#')) return text.indexOf('\n', i) === -1 ? text.length : text.indexOf('\n', i);
  if (two === '/*') return text.indexOf('*/', i) === -1 ? text.length : text.indexOf('*/', i) + 2;
  return i;
}

/** The top-level keys of the literal that opens at `start` (a `{`). Strings, comments and nested brackets are skipped. */
export function literalKeys(text: string, start: number, py = false): string[] {
  const keys: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let expectKey = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i] as string;
    if (quote !== undefined) {
      if (c === '\\') i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    const next = afterComment(text, i, py);
    if (next !== i) {
      i = next - 1;
      continue;
    }
    if (depth === 1 && expectKey && !/\s/.test(c)) {
      KEY.lastIndex = i;
      const m = KEY.exec(text);
      if (m) keys.push(m[1] as string);
      expectKey = false;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('{(['.includes(c)) expectKey = ++depth === 1;
    else if ('})]'.includes(c) && --depth === 0) return keys;
    else if (c === ',' && depth === 1) expectKey = true;
  }
  return keys;
}

/** The kind whose names hold every key, when there are 2 keys or more. */
function kindOf(keys: string[], names: Map<string, Set<string>>): string | undefined {
  const norm = new Set(keys.map((k) => k.replaceAll('_', '-')));
  if (norm.size < 2) return undefined;
  for (const [kind, set] of names) if ([...norm].every((k) => set.has(k))) return kind;
  return undefined;
}

/** The name maps of one file. An assignment named `drivers` is the factory map of a Manager. */
export function fileNameMaps(file: string, text: string, names: Map<string, Set<string>>): NameMap[] {
  const py = file.endsWith('.py');
  const start = py ? PY_START : TS_START;
  const out: NameMap[] = [];
  let offset = 0;
  text.split('\n').forEach((line, index) => {
    const m = start.exec(line);
    if (m !== null && m[1] !== 'drivers') {
      const kind = kindOf(literalKeys(text, offset + m[0].length - 1, py), names);
      if (kind !== undefined) out.push({ file, line: index + 1, name: m[1] as string, kind });
    }
    offset += line.length + 1;
  });
  return out;
}

/** Every name map of module and CLI source under `root`. */
export function nameMaps(root: string): NameMap[] {
  const names = driverNames(root);
  const { ts, py } = sourceFiles(root);
  return [...ts, ...py].flatMap((file) => fileNameMaps(file, readFileSync(join(root, file), 'utf8'), names));
}

export const formatEntry = (m: NameMap): string => `${m.file} ${m.name}`;

/** The entries of the allow list: `<path> <name>` per line, `#` lines skipped. */
export function parseAllowList(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => {
      if (!/^\S+ \S+$/.test(l)) throw new LaunchwrightError('repo.driver_name_maps', `${ALLOW_LIST}: "${l}" is not "<path> <name>"`);
      return l;
    });
}

/** The name maps that no entry lists, and the entries that name no map. */
export function compareAllowList(found: NameMap[], allowed: string[]): { unlisted: NameMap[]; stale: string[] } {
  const seen = new Set(found.map(formatEntry));
  return { unlisted: found.filter((m) => !allowed.includes(formatEntry(m))), stale: allowed.filter((e) => !seen.has(e)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const found = nameMaps(root);
  if (process.argv.includes('--list')) {
    for (const m of found) console.log(`${formatEntry(m)} (${m.kind}, line ${m.line})`);
    process.exit(0);
  }
  const { unlisted, stale } = compareAllowList(found, parseAllowList(readFileSync(join(root, ALLOW_LIST), 'utf8')));
  for (const m of unlisted) console.error(`${m.file}:${m.line} ${m.name}: a map keyed by ${m.kind} driver names; ask the driver for the fact`);
  for (const e of stale) console.error(`${e}: no longer a name map; delete the line from ${ALLOW_LIST}`);
  if (unlisted.length + stale.length > 0) process.exit(1);
  console.log(`driver-name-maps: no map keyed by driver name beyond ${ALLOW_LIST}`);
}
