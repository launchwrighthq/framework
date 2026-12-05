// 0.17.0 publishes the framework module `qa` as `@launchwrighthq/qa-adapter`, and the standalone QA
// library keeps the name `@launchwrighthq/qa`. This codemod moves each import of
// `@launchwrighthq/qa` and of its subpaths to `@launchwrighthq/qa-adapter`, and renames the
// dependency in each package.json of the project. A dependency on the library itself (a git spec
// of launchwrighthq/qa) stays, and the codemod reports it. It is safe to run twice.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const FROM = '@launchwrighthq/qa';
const TO = '@launchwrighthq/qa-adapter';
const SOURCE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage']);
const QUOTED = /(['"`])@launchwrighthq\/qa(?=['"`/])/g;
const LIBRARY_SPEC = /launchwrighthq\/qa(?:\.git)?(?:#|$)/;
const FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** The files under `dir` whose name `match` accepts, outside the build, dependency and dot folders. */
function filesUnder(dir, match) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path, match));
    else if (match(entry.name)) out.push(path);
  }
  return out.sort();
}

/** The text with each quoted `@launchwrighthq/qa` specifier moved to the adapter, and the count. */
export function rewriteImports(text) {
  let count = 0;
  const next = text.replace(QUOTED, (_whole, quote) => {
    count += 1;
    return `${quote}${TO}`;
  });
  return { text: next, count };
}

/**
 * The package.json data with the dependency on the framework module renamed in place, the fields
 * it renamed, and the fields that hold the library itself.
 */
export function renameDependency(pkg) {
  const renamed = [];
  const library = [];
  const next = { ...pkg };
  for (const field of FIELDS) {
    const deps = pkg[field];
    if (deps === undefined || deps === null || !(FROM in deps)) continue;
    if (LIBRARY_SPEC.test(String(deps[FROM]))) {
      library.push(field);
      continue;
    }
    // A manifest that already lists the adapter keeps that entry and drops the old name.
    const kept = Object.entries(deps).filter(([name]) => !(name === FROM && TO in deps));
    next[field] = Object.fromEntries(kept.map(([name, range]) => [name === FROM ? TO : name, range]));
    renamed.push(field);
  }
  return { pkg: next, renamed, library };
}

function moveSources(root, say) {
  for (const file of filesUnder(root, (name) => SOURCE.test(name) && !name.endsWith('.d.ts'))) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes(FROM)) continue;
    const { text: next, count } = rewriteImports(text);
    if (count === 0) continue;
    writeFileSync(file, next);
    say(`moved ${count} import${count === 1 ? '' : 's'} to ${TO} in ${relative(root, file)}`);
  }
}

function moveManifests(root, say) {
  for (const file of filesUnder(root, (name) => name === 'package.json')) {
    const { pkg, renamed, library } = renameDependency(JSON.parse(readFileSync(file, 'utf8')));
    const rel = relative(root, file);
    if (renamed.length > 0) {
      writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
      say(`renamed ${FROM} to ${TO} in ${renamed.join(', ')} of ${rel}`);
    }
    for (const field of library) say(`${rel} ${field} holds the QA library ${FROM} itself: a framework app imports ${TO}; remove the library by hand when nothing else needs it`);
  }
}

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function qaAdapter(ctx) {
  const say = (line) => ctx.out(`0.17.0 qa adapter: ${line}`);
  moveSources(ctx.root, say);
  moveManifests(ctx.root, say);
}
