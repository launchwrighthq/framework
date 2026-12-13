// Packs `ci`, `harness` and `env` and checks what each package carries. Then installs packed
// tarballs with npm into a temp folder and runs them.
//   pnpm lw-test tools
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultVersion, moduleNames, packAll, packModule, pyprojectVersion, releaseRange, ROOT, themeNames } from '../../../release/pack.mjs';
import { installTarballs } from '../../../release/registry.mjs';

// The output sits under the ignored `tools/.lw/` folder, so the packed `ci` and `harness` sources
// resolve `@launchwrighthq/kernel` and `smol-toml` from the packages of `tools/` when the test
// imports them.
mkdirSync(join(ROOT, 'tools', '.lw'), { recursive: true });
const out = mkdtempSync(join(ROOT, 'tools', '.lw', 'pack-test-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

interface Packed {
  npm: Array<{ module: string; name: string; dir: string; files: string[] | null; tarball?: string }>;
  wheels: Array<{ module: string; file: string }>;
}

describe('tools/release/pack.mjs', () => {
  const version = defaultVersion() as string;
  const result = packAll({ modules: ['ci', 'harness', 'env'], version, out }) as Packed;
  const files = (m: string): string[] => result.npm.find((p) => p.module === m)?.files ?? [];
  const manifest = (m: string): Record<string, any> => JSON.parse(readFileSync(join(out, 'npm', m, 'package.json'), 'utf8'));

  it('packs ts/ with module.toml, stubs and the agent-harness copy', () => {
    expect(result.npm.map((p) => p.module)).toEqual(['ci', 'harness', 'env']);
    expect(files('ci')).toEqual(expect.arrayContaining(['package.json', 'module.toml', 'README.md', 'src/index.mts', 'src/services/stubs.mts', 'stubs/.github/workflows/gate.yml', 'stubs/.github/workflows/release.yml', 'stubs/.github/workflows/images.yml']));
    expect(files('harness')).toEqual(expect.arrayContaining(['module.toml', 'agent-harness/bin/ah', 'agent-harness/harness.toml', 'agent-harness/src/agent_harness/cli.py', 'agent-harness/skills/lw-land/SKILL.md', 'src/commands/harness.command.mts']));
    expect(files('harness').filter((f) => f.startsWith('agent-harness/tests/') || f.includes('__pycache__'))).toEqual([]);
    expect(files('env')).toEqual(expect.arrayContaining(['module.toml', 'src/index.mts', 'src/commands/env.command.mts']));
    for (const m of ['ci', 'harness', 'env']) {
      expect(files(m).filter((f) => f.startsWith('node_modules/') || f === 'tsconfig.json')).toEqual([]);
    }
  });

  it('writes the release version, files and exports into package.json', () => {
    const ci = manifest('ci');
    expect(ci.version).toBe(version);
    expect(ci.dependencies['@launchwrighthq/kernel']).toBe(version);
    expect(ci.files).toEqual(['README.md', 'fixtures', 'module.toml', 'src', 'stubs']);
    expect(ci.exports).toEqual({ '.': './src/index.mts', './module.toml': './module.toml', './package.json': './package.json', './testing': './src/testing/index.mts' });
    expect(ci.scripts).toBeUndefined();
    expect(ci.devDependencies).toBeUndefined();
    expect(manifest('harness').files).toEqual(['README.md', 'agent-harness', 'module.toml', 'src']);
  });

  it('builds the wheel of a module with py/ at the release version', () => {
    expect(result.wheels.map((w) => w.module)).toEqual(['env']);
    expect(basename(result.wheels[0]!.file)).toBe(`launchwright_env-${version}-py3-none-any.whl`);
  });

  it('writes the release version and the pinned sibling packages into the wheel metadata', () => {
    // The repository pyproject holds 0.0.0, so the version comes from the pack alone.
    const read = 'import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1])\nprint(z.read(next(n for n in z.namelist() if n.endswith(".dist-info/METADATA"))).decode())';
    const metadata = execFileSync('python3', ['-I', '-c', read, result.wheels[0]!.file], { encoding: 'utf8' }).split('\n');
    expect(metadata.filter((l) => l.startsWith('Version: '))).toEqual([`Version: ${version}`]);
    expect(metadata.filter((l) => l.startsWith('Requires-Dist: launchwright-'))).toEqual([`Requires-Dist: launchwright-kernel==${version}`]);
  });

  it('lets the packed ci module find its stubs in the package folder', async () => {
    const stubs = (await import(pathToFileURL(join(out, 'npm', 'ci', 'src', 'services', 'stubs.mts')).href)) as { STUBS_DIR: string };
    expect(stubs.STUBS_DIR).toBe(`${join(out, 'npm', 'ci', 'stubs', '.github', 'workflows')}/`);
    const repo = (await import(pathToFileURL(join(ROOT, 'modules', 'ci', 'ts', 'src', 'services', 'stubs.mts')).href)) as { STUBS_DIR: string };
    expect(repo.STUBS_DIR).toBe(`${join(ROOT, 'modules', 'ci', 'stubs', '.github', 'workflows')}/`);
  });

  it('lets the packed harness module find the agent-harness copy and the repo module its pin', async () => {
    const packed = (await import(pathToFileURL(join(out, 'npm', 'harness', 'src', 'index.mts')).href)) as { AGENT_HARNESS_DIR: string };
    expect(packed.AGENT_HARNESS_DIR).toBe(`${join(out, 'npm', 'harness', 'agent-harness')}/`);
    const repo = (await import(pathToFileURL(join(ROOT, 'modules', 'harness', 'ts', 'src', 'index.mts')).href)) as { AGENT_HARNESS_DIR: string };
    expect(repo.AGENT_HARNESS_DIR).toBe(`${join(ROOT, 'modules', 'harness', 'ts', 'node_modules', 'agent-harness')}/`);
  });

  it('leaves out a module folder that holds only files git ignores', async () => {
    const root = await tmpDir();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
    mkdirSync(join(root, 'modules/demo/ts'), { recursive: true });
    mkdirSync(join(root, 'modules/demo/assets/.ruff_cache'), { recursive: true });
    writeFileSync(join(root, 'modules/demo/ts/package.json'), '{ "name": "@launchwrighthq/demo", "version": "0.0.0" }\n');
    writeFileSync(join(root, 'modules/demo/module.toml'), 'name = "demo"\n');
    writeFileSync(join(root, 'modules/demo/assets/.ruff_cache/.gitignore'), '*\n');
    git('init', '--quiet');
    git('add', 'modules');
    const demo = packModule('demo', { version: '1.0.0', out: join(root, 'out'), root, dryRun: false }) as { dir: string };
    expect((JSON.parse(readFileSync(join(demo.dir, 'package.json'), 'utf8')) as { files: string[] }).files).toEqual(['module.toml']);
  });

  it('carries the job kind contracts of a module beside its module.toml', async () => {
    const root = await tmpDir();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
    const contract = `${JSON.stringify({ kind: 'demo.run', owner: 'ai', payload: { type: 'object' } })}\n`;
    mkdirSync(join(root, 'modules/demo/ts'), { recursive: true });
    mkdirSync(join(root, 'modules/demo/contracts/jobs/kinds'), { recursive: true });
    writeFileSync(join(root, 'modules/demo/ts/package.json'), '{ "name": "@launchwrighthq/demo", "version": "0.0.0" }\n');
    writeFileSync(join(root, 'modules/demo/module.toml'), 'name = "demo"\n');
    writeFileSync(join(root, 'modules/demo/contracts/jobs/kinds/demo.run.json'), contract);
    git('init', '--quiet');
    git('add', 'modules');
    const demo = packModule('demo', { version: '1.0.0', out: join(root, 'out'), root, dryRun: false }) as { dir: string };
    expect((JSON.parse(readFileSync(join(demo.dir, 'package.json'), 'utf8')) as { files: string[] }).files).toEqual(['contracts/jobs/kinds', 'module.toml']);
    expect(readFileSync(join(demo.dir, 'contracts/jobs/kinds/demo.run.json'), 'utf8')).toBe(contract);
  });

  it('maps workspace ranges and reads the pyproject version', () => {
    expect(releaseRange('workspace:*', '1.2.3')).toBe('1.2.3');
    expect(releaseRange('workspace:^', '1.2.3')).toBe('^1.2.3');
    expect(releaseRange('^4.0.0', '1.2.3')).toBe('^4.0.0');
    expect(pyprojectVersion('[project]\nname = "x"\nversion = "0.3.0"\n\n[tool.x]\nversion = "9"\n')).toBe('0.3.0');
  });
});

/** The npm cache of the install, beside the pnpm store that it copies. */
const INSTALL_CACHE = join(ROOT, 'node_modules', '.cache', 'lw-release-install');
// The store tarballs go to one folder of the host, so a gate in a new devbox workspace reuses the
// tarballs of every earlier gate. Cold, writing them passed the 120 s hook limit under load.
const STORE_CACHE = join(homedir(), '.cache', 'lw-release-install', 'store');

// Installs the tarballs with npm into a temp folder outside the repo, against a local registry of
// the pnpm store. The installed code runs under tsx, as `lw` runs module code.
describe('packed tarballs installed with npm', () => {
  const version = defaultVersion() as string;
  const work = mkdtempSync(join(tmpdir(), 'lw-install-'));
  const stop = new AbortController();
  let install: Promise<string> | undefined;
  // npm runs on after a hook passes its limit. Cleanup ends npm and waits for its exit, so npm
  // writes nothing into the folder while rmSync empties it.
  afterAll(async () => {
    stop.abort();
    await Promise.allSettled([install]);
    rmSync(work, { recursive: true, force: true });
  });
  const tsx = pathToFileURL(fileURLToPath(import.meta.resolve('tsx'))).href;

  /** Runs `code` as an ES module in the install folder under tsx. Returns its stdout. */
  function runInstalled(dir: string, code: string): string {
    const file = join(dir, 'probe.mjs');
    writeFileSync(file, code);
    const result = spawnSync(process.execPath, ['--import', tsx, file], { cwd: dir, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`probe failed with code ${result.status}:\n${result.stderr}`);
    return result.stdout;
  }

  const dir = join(work, 'install');
  let packed: Packed;
  /**
   * Packs every module, the CLI and the themes, and installs all tarballs together, once for the
   * tests of this block. The CLI package needs `cli/dist`: run `pnpm --dir cli build` first. The
   * pack skips the slow tsup build of kernel and llm: compiled.test.mts installs and runs that build.
   * The install cache outlives the run, so a later run reuses the store tarballs and the npm cache.
   */
  beforeAll(async () => {
    packed = packAll({ version, out: join(work, 'pack'), wheels: false, dryRun: false, tarballs: true, compile: false }) as Packed;
    install = installTarballs({ tarballs: packed.npm.map((p) => p.tarball as string), dir, cacheDir: INSTALL_CACHE, storeCacheDir: STORE_CACHE, signal: stop.signal });
    await install;
  });

  it('every packed tarball installs together: each module, the CLI and each theme', () => {
    const names = packed.npm.map((p) => p.name);
    const modules = moduleNames().filter((m) => existsSync(join(ROOT, 'modules', m, 'ts', 'package.json')));
    const own = modules.map((m) => (JSON.parse(readFileSync(join(ROOT, 'modules', m, 'ts', 'package.json'), 'utf8')) as { name: string }).name);
    expect(names).toEqual(expect.arrayContaining([...own, '@launchwrighthq/cli', '@launchwrighthq/theme-default']));
    expect(names).toHaveLength(modules.length + 1 + themeNames().length);
    for (const name of names) {
      const pkg = JSON.parse(readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8')) as Record<string, any>;
      const ranges = Object.values({ ...pkg.dependencies, ...pkg.peerDependencies }) as string[];
      expect({ name, version: pkg.version, workspace: ranges.filter((r) => r.startsWith('workspace:')) }).toEqual({ name, version, workspace: [] });
    }
  });

  it('packs the qa module as @launchwrighthq/qa-adapter, apart from the QA library name', () => {
    const qa = packed.npm.find((p) => p.module === 'qa');
    expect(qa?.name).toBe('@launchwrighthq/qa-adapter');
    const pkg = JSON.parse(readFileSync(join(dir, 'node_modules', '@launchwrighthq', 'qa-adapter', 'package.json'), 'utf8')) as { name: string; version: string };
    expect(pkg).toMatchObject({ name: '@launchwrighthq/qa-adapter', version });
  });

  it('the CLI package carries dist with the release ranges and no exports', () => {
    const cli = JSON.parse(readFileSync(join(dir, 'node_modules', '@launchwrighthq', 'cli', 'package.json'), 'utf8')) as Record<string, any>;
    expect(cli.files).toEqual(['README.md', 'dist']);
    expect(cli.bin).toEqual({ lw: './dist/main.mjs' });
    expect(cli.exports).toBeUndefined();
    expect(cli.dependencies['@launchwrighthq/kernel']).toBe(version);
    expect(existsSync(join(dir, 'node_modules', '@launchwrighthq', 'cli', 'dist', 'catalogue'))).toBe(true);
    const theme = JSON.parse(readFileSync(join(dir, 'node_modules', '@launchwrighthq', 'theme-default', 'package.json'), 'utf8')) as Record<string, any>;
    expect(theme.files).toEqual(['README.md', 'css', 'src']);
    expect(theme.dependencies['@launchwrighthq/ui']).toBe(version);
  });

  it('ends npm and waits for its exit when the signal stops the install', async () => {
    const target = await tmpDir();
    const cold = await tmpDir();
    const stop = new AbortController();
    const run = installTarballs({ tarballs: packed.npm.map((p) => p.tarball as string), dir: target, cacheDir: cold, signal: stop.signal });
    // The registry writes its first tarball when npm asks for a package, so npm runs then.
    await vi.waitFor(() => expect(readdirSync(join(cold, 'registry')).some((f) => f.endsWith('.tgz'))).toBe(true), { timeout: 60_000, interval: 50 });
    stop.abort();
    await expect(run).rejects.toThrow(/^npm install .* was stopped$/s);
    expect(readdirSync(join(cold, 'registry')).filter((f) => f.endsWith('.part'))).toEqual([]);
  });

  it('lw --help runs from the install folder', () => {
    const result = spawnSync(join(dir, 'node_modules', '.bin', 'lw'), ['--help'], { cwd: dir, encoding: 'utf8' });
    expect([result.status, result.stderr]).toEqual([0, expect.any(String)]);
    expect(result.stdout).toMatch(/Usage: lw/);
  });

  it('lw harness sync installs agent-harness and the ops skills from the installed packages', () => {
    const project = join(dir, 'project');
    mkdirSync(project);
    const scope = join(dir, 'node_modules', '@launchwrighthq');
    const probe = runInstalled(
      dir,
      [
        "const h = await import('@launchwrighthq/harness');",
        'const lines = [];',
        `const opts = { cwd: ${JSON.stringify(project)}, out: (l) => lines.push(l), err: (l) => lines.push(l), modules: [{ name: 'ops', dir: ${JSON.stringify(join(scope, 'ops'))} }] };`,
        "const code = await h.harnessCommand.run(['sync'], opts);",
        'console.log(JSON.stringify({ packageDir: h.AGENT_HARNESS_DIR, code, lines }));',
      ].join('\n'),
    );
    const report = JSON.parse(probe) as { packageDir: string; code: number; lines: string[] };
    expect(report.packageDir).toBe(`${join(scope, 'harness', 'agent-harness')}/`);
    expect([report.code, report.lines.join('\n')]).toEqual([0, expect.any(String)]);
    const check = spawnSync('python3', [join(project, '.claude', 'agent-harness', 'bin', 'ah'), 'check'], { cwd: project, env: { ...process.env, AH_ROOT: project }, encoding: 'utf8' });
    expect([check.status, check.stdout.trim().split('\n').at(-1)]).toEqual([0, 'ah check: the installed files match the lockfile']);
    expect(existsSync(join(project, '.claude', 'skills', 'lw-land', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(project, '.claude', 'skills', 'lw-infra-cost', 'SKILL.md'))).toBe(true);
  });
});
