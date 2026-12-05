// `lw new` creates a project with the picked modules, and its gate passes. The built `lw`
// makes a project for each of three module sets in the OS temp folder. The project installs
// against this checkout with no network (`linkWorkspace`), then runs its own gate: `lw check`,
// `lw db diff` (the module schemas collect into one migration) and its tests. The TypeScript check
// of `apps/api` runs on the web set only: it holds the most TS modules, and tsc is the slow part.
// This file is slow (about 10 s per set), so it runs in the `slow`
// Vitest project, which the playground step of tools/repo/gate.sh runs.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { linkWorkspace, lw, PLAYGROUND, REPO } from '../support/playground.mts';

/** The module sets. http and db own no table, so the minimal set has no migration. */
const SETS: Record<string, { modules: string; migration: boolean; typecheck: boolean }> = {
  minimal: { modules: 'http,db', migration: false, typecheck: false },
  web: { modules: 'http,db,auth,rbac,i18n,client,build,ui,seo', migration: true, typecheck: true },
  ai: { modules: 'http,db,queue,llm,gpu,weights,storage', migration: true, typecheck: false },
};

const scratch: string[] = [];
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

/**
 * Runs `bin args` in `cwd` with an environment without the Vitest keys of this run. Colour is off,
 * because CI sets FORCE_COLOR and the escape codes split the text that the checks match.
 */
function run(bin: string, args: string[], cwd: string): { status: number; out: string } {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV' && k !== 'FORCE_COLOR')),
    NO_COLOR: '1',
  };
  const result = spawnSync(bin, args, { cwd, encoding: 'utf8', env, timeout: 120_000 });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, out: result.stdout + result.stderr };
}

describe('lw new with three module sets', () => {
  for (const [name, { modules, migration, typecheck }] of Object.entries(SETS)) {
    it(`${name}: ${modules}`, async () => {
      const base = await realpath(await mkdtemp(join(tmpdir(), `lw-r1-${name}-`)));
      scratch.push(base);
      const made = lw(['new', name, '--modules', modules, '--no-install'], base);
      expect(made.status, made.stdout + made.stderr).toBe(0);
      expect(made.stdout).toContain('project anatomy: no findings');
      const root = join(base, name);

      // The project adds its first test in a tier folder, as a developer does after `lw new`. The
      // skeleton gives vitest, the lwVitest() config and the tests/<tier>/ folders.
      const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
      expect(pkg.devDependencies['vitest']).toBe('^5.1.0');
      await cp(join(PLAYGROUND, 'fixtures/new-project/smoke.test.mts'), join(root, 'apps/api/tests/integration/smoke.test.mts'));
      await linkWorkspace(root);

      const check = lw(['check'], root);
      expect(check.status, check.stdout + check.stderr).toBe(0);
      const diff = lw(['db', 'diff', 'init'], root);
      expect(diff.status, diff.stdout + diff.stderr).toBe(0);
      const migrations = existsSync(join(root, 'packages/db/migrations')) ? await readdir(join(root, 'packages/db/migrations')) : [];
      expect({ none: diff.stdout.includes('no schema change, no migration written'), init: migrations.includes('0000_init.sql') }).toEqual({ none: !migration, init: migration });

      const tsc = typecheck
        ? run(process.execPath, [join(REPO, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', 'apps/api/tsconfig.json'], root)
        : { status: 0, out: 'lw check covers this set' };
      expect(tsc.status, tsc.out).toBe(0);
      const tests = run(process.execPath, [join(REPO, 'node_modules/vitest/vitest.mjs'), 'run', '--root', root], root);
      expect(tests.status, tests.out).toBe(0);
      expect(tests.out).toMatch(/Tests\s+1 passed/);
    });
  }

  it('ai: writes the Python package of each module with a Python side, and no npm package of weights', async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'lw-r1-ai-py-')));
    scratch.push(base);
    const made = lw(['new', 'ai', '--modules', SETS['ai']!.modules, '--no-install'], base);
    expect(made.status).toBe(0);
    const pkg = JSON.parse(await readFile(join(base, 'ai', 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@launchwrighthq/weights']).toBeUndefined();
    // Each module with a Python side gets its package, so `lw fleet` finds launchwright-gpu. gpu
    // and weights have the py role, so the packages go in the app apps/ai of the uv workspace.
    const pyproject = await readFile(join(base, 'ai', 'apps', 'ai', 'pyproject.toml'), 'utf8');
    for (const m of ['weights', 'gpu', 'llm', 'queue', 'kernel']) expect(pyproject).toContain(`"launchwright-${m}~=`);
  });
});
