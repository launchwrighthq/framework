#!/usr/bin/env node
// Fails when two workspace packages declare different version ranges of one direct dependency.
// Module tests resolve the root node_modules, so two versions of one package can load at once and
// break `instanceof` checks (the undici 7 and 8 case). Keep one range per package across the repo.
// It also fails on a workspace cycle: two workspace packages that depend on each other, through any
// dependency kind, peers included. pnpm warns on such a cycle and cannot order the packages.
//   node tools/repo/check-deps.mjs
// The check reads `dependencies`, `devDependencies` and `optionalDependencies` of the root
// package.json and of every package that pnpm-workspace.yaml names. `workspace:` ranges are skipped.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KINDS = ['dependencies', 'devDependencies', 'optionalDependencies'];

/** The `packages:` globs of pnpm-workspace.yaml. A path segment is a name or `*` (any folder). */
function workspaceGlobs() {
  const text = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+['"]?([^'"#]+?)['"]?\s*$/.exec(line);
    if (item) globs.push(item[1]);
    else if (/^\S/.test(line)) inPackages = false;
  }
  return globs;
}

/** The package.json files of the workspace, the root one first. */
function packageFiles() {
  const files = [join(root, 'package.json')];
  for (const glob of workspaceGlobs()) {
    const segments = glob.replace(/\/+$/, '').split('/');
    if (segments.some((s) => s.includes('*') && s !== '*')) {
      throw new Error(`check-deps: pnpm-workspace.yaml glob "${glob}" is not supported; use names and "*" segments only`);
    }
    for (const d of expand(root, segments)) {
      const f = join(d, 'package.json');
      if (existsSync(f)) files.push(f);
    }
  }
  return files;
}

/** The folders that match the segments under `dir`. */
function expand(dir, segments) {
  if (segments.length === 0) return [dir];
  const [first, ...rest] = segments;
  const next = first === '*' ? subdirs(dir) : [join(dir, first)].filter((p) => existsSync(p) && statSync(p).isDirectory());
  return next.flatMap((d) => expand(d, rest));
}

function subdirs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => join(dir, name))
    .filter((p) => statSync(p).isDirectory())
    .sort();
}

/** dependency name -> range -> places that declare it */
const seen = new Map();
for (const file of packageFiles()) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  for (const kind of KINDS) {
    for (const [dep, range] of Object.entries(pkg[kind] ?? {})) {
      if (typeof range !== 'string' || range.startsWith('workspace:')) continue;
      const ranges = seen.get(dep) ?? new Map();
      const places = ranges.get(range) ?? [];
      places.push(`${pkg.name ?? relative(root, file)} (${kind})`);
      ranges.set(range, places);
      seen.set(dep, ranges);
    }
  }
}

const conflicts = [...seen.entries()].filter(([, ranges]) => ranges.size > 1).sort(([a], [b]) => a.localeCompare(b));
for (const [dep, ranges] of conflicts) {
  console.error(`${dep}: ${ranges.size} ranges`);
  for (const [range, places] of ranges) console.error(`  ${range}: ${places.join(', ')}`);
}
if (conflicts.length > 0) {
  console.error(`check-deps: ${conflicts.length} dependencies have more than one range. Align each on the newer range.`);
}

/**
 * The workspace cycles: each strongly connected group of two or more workspace packages, over
 * every dependency kind (an optional peer counts, because pnpm links it and warns on the cycle).
 * Each name in a group is sorted, and the groups are sorted by their first name.
 */
function workspaceCycles() {
  const manifests = packageFiles()
    .slice(1)
    .map((f) => JSON.parse(readFileSync(f, 'utf8')))
    .filter((p) => typeof p.name === 'string');
  const names = new Set(manifests.map((p) => p.name));
  const edges = new Map();
  for (const p of manifests) {
    const to = new Set();
    for (const kind of [...KINDS, 'peerDependencies']) {
      for (const dep of Object.keys(p[kind] ?? {})) if (names.has(dep) && dep !== p.name) to.add(dep);
    }
    edges.set(p.name, [...to].sort());
  }
  // Tarjan's algorithm, iterative so a deep graph cannot overflow the stack.
  let next = 0;
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const groups = [];
  for (const start of [...names].sort()) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    index.set(start, next);
    low.set(start, next++);
    stack.push(start);
    onStack.add(start);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const [v, i] = frame;
      const out = edges.get(v);
      if (i < out.length) {
        frame[1] = i + 1;
        const w = out[i];
        if (!index.has(w)) {
          index.set(w, next);
          low.set(w, next++);
          stack.push(w);
          onStack.add(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v), index.get(w)));
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(v)));
      }
      if (low.get(v) === index.get(v)) {
        const group = [];
        let w;
        do {
          w = stack.pop();
          onStack.delete(w);
          group.push(w);
        } while (w !== v);
        if (group.length > 1) groups.push(group.sort());
      }
    }
  }
  return groups.sort((a, b) => a[0].localeCompare(b[0]));
}

const cycles = workspaceCycles();
for (const group of cycles) console.error(`workspace cycle: ${group.join(', ')}`);
if (cycles.length > 0) {
  console.error(
    `check-deps: ${cycles.length} workspace cycles. A package must not depend on a package that depends on it, ` +
      'also through a peer or dev dependency. Move the shared part to the lower package or to kernel.',
  );
}
if (conflicts.length > 0 || cycles.length > 0) process.exit(1);
console.log(`check-deps: ${seen.size} direct dependencies, one range each; no workspace cycle`);
