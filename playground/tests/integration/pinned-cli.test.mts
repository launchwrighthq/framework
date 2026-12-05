// `lw` runs the version that the project pins. The test packs the built CLI twice, as
// 9.1.0 and 9.2.0, with `npm pack` (no network), and installs one tarball in each of two
// projects. The repo's `lw` is the global shim (0.1.0). `lw add` writes `^<version>` of the copy
// that runs it, so each project shows which copy ran.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lw, REPO } from '../support/playground.mts';

const VERSIONS = ['9.1.0', '9.2.0'];

let base = '';
const tarballs = new Map<string, string>();

afterAll(async () => {
  if (base !== '') await rm(base, { recursive: true, force: true });
});

/** Packs `cli/dist` with `version` into a tarball in `base`. Returns its path. */
async function packCli(version: string): Promise<string> {
  const stage = join(base, `stage-${version}`);
  await cp(join(REPO, 'cli', 'dist'), join(stage, 'dist'), { recursive: true });
  const pkg = JSON.parse(await readFile(join(REPO, 'cli', 'package.json'), 'utf8')) as Record<string, unknown> & { dependencies: Record<string, string> };
  for (const [name, range] of Object.entries(pkg.dependencies)) if (range.startsWith('workspace:')) pkg.dependencies[name] = version;
  await writeFile(join(stage, 'package.json'), `${JSON.stringify({ ...pkg, version, scripts: {} }, null, 2)}\n`);
  const out = execFileSync('npm', ['pack', '--offline', '--silent', '--pack-destination', base], { cwd: stage, encoding: 'utf8' }).trim().split('\n').at(-1);
  if (!out) throw new Error(`npm pack in ${stage} printed no file name`);
  return join(base, out);
}

/** A project from `lw new` that pins `@launchwrighthq/cli` to `version`, installed from its tarball. */
async function pinnedProject(name: string, version: string): Promise<string> {
  const made = lw(['new', name, '--modules', 'http', '--no-install'], base);
  if (made.status !== 0) throw new Error(`lw new ${name} failed: ${made.stdout}${made.stderr}`);
  const root = join(base, name);
  const file = join(root, 'package.json');
  const pkg = JSON.parse(await readFile(file, 'utf8')) as { devDependencies: Record<string, string> };
  pkg.devDependencies['@launchwrighthq/cli'] = version;
  await writeFile(file, `${JSON.stringify(pkg, null, 2)}\n`);
  const target = join(root, 'node_modules', '@launchwrighthq', 'cli');
  await mkdir(target, { recursive: true });
  execFileSync('tar', ['-xzf', tarballs.get(version)!, '-C', target, '--strip-components=1']);
  return root;
}

async function cacheRange(root: string): Promise<string | undefined> {
  return (JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@launchwrighthq/cache'];
}

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'lw-r13-')));
  for (const version of VERSIONS) tarballs.set(version, await packCli(version));
});

describe('two projects on two lw versions', () => {
  it('runs the pinned copy of each project from the global lw', async () => {
    const first = await pinnedProject('first', '9.1.0');
    const second = await pinnedProject('second', '9.2.0');

    // The packed copy reports the version of its package.json.
    for (const [root, version] of [[first, '9.1.0'], [second, '9.2.0']] as const) {
      const own = execFileSync(process.execPath, [join(root, 'node_modules/@launchwrighthq/cli/dist/main.mjs'), '--version'], { encoding: 'utf8' });
      expect(own.trim()).toBe(version);
    }

    for (const [root, version] of [[first, '9.1.0'], [second, '9.2.0']] as const) {
      const run = lw(['add', 'cache', '--no-install'], root);
      expect(run.status, run.stdout + run.stderr).toBe(0);
      expect(await cacheRange(root)).toBe(`^${version}`);
    }
  });

  it('runs the global copy with LW_NO_LOCAL=1', async () => {
    const root = await pinnedProject('third', '9.2.0');
    const run = lw(['add', 'cache', '--no-install'], root, { LW_NO_LOCAL: '1' });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const global = JSON.parse(await readFile(join(REPO, 'cli', 'package.json'), 'utf8')) as { version: string };
    expect(await cacheRange(root)).toBe(`^${global.version}`);
  });
});
