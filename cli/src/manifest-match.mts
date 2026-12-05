// The manifest match and import boundary checks, part of `lw module check`.
// They read the module files as text and run no module code.
import { join } from 'node:path';
import { isFile, parseJsonFile, parseTomlFile, requireText, walkFiles } from './files.mts';
import type { ModuleManifest } from './registry.mts';
import { pyImports, tsImports } from './services/imports.mts';

export interface MatchFinding {
  /** The path relative to the module folder, with `/` separators. */
  file: string;
  rule: string;
  message: string;
}

const SCOPE = '@launchwrighthq/';
const TS_SOURCE = /\.(mts|ts|tsx)$/;
const SCOPED = /^@launchwrighthq\/([a-z0-9-]+)(\/.+)?$/;
const PY_MODULE = /^launchwright\.([a-z0-9_]+)/;
const TABLE_CALL = /\b(?:table|resolveTableName)\(\s*['"]([a-z0-9_-]+)['"]\s*,\s*['"]([a-z0-9_]+)['"]/g;
const PERMISSION_CALL = /\bdefinePermissions\(\s*['"]([a-z0-9_.-]+)['"]\s*,\s*\[([^\]]*)\]/g;
const COMMAND_NAME = /\bname:\s*['"]([a-z0-9:-]+)['"]/g;
const CONSOLE_PAGE = /(?:^|\/)console\/(?:[^/]+\/)*([a-z0-9-]+)\.page\.tsx$/;

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The modules that `manifest` lists in `requires`, at the top and in each submodule. */
export function requiredModules(manifest: ModuleManifest): Set<string> {
  const out = new Set(stringList(manifest.requires));
  for (const sub of Object.values(manifest.submodules ?? {})) for (const r of stringList(sub?.requires)) out.add(r);
  return out;
}

/** The source files of the TS side: `ts/src/**` and `ts/upgrades/**`, relative to the module folder. */
async function tsSources(dir: string): Promise<Array<{ file: string; text: string }>> {
  const out: Array<{ file: string; text: string }> = [];
  for (const sub of ['ts/src', 'ts/upgrades']) {
    for (const rel of (await walkFiles(join(dir, sub))).filter((f) => TS_SOURCE.test(f))) {
      out.push({ file: `${sub}/${rel}`, text: await requireText(join(dir, sub, rel)) });
    }
  }
  return out;
}

async function pySources(dir: string): Promise<Array<{ file: string; text: string }>> {
  const out: Array<{ file: string; text: string }> = [];
  for (const rel of (await walkFiles(join(dir, 'py', 'src'))).filter((f) => f.endsWith('.py'))) {
    out.push({ file: `py/src/${rel}`, text: await requireText(join(dir, 'py', 'src', rel)) });
  }
  return out;
}

/**
 * The `exports` keys of `<modulesDir>/<m>/ts/package.json`, or null when the module has no TS
 * package or the package has no `exports` field (Node then resolves any path).
 */
async function exportKeys(modulesDir: string, m: string, cache: Map<string, Set<string> | null>): Promise<Set<string> | null> {
  if (cache.has(m)) return cache.get(m) ?? null;
  const file = join(modulesDir, m, 'ts', 'package.json');
  let keys: Set<string> | null = null;
  if (await isFile(file)) {
    const exportsField = (await parseJsonFile(file)).exports;
    if (typeof exportsField === 'string') keys = new Set(['.']);
    else if (typeof exportsField === 'object' && exportsField !== null) keys = new Set(Object.keys(exportsField));
  }
  cache.set(m, keys);
  return keys;
}

/**
 * Import boundaries: a module imports only itself, the modules of its `requires`
 * (submodules included) and its optional peers, and only a path that the target `exports` lists.
 * TS optional peers are the `peerDependencies` of `ts/package.json`. Python optional peers are the
 * `launchwright-*` entries of `[project.optional-dependencies]` in `py/pyproject.toml`.
 */
export async function checkImports(dir: string, modulesDir: string, manifest: ModuleManifest): Promise<MatchFinding[]> {
  const findings: MatchFinding[] = [];
  const own = manifest.name;
  const required = requiredModules(manifest);
  const isModule = async (m: string): Promise<boolean> => isFile(join(modulesDir, m, 'module.toml'));

  const pkgFile = join(dir, 'ts', 'package.json');
  const tsPeers = new Set<string>();
  if (await isFile(pkgFile)) {
    const peers = (await parseJsonFile(pkgFile)).peerDependencies;
    for (const name of Object.keys(typeof peers === 'object' && peers !== null ? peers : {})) if (name.startsWith(SCOPE)) tsPeers.add(name.slice(SCOPE.length));
  }
  const exportsCache = new Map<string, Set<string> | null>();
  for (const { file, text } of await tsSources(dir)) {
    const seen = new Set<string>();
    for (const match of tsImports(file, text).map((s) => SCOPED.exec(s)).filter((m) => m !== null)) {
      const target = match[1] as string;
      const sub = match[2];
      const key = `${target}${sub ?? ''}`;
      if (seen.has(key) || !(await isModule(target))) continue;
      seen.add(key);
      if (target !== own && !required.has(target) && !tsPeers.has(target)) {
        findings.push({ file, rule: 'imports.boundary', message: `imports ${SCOPE}${target}, which module.toml requires does not list (nor ts/package.json peerDependencies)` });
        continue;
      }
      const keys = await exportKeys(modulesDir, target, exportsCache);
      if (keys !== null && !keys.has(sub ? `.${sub}` : '.')) {
        findings.push({ file, rule: 'imports.exports', message: `imports ${SCOPE}${key}, which the exports of ${target}/ts/package.json do not list` });
      }
    }
  }

  const pyproject = join(dir, 'py', 'pyproject.toml');
  const pyPeers = new Set<string>();
  if (await isFile(pyproject)) {
    const optional = ((await parseTomlFile(pyproject)).project as { 'optional-dependencies'?: Record<string, unknown> } | undefined)?.['optional-dependencies'];
    for (const req of Object.values(optional ?? {}).flatMap(stringList)) {
      const m = /^launchwright-([a-z0-9-]+)/.exec(req.trim());
      if (m?.[1]) pyPeers.add(m[1]);
    }
  }
  for (const { file, text } of await pySources(dir)) {
    const seen = new Set<string>();
    for (const match of pyImports(text).filter((i) => i.level === 0).map((i) => PY_MODULE.exec(i.module)).filter((m) => m !== null)) {
      const target = (match[1] as string).replaceAll('_', '-');
      if (seen.has(target) || target === own || !(await isModule(target))) continue;
      seen.add(target);
      if (!required.has(target) && !pyPeers.has(target)) {
        findings.push({ file, rule: 'imports.boundary', message: `imports launchwright.${match[1]}, which module.toml requires does not list (nor [project.optional-dependencies])` });
      }
    }
  }
  return findings;
}

/** Each `name` of `listed` that `defined` lacks, and the reverse, as findings on `file`. */
function compare(listed: string[], defined: Map<string, string>, what: string, manifestFile: string, noun = what.replace(/s$/, '')): MatchFinding[] {
  const out: MatchFinding[] = [];
  for (const name of listed) {
    if (!defined.has(name)) out.push({ file: manifestFile, rule: 'manifest.match', message: `[contributes] ${what} lists ${name}, which the code does not define` });
  }
  for (const [name, file] of defined) {
    if (!listed.includes(name)) out.push({ file, rule: 'manifest.match', message: `defines ${noun} ${name}, which module.toml [contributes] ${what} does not list` });
  }
  return out;
}

/**
 * Manifest match: `[contributes]` `tables`, `permissions`, `console` and `commands`
 * name what the code defines, and the code defines nothing more of them. A table is a
 * `table('<m>', '<key>')` call (or `resolveTableName` for a table that a module creates in SQL). A
 * permission is a leaf of `definePermissions('<prefix>', [...])`. A console page is a
 * `<name>.page.tsx` file under a `console/` folder; the match ignores the case of a
 * listed page.
 * An `lw <word>` command is a `commands/<word>.command.mts`
 * file, and `lw <word> <sub>` also lists a `<sub>.command.mts` file of subcommands, such as
 * `lw dev ps`. An `lw-<script>` command is a `[project.scripts]` entry of `py/pyproject.toml`.
 */
export async function checkManifestMatch(dir: string, manifest: ModuleManifest): Promise<MatchFinding[]> {
  const findings: MatchFinding[] = [];
  const contributes = manifest.contributes ?? {};
  const sources = await tsSources(dir);
  const hasTs = await isFile(join(dir, 'ts', 'package.json'));

  if (hasTs) {
    const tables = new Map<string, string>();
    for (const { file, text } of sources) {
      for (const m of text.matchAll(TABLE_CALL)) if (m[1] === manifest.name) tables.set(`${m[1]}.${m[2]}`, file);
    }
    findings.push(...compare(stringList(contributes.tables), tables, 'tables', 'module.toml'));

    const permissions = new Map<string, string>();
    for (const { file, text } of sources) {
      for (const m of text.matchAll(PERMISSION_CALL)) {
        for (const leaf of (m[2] as string).matchAll(/['"]([a-z0-9_-]+)['"]/g)) permissions.set(`${m[1]}.${leaf[1]}`, file);
      }
    }
    findings.push(...compare(stringList(contributes.permissions), permissions, 'permissions', 'module.toml'));

    const pages = new Map<string, string>();
    for (const { file } of sources) {
      const m = CONSOLE_PAGE.exec(file);
      if (m) pages.set(m[1] as string, file);
    }
    findings.push(...compare(stringList(contributes.console).map((p) => p.toLowerCase()), pages, 'console', 'module.toml', 'page'));
  }

  const listed = stringList(contributes.commands);
  const listedWords = [...new Set(listed.filter((c) => c.startsWith('lw ')).map((c) => c.split(/\s+/)[1] as string))];
  const subWords = new Set(listed.filter((c) => c.startsWith('lw ')).map((c) => c.split(/\s+/)[2]).filter((w): w is string => w !== undefined));
  // A command file `<word>.command.mts` must be listed; a listed word must be a file name or a
  // `name:` in a command file (one file can hold two specs, such as `ps` and `stop`). A file whose
  // specs are listed by `name:` passes too (`make-test.command.mts` holds `make:test` and `make:contract`).
  const files = new Map<string, string>();
  const names = new Set<string>();
  const fileNames = new Map<string, string[]>();
  for (const { file, text } of sources) {
    const m = /(?:^|\/)commands\/([a-z0-9-]+)\.command\.mts$/.exec(file);
    if (!m) continue;
    files.set(m[1] as string, file);
    const own = [...text.matchAll(COMMAND_NAME)].map((n) => n[1] as string);
    fileNames.set(file, own);
    for (const n of own) names.add(n);
  }
  for (const word of listedWords) {
    if (!files.has(word) && !names.has(word)) findings.push({ file: 'module.toml', rule: 'manifest.match', message: `[contributes] commands lists lw ${word}, which no commands/*.command.mts defines` });
  }
  for (const [word, file] of files) {
    const listedByName = (fileNames.get(file) ?? []).some((n) => n !== word && listedWords.includes(n));
    if (!listedWords.includes(word) && !subWords.has(word) && !listedByName) findings.push({ file, rule: 'manifest.match', message: `defines command lw ${word}, which module.toml [contributes] commands does not list` });
  }

  const scripts = [...new Set(listed.filter((c) => c.startsWith('lw-')).map((c) => c.split(/\s+/)[0] as string))];
  if (scripts.length > 0) {
    const pyproject = join(dir, 'py', 'pyproject.toml');
    const defined = (await isFile(pyproject)) ? ((await parseTomlFile(pyproject)).project as { scripts?: Record<string, unknown> } | undefined)?.scripts ?? {} : {};
    for (const script of scripts) {
      if (!(script in defined)) findings.push({ file: 'module.toml', rule: 'manifest.match', message: `[contributes] commands lists ${script}, which py/pyproject.toml [project.scripts] does not define` });
    }
  }
  return findings;
}
