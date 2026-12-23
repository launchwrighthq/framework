#!/usr/bin/env node
// Builds the release packages of the modules, the CLI and the themes.
//
//   node tools/release/pack.mjs [--version X.Y.Z] [--out DIR] [--no-wheels] [--tarballs] [module ...]
//
// For each module with `ts/package.json`, it writes `<out>/npm/<module>/`: the contents of `ts/`
// plus `module.toml`, `env.toml`, `README.md`, `stubs/`, `harness.toml`, `assets/`, `harness/` and
// the job kind contracts of `contracts/jobs/kinds/` when the module has them,
// and each `fixtures/` path that `launchwright.fixtures` of `ts/package.json` lists (the files that `src/` reads through `moduleFixture`). The `harness` package also carries a copy of its pinned agent-harness
// dev dependency (`agent-harness/`, its `VENDORED` parts). Without a module name, it also writes
// `<out>/npm/cli/` (the built `cli/dist/`; run `pnpm --dir cli build` first) and `<out>/npm/themes/<theme>/`. Each package.json
// gets the release version over the `0.0.0` of its repository copy, `workspace:` ranges become that version, and `files` and `exports`
// list what the package carries. The packages of `COMPILED` also carry `dist/`: ESM and CommonJS
// that tsup builds, type declarations that tsc writes and tsup bundles, and `exports` names them;
// `main`, `module`, `types` and `typesVersions` name them for a resolver that ignores `exports`.
// Then `npm pack --dry-run` lists the contents, and `--tarballs` writes each package tarball to `<out>/tarballs/`. For each
// module with `py/pyproject.toml`, `uv build --wheel` writes the wheel to `<out>/wheels/`, with the
// release version over the `0.0.0` of its repository pyproject and each sibling `launchwright-<m>`
// dependency pinned to it. The
// default version is the root `VERSION` file. The default output folder is
// `dist/release/` at the repo root.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The files and folders of a module, next to `ts/`, that its npm package also carries. */
export const MODULE_EXTRAS = ['module.toml', 'env.toml', 'README.md', 'stubs', 'harness.toml', 'assets', 'harness', 'contracts/jobs/kinds'];

/**
 * Dev dependencies of a module that its package carries in a folder of the same name: the
 * `harness` package installs agent-harness from its copy. Only the parts
 * that `ah install` reads go in, so the tests and the fixtures stay out.
 */
export const VENDORED = {
  harness: { dir: 'agent-harness', parts: ['bin', 'src', 'hooks', 'codex', 'skills', 'rules', 'githooks', 'harness.toml', 'pyproject.toml', 'README.md'] },
};

/**
 * The modules with a compiled build beside the source. Every key of `exports`
 * is an entry of one tsup build, so all entries share one set of chunks: a subpath never loads the
 * source copy of a token or an error class that another entry loads from `dist/`. tsup writes
 * `dist/<entry>.mjs`, `.cjs`, `.d.ts` and `.d.cts`. Every dependency and peer stays external, so
 * no `@launchwrighthq` package carries another.
 */
export const COMPILED = new Set(['kernel', 'llm']);

/**
 * The compiled entries of a package: one per key of `exports`, named after the subpath (`index`
 * for `.`, `store/testing` for `./store/testing`), with the source path that the key names.
 */
export function compiledEntries(exportsField) {
  return Object.entries(exportsField).map(([key, source]) => {
    if (typeof source !== 'string' || !source.startsWith('./')) throw new PackError(`exports ${key} must name one source file, not ${JSON.stringify(source)}`);
    return { entry: key === '.' ? 'index' : key.slice(2), key, source: source.slice(2) };
  });
}

/** Entries of `ts/` that stay out of the package. */
export const TS_SKIP = new Set(['node_modules', 'dist', 'tsconfig.json', '.turbo', 'tests']);

const REPOSITORY = 'git+https://github.com/launchwrighthq/framework.git';
const REGISTRY = 'https://registry.npmjs.org/';

export class PackError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'PackError';
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new PackError(`cannot read ${file}`, { cause });
  }
}

/** The module names under `<root>/modules` that have a `module.toml`, sorted. */
export function moduleNames(root = ROOT) {
  return readdirSync(join(root, 'modules'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(root, 'modules', e.name, 'module.toml')))
    .map((e) => e.name)
    .sort();
}

/** The release version: the one line of the root `VERSION` file. */
export function defaultVersion(root = ROOT) {
  const file = join(root, 'VERSION');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (cause) {
    throw new PackError(`cannot read ${file}`, { cause });
  }
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.length !== 1 || lines[0] === '') throw new PackError(`${file} must hold one line: the version`);
  return lines[0];
}

/** `workspace:*` becomes `version`, `workspace:^` becomes `^version`, `workspace:~` becomes `~version`. */
export function releaseRange(range, version) {
  if (typeof range !== 'string' || !range.startsWith('workspace:')) return range;
  const rest = range.slice('workspace:'.length);
  if (rest === '*' || rest === '') return version;
  if (rest === '^' || rest === '~') return `${rest}${version}`;
  return rest;
}

/**
 * The package.json of the release package: version, ranges, `files`, `exports` and the registry.
 * `directory` is the source folder in the repo. A package with `bin` and no `exports` (the CLI)
 * gets no `exports`.
 */
export function releaseManifest(pkg, { module, version, files, directory = `modules/${module}` }) {
  const out = { ...pkg, version };
  for (const kind of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    if (!out[kind]) continue;
    out[kind] = Object.fromEntries(Object.entries(out[kind]).map(([name, range]) => [name, releaseRange(range, version)]));
  }
  delete out.devDependencies;
  delete out.scripts;
  out.files = files;
  if (pkg.exports !== undefined || pkg.bin === undefined) {
    const exportsField = typeof pkg.exports === 'string' ? { '.': pkg.exports } : { ...(pkg.exports ?? { '.': './src/index.mts' }) };
    exportsField['./package.json'] = './package.json';
    if (files.includes('module.toml')) exportsField['./module.toml'] = './module.toml';
    out.exports = exportsField;
  }
  out.repository = { type: 'git', url: REPOSITORY, directory };
  out.publishConfig = { registry: REGISTRY, access: 'public' };
  return out;
}

/**
 * The `exports` field of the compiled entries: `import` and `require` each with its own `types`,
 * and `source` for a resolver that asks for the `.mts` source, such as TypeScript with
 * `customConditions: ["source"]`.
 */
export function compiledExports(entries) {
  const out = {};
  for (const { entry, key, source } of entries) {
    out[key] = {
      source: `./${source}`,
      import: { types: `./dist/${entry}.d.ts`, default: `./dist/${entry}.mjs` },
      require: { types: `./dist/${entry}.d.cts`, default: `./dist/${entry}.cjs` },
    };
  }
  return out;
}

/**
 * The fields of the compiled entries for a resolver that ignores `exports`, such as TypeScript with
 * `moduleResolution: node10` in a CommonJS project: `main`, `module` and `types` name the root
 * entry, and `typesVersions` maps each subpath to its CommonJS declarations.
 */
export function compiledLegacyFields(entries) {
  const out = {};
  const root = entries.find(({ key }) => key === '.');
  if (root !== undefined) {
    out.main = `./dist/${root.entry}.cjs`;
    out.module = `./dist/${root.entry}.mjs`;
    out.types = `./dist/${root.entry}.d.cts`;
  }
  const subpaths = entries.filter(({ key }) => key !== '.');
  if (subpaths.length > 0) out.typesVersions = { '*': Object.fromEntries(subpaths.map(({ entry }) => [entry, [`./dist/${entry}.d.cts`]])) };
  return out;
}

// The limit of one build step of a package, such as tsc or esbuild. A stuck tool gets SIGKILL.
const RUN_TIMEOUT_MS = 600_000;

function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: RUN_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error) throw new PackError(`cannot run ${cmd} ${args.join(' ')}`, { cause: result.error });
  if (result.status !== 0) {
    // tsc writes its errors to stdout.
    const tail = `${result.stderr || result.stdout || ''}`.trim().split('\n').slice(-20).join('\n');
    throw new PackError(`${cmd} ${args.join(' ')} failed in ${cwd} with code ${result.status}${tail ? `\n${tail}` : ''}`);
  }
  return result.stdout;
}

/**
 * True when git in `root` tracks `path` or a file under it. A folder left behind with only ignored
 * files, such as a `.ruff_cache`, is not part of the module and stays out of its package.
 */
function gitTracks(root, path) {
  return run('git', ['ls-files', '--', path], root).trim() !== '';
}

/**
 * Builds `<target>/dist/` of the compiled package `module` with the tsup of the repo root, from the
 * sources and the tsconfig of `modules/<module>/ts`. Splitting puts the code that two entries share
 * in one chunk, so `@launchwrighthq/llm/store` and the root share one `LLM` token.
 *
 * One `tsc --emitDeclarationOnly --noCheck` run writes the declarations of the entries, and tsup
 * bundles them into `.d.ts` and `.d.cts`. The declaration build of tsup type checks each file and
 * every workspace source it reaches, which takes several times longer than this path.
 * The gate step `typecheck` checks the types.
 */
export function buildDist(module, { entries, tsDir, target, root = ROOT }) {
  const tsup = join(root, 'node_modules', '.bin', 'tsup');
  if (!existsSync(tsup)) throw new PackError(`${tsup} is missing; run pnpm install first`);
  const types = join(target, '.types');
  const config = join(target, '.tsup.config.mjs');
  const own = readJson(join(tsDir, 'package.json'));
  const options = {
    entry: Object.fromEntries(entries.map(({ entry, source }) => [entry, join(tsDir, source)])),
    // Each package the source imports stays an import, as in the source package: `vitest` of the
    // test kits too, which is a dev dependency of `llm`.
    external: [...new Set(['dependencies', 'peerDependencies', 'devDependencies'].flatMap((field) => Object.keys(own[field] ?? {})))].sort(),
    skipNodeModulesBundle: true,
    format: ['esm', 'cjs'],
    outDir: join(target, 'dist'),
    tsconfig: join(tsDir, 'tsconfig.json'),
    platform: 'node',
    target: 'node22',
    splitting: true,
    // The CommonJS build gets `import.meta.url`, which `moduleFixture` of the test kits reads.
    shims: true,
    // tsup drops the `node:` prefix by default, and an edge or browser bundler knows a builtin by it.
    removeNodeProtocol: false,
    dts: { entry: Object.fromEntries(entries.map(({ entry, source }) => [entry, join(types, 'out', source.replace(/\.([cm]?)ts$/, '.d.$1ts'))])) },
    clean: true,
    silent: true,
  };
  const text = [
    `const options = ${JSON.stringify(options, null, 2)};`,
    "export default { ...options, outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }) };",
    '',
  ].join('\n');
  // The tsconfig sits outside the module, so it names the type roots that `types` reads.
  const typeRoots = [join(tsDir, 'node_modules', '@types'), join(root, 'node_modules', '@types')].filter((dir) => existsSync(dir));
  const compilerOptions = { noEmit: false, composite: false, declaration: true, emitDeclarationOnly: true, declarationMap: false, sourceMap: false, noCheck: true, rootDir: tsDir, outDir: join(types, 'out'), typeRoots };
  mkdirSync(types, { recursive: true });
  writeFileSync(join(types, 'tsconfig.json'), JSON.stringify({ extends: join(tsDir, 'tsconfig.json'), compilerOptions, include: [], files: entries.map(({ source }) => join(tsDir, source)) }));
  writeFileSync(config, text);
  try {
    run(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(types, 'tsconfig.json')], tsDir);
    run(tsup, ['--config', config], tsDir);
  } finally {
    rmSync(config, { force: true });
    rmSync(types, { recursive: true, force: true });
  }
  for (const { entry } of entries) {
    for (const ext of ['.mjs', '.cjs', '.d.ts', '.d.cts']) {
      if (!existsSync(join(target, 'dist', `${entry}${ext}`))) throw new PackError(`modules/${module}: tsup wrote no dist/${entry}${ext}`);
    }
  }
}

/** The files that `npm pack --dry-run` puts in the package folder `dir`, sorted. */
export function npmPackFiles(dir) {
  const text = run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], dir);
  let report;
  try {
    report = JSON.parse(text);
  } catch (cause) {
    throw new PackError(`npm pack --dry-run in ${dir} printed no JSON`, { cause });
  }
  const entry = Array.isArray(report) ? report[0] : undefined;
  if (!entry || !Array.isArray(entry.files)) throw new PackError(`npm pack --dry-run in ${dir} listed no files`);
  return entry.files.map((f) => f.path).sort();
}

/**
 * Writes the tarball of each package folder of `dirs` into `dest` with one `npm pack` run. One run
 * for all folders saves one npm start per package. Returns the tarball paths in the order of `dirs`.
 */
export function npmPackTarballs(dirs, dest) {
  if (dirs.length === 0) return [];
  mkdirSync(dest, { recursive: true });
  const text = run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', dest, ...dirs], dest);
  let report;
  try {
    report = JSON.parse(text);
  } catch (cause) {
    throw new PackError(`npm pack of ${dirs.length} folders printed no JSON`, { cause });
  }
  if (!Array.isArray(report) || report.length !== dirs.length) throw new PackError(`npm pack of ${dirs.length} folders named ${Array.isArray(report) ? report.length : 0} tarballs`);
  return report.map((entry, i) => {
    if (typeof entry?.filename !== 'string') throw new PackError(`npm pack in ${dirs[i]} named no tarball`);
    return join(dest, entry.filename);
  });
}

/**
 * The paths under `fixtures/` of the module that its package carries: `launchwright.fixtures` of
 * `ts/package.json`. Each is a file or a folder, relative to `modules/<module>/fixtures/`.
 */
export function packageFixtures(pkg, module) {
  const list = pkg.launchwright?.fixtures ?? [];
  if (!Array.isArray(list)) throw new PackError(`modules/${module}: launchwright.fixtures of ts/package.json must be a list`);
  for (const path of list) {
    if (typeof path !== 'string' || path === '' || path.startsWith('/') || path.split('/').includes('..')) {
      throw new PackError(`modules/${module}: launchwright.fixtures holds ${JSON.stringify(path)}, not a path inside fixtures/`);
    }
  }
  return list;
}

/**
 * Writes the npm package folder of `module` to `<out>/npm/<module>/` and returns it with the file
 * list of `npm pack --dry-run`. Returns null for a module without `ts/package.json`. With
 * `compile: false`, a module of `COMPILED` gets no `dist/` and keeps the source `exports`.
 */
export function packModule(module, { version, out, root = ROOT, dryRun = true, compile = true }) {
  const moduleDir = join(root, 'modules', module);
  const tsDir = join(moduleDir, 'ts');
  if (!existsSync(join(tsDir, 'package.json'))) return null;
  const target = join(out, 'npm', module);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  const entries = [];
  for (const name of readdirSync(tsDir).sort()) {
    if (TS_SKIP.has(name) || name === 'package.json' || name.endsWith('.tsbuildinfo')) continue;
    cpSync(join(tsDir, name), join(target, name), { recursive: true });
    entries.push(name);
  }
  for (const name of MODULE_EXTRAS) {
    const from = join(moduleDir, name);
    if (!existsSync(from) || !gitTracks(root, join('modules', module, name))) continue;
    if (entries.includes(name)) throw new PackError(`modules/${module}: ts/${name} and ${name} would both land at the package root`);
    cpSync(from, join(target, name), { recursive: true });
    entries.push(name);
  }
  const own = readJson(join(tsDir, 'package.json'));
  const fixtures = packageFixtures(own, module);
  if (fixtures.length > 0) {
    if (entries.includes('fixtures')) throw new PackError(`modules/${module}: ts/fixtures and the listed fixtures would both land at the package root`);
    for (const path of fixtures) {
      const from = join(moduleDir, 'fixtures', path);
      if (!existsSync(from)) throw new PackError(`modules/${module}: ts/package.json lists the fixture ${path}, but fixtures/${path} is missing`);
      cpSync(from, join(target, 'fixtures', path), { recursive: true });
    }
    entries.push('fixtures');
  }
  const vendored = VENDORED[module];
  if (vendored !== undefined) {
    if (entries.includes(vendored.dir)) throw new PackError(`modules/${module}: ${vendored.dir} would land twice at the package root`);
    const source = join(tsDir, 'node_modules', vendored.dir);
    if (!existsSync(join(source, 'bin', 'ah'))) throw new PackError(`modules/${module}: ${source} holds no bin/ah; run pnpm install first`);
    for (const part of vendored.parts) {
      const from = join(source, part);
      if (!existsSync(from)) continue;
      cpSync(from, join(target, vendored.dir, part), { recursive: true, filter: (src) => !src.includes('__pycache__') });
    }
    entries.push(vendored.dir);
  }
  const compiled = compile && COMPILED.has(module) ? compiledEntries(own.exports ?? { '.': './src/index.mts' }) : undefined;
  if (compiled !== undefined) {
    buildDist(module, { entries: compiled, tsDir, target, root });
    entries.push('dist');
  }
  const files = entries.sort();
  const pkg = releaseManifest(compiled === undefined ? own : { ...own, ...compiledLegacyFields(compiled), exports: compiledExports(compiled) }, { module, version, files });
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  return { module, name: pkg.name, dir: target, files: dryRun ? npmPackFiles(target) : null };
}

/** Entries of a CLI or theme folder that stay out of its package when its package.json has no `files`. */
export const FOLDER_SKIP = new Set([...TS_SKIP, 'package.json', 'tests', 'scripts']);

/**
 * Writes the npm package folder of the workspace package in `<root>/<directory>` to `target`. It
 * copies the `files` of its package.json and `README.md`, or each entry outside `FOLDER_SKIP` when
 * the package.json has no `files`.
 */
function packFolder(directory, { target, version, root, dryRun }) {
  const source = join(root, directory);
  const own = readJson(join(source, 'package.json'));
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const names = Array.isArray(own.files) ? [...own.files, 'README.md'] : readdirSync(source).filter((n) => !FOLDER_SKIP.has(n) && !n.endsWith('.tsbuildinfo'));
  const entries = [];
  for (const name of [...new Set(names)].sort()) {
    if (!existsSync(join(source, name))) continue;
    cpSync(join(source, name), join(target, name), { recursive: true });
    entries.push(name);
  }
  const pkg = releaseManifest(own, { module: directory, version, files: entries, directory });
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  return { name: own.name, dir: target, files: dryRun ? npmPackFiles(target) : null };
}

/**
 * Writes the package folder of `@launchwrighthq/cli` to `<out>/npm/cli/`: `dist/` (the bundle and
 * its catalogue) with the release version and ranges. The CLI must be built first.
 */
export function packCli({ version, out, root = ROOT, dryRun = true }) {
  if (!existsSync(join(root, 'cli', 'dist', 'main.mjs'))) throw new PackError('cli/dist/main.mjs is missing; run pnpm --dir cli build first');
  return { module: 'cli', ...packFolder('cli', { target: join(out, 'npm', 'cli'), version, root, dryRun }) };
}

/** The theme names under `<root>/themes` that have a package.json, sorted. */
export function themeNames(root = ROOT) {
  const dir = join(root, 'themes');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'package.json')))
    .map((e) => e.name)
    .sort();
}

/** Writes the package folder of `themes/<theme>` to `<out>/npm/themes/<theme>/`. */
export function packTheme(theme, { version, out, root = ROOT, dryRun = true }) {
  return { module: `themes/${theme}`, ...packFolder(join('themes', theme), { target: join(out, 'npm', 'themes', theme), version, root, dryRun }) };
}

/** The body of the `[project]` table of a pyproject.toml text, up to the next table. */
const PROJECT_TABLE = /^\[project\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m;
const VERSION_LINE = /^version\s*=\s*"([^"]+)"\s*$/m;

/** The `version` of the `[project]` table of a pyproject.toml text, or null. */
export function pyprojectVersion(text) {
  const table = PROJECT_TABLE.exec(text)?.[1] ?? '';
  return VERSION_LINE.exec(table)?.[1] ?? null;
}

/** `text` with `version` in the `[project]` table. Throws PackError when the table has no version line. */
function withProjectVersion(text, version) {
  const match = PROJECT_TABLE.exec(text);
  if (match === null || !VERSION_LINE.test(match[1])) throw new PackError(`the [project] table of a pyproject.toml has no version line to write ${version} into`);
  const start = match.index + match[0].length - match[1].length;
  return `${text.slice(0, start)}${match[1].replace(VERSION_LINE, `version = "${version}"`)}${text.slice(start + match[1].length)}`;
}

/** A quoted `launchwright-<m>` requirement. The lookbehind leaves out the `name` of the project itself. */
const SIBLING_REQUIREMENT = /(?<!^[ \t]*name[ \t]*=[ \t]*)"(launchwright-[a-z0-9-]+)(\[[^\]"]*\])?\s*(?:[<>=!~][^";]*)?(;[^"]*)?"/gm;

/**
 * `text` of a pyproject.toml with `version` as the project version, each `launchwright-<m>`
 * requirement pinned to `==<version>` with its extras and marker kept, and without the
 * `[tool.uv.sources]` table of the workspace.
 */
export function pinPyproject(text, version) {
  const pinned = withProjectVersion(text, version).replace(SIBLING_REQUIREMENT, (_all, name, extras = '', marker = '') => `"${name}${extras}==${version}${marker ? ` ${marker.trim()}` : ''}"`);
  return pinned.replace(/^\[tool\.uv\.sources\][ \t]*$[\s\S]*?(?=^\[|(?![\s\S]))/m, '');
}

/** Folder names that a wheel source copy leaves out. */
const WHEEL_COPY_SKIP = new Set(['node_modules', '__pycache__', '.ruff_cache', '.mypy_cache', '.pytest_cache', '.venv']);

/**
 * Copies `modules/<module>` without `ts/` to a temp folder and pins the sibling dependencies of its
 * pyproject (`pinPyproject`). The copy sits outside the repo, so uv sees no workspace around it.
 */
function wheelSource(module, version, root) {
  const from = join(root, 'modules', module);
  const dir = mkdtempSync(join(tmpdir(), `lw-wheel-${module}-`));
  cpSync(from, dir, { recursive: true, filter: (src) => relative(from, src) !== 'ts' && !WHEEL_COPY_SKIP.has(basename(src)) });
  const file = join(dir, 'py', 'pyproject.toml');
  writeFileSync(file, pinPyproject(readFileSync(file, 'utf8'), version));
  return dir;
}

/**
 * Builds the wheel of `module` with `uv build` into `<out>/wheels/`. The wheel carries `version`
 * over the `0.0.0` of the repository pyproject, and requires each sibling `launchwright-<m>`
 * package at `==<version>`.
 * Returns null for a module without `py/pyproject.toml`.
 */
export function buildWheel(module, { version, out, root = ROOT }) {
  if (!existsSync(join(root, 'modules', module, 'py', 'pyproject.toml'))) return null;
  const wheels = join(out, 'wheels');
  mkdirSync(wheels, { recursive: true });
  const before = new Set(readdirSync(wheels));
  const source = wheelSource(module, version, root);
  try {
    run('uv', ['build', '--wheel', '--out-dir', resolve(wheels), join(source, 'py')], source);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
  const built = readdirSync(wheels).filter((f) => f.endsWith('.whl') && !before.has(f));
  const name = `launchwright_${module.replaceAll('-', '_')}-${version}-`;
  const wheel = built.find((f) => f.startsWith(name)) ?? readdirSync(wheels).find((f) => f.startsWith(name) && f.endsWith('.whl'));
  if (!wheel) throw new PackError(`uv build for modules/${module}/py wrote no ${name}*.whl to ${wheels}`);
  return { module, file: join(wheels, wheel) };
}

/**
 * Packs `modules` (default: every module), then the CLI and every theme when no module is named.
 * Returns the npm packages and the wheels. With `tarballs`, each npm package also gets its tarball
 * in `<out>/tarballs/` (`tarball` of the entry). `compile: false` skips the tsup build of the
 * modules of `COMPILED` (see `packModule`). A release always compiles.
 */
export function packAll({ modules, version, out, root = ROOT, wheels = true, dryRun = true, tarballs = false, compile = true }) {
  const known = moduleNames(root);
  const all = !modules || modules.length === 0;
  const names = all ? known : modules;
  const unknown = names.filter((m) => !known.includes(m));
  if (unknown.length > 0) throw new PackError(`unknown modules: ${unknown.join(', ')}`);
  const npm = [];
  const built = [];
  for (const m of names) {
    const pkg = packModule(m, { version, out, root, dryRun, compile });
    if (pkg) npm.push(pkg);
    if (wheels) {
      const wheel = buildWheel(m, { version, out, root });
      if (wheel) built.push(wheel);
    }
  }
  if (all) {
    npm.push(packCli({ version, out, root, dryRun }));
    for (const theme of themeNames(root)) npm.push(packTheme(theme, { version, out, root, dryRun }));
  }
  if (!tarballs) return { npm, wheels: built };
  const files = npmPackTarballs(npm.map((p) => p.dir), join(out, 'tarballs'));
  return { npm: npm.map((p, i) => ({ ...p, tarball: files[i] })), wheels: built };
}

function parseArgs(argv) {
  const opts = { modules: [], version: undefined, out: undefined, wheels: true, tarballs: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version' || arg === '--out') {
      const value = argv[(i += 1)];
      if (!value) throw new PackError(`${arg} needs a value`);
      opts[arg.slice(2)] = value;
    } else if (arg === '--no-wheels') opts.wheels = false;
    else if (arg === '--tarballs') opts.tarballs = true;
    else if (arg.startsWith('-')) throw new PackError(`unknown option ${arg}`);
    else opts.modules.push(arg);
  }
  return opts;
}

function main(argv) {
  const opts = parseArgs(argv);
  const version = opts.version ?? defaultVersion();
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new PackError(`version ${version} is not X.Y.Z`);
  const out = resolve(opts.out ?? join(ROOT, 'dist', 'release'));
  const result = packAll({ modules: opts.modules, version, out, wheels: opts.wheels, tarballs: opts.tarballs });
  for (const p of result.npm) {
    console.log(`npm   ${p.name}@${version}  ${p.files.length} files  ${p.dir}`);
    for (const f of p.files) console.log(`        ${f}`);
    if (p.tarball) console.log(`        tarball ${p.tarball}`);
  }
  for (const w of result.wheels) console.log(`wheel ${w.file}`);
  console.log(`pack: ${result.npm.length} npm packages, ${result.wheels.length} wheels, version ${version}, in ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof PackError)) throw error;
    console.error(`pack: ${error.message}`);
    process.exitCode = 1;
  }
}
