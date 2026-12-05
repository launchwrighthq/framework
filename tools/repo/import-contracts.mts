// The Python import boundaries of the module layout through import-linter. One forbidden contract per module with a Python package:
// `launchwright.<m>` imports no other module package beyond the data that `lw module check` reads,
// which is `requires` of module.toml and of each submodule, and the `launchwright-<m>` entries of
// `[project.optional-dependencies]`. Only direct imports count, as in checkImports. Before the
// contracts, `dependencyFindings` checks the dependency lists of each module pyproject.
//   node --import tsx tools/repo/import-contracts.mts            run lint-imports on the tree
//   node --import tsx tools/repo/import-contracts.mts --print    print the generated config
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { requiredModules } from '../../cli/src/manifest-match.mts';
import type { ModuleManifest } from '../../cli/src/registry.mts';

/** One module with a Python package: its name, its package and the modules it may import. */
export interface PythonModule {
  name: string;
  /** The import name, `launchwright.<name with _>`. */
  pkg: string;
  /** The `py/src` folder. */
  src: string;
  allowed: Set<string>;
}

/** The `launchwright-<m>` names of `[project.optional-dependencies]` of a pyproject.toml. */
function optionalModules(pyproject: string): string[] {
  const project = (parse(readFileSync(pyproject, 'utf8')) as { project?: { 'optional-dependencies'?: Record<string, unknown> } }).project;
  const lists = Object.values(project?.['optional-dependencies'] ?? {});
  const reqs = lists.flatMap((l) => (Array.isArray(l) ? l.filter((r): r is string => typeof r === 'string') : []));
  return reqs.flatMap((r) => /^launchwright-([a-z0-9-]+)/.exec(r.trim())?.[1] ?? []);
}

/** Each module of `<root>/modules` with a Python package, by name. */
export function pythonModules(root: string): PythonModule[] {
  const dir = join(root, 'modules');
  const out: PythonModule[] = [];
  for (const folder of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const toml = join(dir, folder, 'module.toml');
    if (!existsSync(toml)) continue;
    const manifest = parse(readFileSync(toml, 'utf8')) as unknown as ModuleManifest;
    const src = join(dir, folder, 'py', 'src');
    const pkgName = manifest.name.replaceAll('-', '_');
    if (!existsSync(join(src, 'launchwright', pkgName))) continue;
    const pyproject = join(dir, folder, 'py', 'pyproject.toml');
    const peers = existsSync(pyproject) ? optionalModules(pyproject) : [];
    out.push({ name: manifest.name, pkg: `launchwright.${pkgName}`, src, allowed: new Set([manifest.name, ...requiredModules(manifest), ...peers]) });
  }
  return out;
}

/** The import-linter config of `modules`: the root packages and one forbidden contract per module. */
export function importContracts(modules: PythonModule[]): string {
  const list = (items: string[]): string => items.map((i) => `\n    ${i}`).join('');
  const lines = ['[importlinter]', `root_packages =${list(modules.map((m) => m.pkg))}`, 'include_external_packages = False', ''];
  for (const m of modules) {
    const forbidden = modules.filter((o) => !m.allowed.has(o.name)).map((o) => o.pkg);
    if (forbidden.length === 0) continue;
    lines.push(
      `[importlinter:contract:${m.name}]`,
      `name = ${m.pkg} imports only the modules that module.toml requires`,
      'type = forbidden',
      `source_modules =${list([m.pkg])}`,
      `forbidden_modules =${list(forbidden)}`,
      'allow_indirect_imports = True',
      '',
    );
  }
  return lines.join('\n');
}

/** The distribution name of a requirement string, such as `httpx` of `httpx[socks]>=0.28`. */
function requirementName(req: string): string {
  return /^[A-Za-z0-9._-]+/.exec(req.trim())?.[0].toLowerCase() ?? req;
}

/**
 * The dependency list findings of one pyproject: an extra that repeats a main dependency, and a
 * `launchwright-<m>` main dependency that the package does not import and `requires` does not name.
 * `requires` is the top-level list of module.toml. `sources` is the text of each `py/src` file.
 */
export function pyprojectFindings(module: string, pyproject: string, requires: readonly string[], sources: readonly string[]): string[] {
  const project = (parse(pyproject) as { project?: { dependencies?: string[]; 'optional-dependencies'?: Record<string, string[]> } }).project ?? {};
  const main = new Set((project.dependencies ?? []).map(requirementName));
  const findings: string[] = [];
  for (const [extra, reqs] of Object.entries(project['optional-dependencies'] ?? {})) {
    const repeated = reqs.map(requirementName).filter((n) => main.has(n));
    if (repeated.length > 0) findings.push(`${module}: the extra ${extra} repeats the main dependencies ${repeated.join(', ')}`);
  }
  for (const name of main) {
    const sibling = /^launchwright-([a-z0-9-]+)$/.exec(name)?.[1];
    if (sibling === undefined || requires.includes(sibling)) continue;
    const imported = new RegExp(`^\\s*(?:from|import)\\s+launchwright\\.${sibling.replaceAll('-', '_')}\\b`, 'm');
    if (!sources.some((text) => imported.test(text))) findings.push(`${module}: the dependency ${name} is neither imported nor in requires of module.toml`);
  }
  return findings;
}

/** The `.py` files under `dir`, recursively. */
function pythonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith('.py'))
    .map((e) => join(e.parentPath, e.name));
}

/** `pyprojectFindings` of each module of `<root>/modules` with a `py/pyproject.toml`. */
export function dependencyFindings(root: string): string[] {
  const dir = join(root, 'modules');
  const findings: string[] = [];
  for (const folder of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const pyproject = join(dir, folder, 'py', 'pyproject.toml');
    const toml = join(dir, folder, 'module.toml');
    if (!existsSync(pyproject) || !existsSync(toml)) continue;
    const manifest = parse(readFileSync(toml, 'utf8')) as unknown as ModuleManifest;
    const requires = Array.isArray(manifest.requires) ? manifest.requires.filter((r): r is string => typeof r === 'string') : [];
    const sources = pythonFiles(join(dir, folder, 'py', 'src')).map((f) => readFileSync(f, 'utf8'));
    findings.push(...pyprojectFindings(folder, readFileSync(pyproject, 'utf8'), requires, sources));
  }
  return findings;
}

/**
 * Runs `lint-imports` on the contracts of `root` through `uv run --no-sync`, with the `py/src`
 * folder of each module first on PYTHONPATH, so a fixture tree resolves too.
 */
export function lintImports(root: string): { status: number; output: string } {
  const modules = pythonModules(root);
  if (modules.length === 0) throw new LaunchwrightError('repo.import_contracts', `${join(root, 'modules')} holds no module with a Python package`);
  const dir = mkdtempSync(join(tmpdir(), 'lw-import-contracts-'));
  try {
    const config = join(dir, 'importlinter.ini');
    writeFileSync(config, importContracts(modules));
    const pythonPath = [...modules.map((m) => m.src), ...(process.env.PYTHONPATH ? [process.env.PYTHONPATH] : [])].join(delimiter);
    const run = spawnSync('uv', ['run', '--no-sync', 'lint-imports', config, '--no-cache'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PYTHONPATH: pythonPath },
    });
    if (run.error !== undefined) throw new LaunchwrightError('repo.import_contracts', `uv did not start: ${run.error.message}`, { cause: run.error });
    return { status: run.status ?? 1, output: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  if (process.argv.includes('--print')) {
    process.stdout.write(importContracts(pythonModules(root)));
    process.exit(0);
  }
  const findings = dependencyFindings(root);
  for (const f of findings) process.stdout.write(`${f}\n`);
  const { status, output } = lintImports(root);
  process.stdout.write(output);
  process.exit(findings.length > 0 ? 1 : status);
}
