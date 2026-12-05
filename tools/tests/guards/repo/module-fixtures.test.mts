// A module source file that reads a file of the module's `fixtures/` folder must read it through
// `moduleFixture` (TS) or `module_fixture` (Python), and the package must ship that file: the
// `launchwright.fixtures` list of `ts/package.json` for npm, and a hatch `force-include` of
// `py/pyproject.toml` for the wheel. A read past the package folder works in the repo and fails
// in every installed package.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const MODULES = readdirSync(join(ROOT, 'modules'), { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(ROOT, 'modules', e.name, 'module.toml')))
  .map((e) => e.name)
  .sort();

/** The files under `dir` whose name matches `pattern`, as paths relative to the repo root. */
function sources(dir: string, pattern: RegExp): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== '__pycache__') walk(join(d, e.name));
      } else if (pattern.test(e.name)) out.push(relative(ROOT, join(d, e.name)));
    }
  };
  walk(dir);
  return out.sort();
}

/** One fixture read: the source file and the path under `fixtures/`, cut before a `${`. */
interface Read {
  file: string;
  path: string;
}

/** True when the shipped entry `entry` (a file or a folder) holds the read path `path`. */
const covers = (entry: string, path: string): boolean => path === entry || path.startsWith(`${entry}/`);

const TS_REPO_READ = /new URL\(\s*['`](?:\.\.\/)+fixtures\//;
const TS_READ = /moduleFixture\(\s*import\.meta\.url\s*,\s*(['`])([^'`]*)\1/g;
const TS_CALL = /moduleFixture\(\s*import\.meta\.url\s*,\s*(.)/g;
/** The helpers themselves hold the one repo-layout read of each language. */
const HELPERS = new Set(['modules/kernel/ts/src/services/module-fixture.mts', 'modules/kernel/py/src/launchwright/kernel/module_fixture.py']);
const PY_REPO_READ = /parents\[\d+\]\s*\/\s*"fixtures"/;
const PY_READ = /module_fixture\(\s*"([^"]+)",\s*"([^"]+)"\s*\)/g;
const PY_CALL = /(?<!def )module_fixture\(\s*(.)/g;

function tsReads(module: string): { reads: Read[]; problems: string[] } {
  const reads: Read[] = [];
  const problems: string[] = [];
  for (const file of sources(join(ROOT, 'modules', module, 'ts', 'src'), /\.(?:mts|ts|tsx)$/)) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    if (!HELPERS.has(file) && TS_REPO_READ.test(text)) problems.push(`${file} reads fixtures/ with a URL past its package folder; use moduleFixture`);
    for (const m of text.matchAll(TS_CALL)) {
      if (m[1] !== "'" && m[1] !== '`') problems.push(`${file} passes moduleFixture a path that is not a literal`);
    }
    for (const m of text.matchAll(TS_READ)) reads.push({ file, path: (m[2] ?? '').split('${')[0] ?? '' });
  }
  return { reads, problems };
}

function pyReads(module: string): { reads: Read[]; problems: string[] } {
  const reads: Read[] = [];
  const problems: string[] = [];
  const pkg = `launchwright.${module.replaceAll('-', '_')}`;
  for (const file of sources(join(ROOT, 'modules', module, 'py', 'src'), /\.py$/)) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    if (!HELPERS.has(file) && PY_REPO_READ.test(text)) problems.push(`${file} reads fixtures/ through parents[]; use module_fixture`);
    for (const m of text.matchAll(PY_CALL)) {
      if (m[1] !== '"') problems.push(`${file} passes module_fixture a package that is not a literal`);
    }
    for (const m of text.matchAll(PY_READ)) {
      if (m[1] !== pkg) problems.push(`${file} reads the fixtures of ${m[1]}, not of its own package ${pkg}`);
      reads.push({ file, path: m[2] ?? '' });
    }
  }
  return { reads, problems };
}

/** The `launchwright.fixtures` list of `ts/package.json`. */
function npmShipped(module: string): string[] {
  const file = join(ROOT, 'modules', module, 'ts', 'package.json');
  if (!existsSync(file)) return [];
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as { launchwright?: { fixtures?: string[] } };
  return pkg.launchwright?.fixtures ?? [];
}

/** The fixture paths of the hatch `force-include` table, with the problems of each entry. */
function wheelShipped(module: string): { shipped: string[]; problems: string[] } {
  const file = join(ROOT, 'modules', module, 'py', 'pyproject.toml');
  if (!existsSync(file)) return { shipped: [], problems: [] };
  const toml = parse(readFileSync(file, 'utf8')) as { tool?: { hatch?: { build?: { targets?: { wheel?: { 'force-include'?: Record<string, string> } } } } } };
  const table = toml.tool?.hatch?.build?.targets?.wheel?.['force-include'] ?? {};
  const target = `launchwright/${module.replaceAll('-', '_')}/fixtures/`;
  const shipped: string[] = [];
  const problems: string[] = [];
  for (const [from, to] of Object.entries(table)) {
    if (!from.startsWith('../fixtures/')) continue;
    const path = from.slice('../fixtures/'.length);
    if (to !== `${target}${path}`) problems.push(`modules/${module}/py/pyproject.toml puts ${from} at ${to}, not at ${target}${path}`);
    shipped.push(path);
  }
  return { shipped, problems };
}

/** The problems of one module: a repo-only read, a read its package does not ship, a missing fixture. */
function moduleProblems(module: string): string[] {
  const ts = tsReads(module);
  const py = pyReads(module);
  const wheel = wheelShipped(module);
  const npm = npmShipped(module);
  const problems = [...ts.problems, ...py.problems, ...wheel.problems];
  for (const r of ts.reads) {
    if (!npm.some((e) => covers(e, r.path))) problems.push(`${r.file} reads fixtures/${r.path}, which launchwright.fixtures of modules/${module}/ts/package.json does not list`);
  }
  for (const r of py.reads) {
    if (!wheel.shipped.some((e) => covers(e, r.path))) problems.push(`${r.file} reads fixtures/${r.path}, which the force-include of modules/${module}/py/pyproject.toml does not ship`);
  }
  for (const path of [...npm, ...wheel.shipped]) {
    if (!existsSync(join(ROOT, 'modules', module, 'fixtures', path))) problems.push(`modules/${module} ships fixtures/${path}, which does not exist`);
  }
  return problems;
}

describe('module fixtures', () => {
  it('ships every fixture file that a module source reads', () => {
    expect(MODULES.flatMap(moduleProblems)).toEqual([]);
  });

  it('finds the fixture reads of the storage and proxy modules', () => {
    // A pattern that matches nothing would pass the check above for every module.
    expect(tsReads('proxy').reads.map((r) => r.path).sort()).toEqual(['contract/proxy.cases.json', 'geo/country-centroids.json']);
    expect(pyReads('storage').reads.map((r) => r.path)).toEqual(['contract']);
  });
});
