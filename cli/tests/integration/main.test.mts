import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { modproject, temp } from '../support/cli.mts';

const cliDir = fileURLToPath(new URL('../..', import.meta.url));

describe('the built lw under plain Node', () => {
  // The bundle leaves tsx and @launchwrighthq/db external, so it lives where cli/node_modules resolves them.
  let outdir = '';
  beforeAll(async () => {
    const cache = join(cliDir, 'node_modules', '.cache');
    await mkdir(cache, { recursive: true });
    outdir = await mkdtemp(join(cache, 'lw-test-dist-'));
    await build({
      entryPoints: [join(cliDir, 'src', 'main.mts')],
      bundle: true,
      splitting: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      outdir,
      outExtension: { '.js': '.mjs' },
      external: ['tsx', '@launchwrighthq/db'],
      logLevel: 'silent',
    });
  });
  afterAll(async () => {
    await rm(outdir, { recursive: true, force: true });
  });

  const lw = (cwd: string, args: string[]) =>
    spawnSync(process.execPath, [join(outdir, 'main.mjs'), ...args], { cwd, encoding: 'utf8', env: { ...process.env, LW_NO_LOCAL: '1', VITEST: '' } });

  it('loads TypeScript module commands and the config through tsx', async () => {
    const r = lw(await modproject(), ['env', 'template']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('API_TOKEN=');
  });

  it('boots the app with one kernel for lw verify, runs lw check and runs lw test last', async () => {
    const root = await modproject();
    // lw check needs the VERSION file of a release-ready project.
    await writeFile(join(root, 'VERSION'), '0.1.0\n');
    const r = lw(root, ['verify', '--all']);
    expect(r.stdout).toMatch(/^ok +say +\d+\.\ds$/m);
    expect(r.stdout).toMatch(/^ok +lw check +\d+\.\ds$/m);
    expect(r.stdout).toMatch(/^fail +lw test +\d+\.\ds +exit 2$/m);
    // The fixture has no test file, and lw test never calls an empty plan green.
    expect(r.stderr).toBe(
      '  | lw test: nothing to test: full: --all, and no planned package has a test\n' +
        '  | verify: failures {"test":{"code":2,"attributable":false,"failedFiles":[]}}\n',
    );
    expect(r.status).toBe(1);
  });

  it('writes no env value that a file of the config reads into the apps contract', async () => {
    const root = await temp();
    await mkdir(join(root, 'apps', 'worker'), { recursive: true });
    await writeFile(join(root, 'pyproject.toml'), '[tool.uv.workspace]\nmembers = ["apps/*"]\n');
    await writeFile(join(root, 'env.toml'), '[keys.QUEUE_URL]\ntype = "url"\nsecret = true\nblock = "Queue"\nsummary = "The queue URL"\n');
    await writeFile(join(root, 'queue.ts'), "export const queue = { url: process.env.QUEUE_URL, token: process.env['UNDECLARED_SECRET'] };\n");
    const apps = "worker: { runtime: 'python', path: 'apps/worker', modules: ['queue'] }";
    await writeFile(join(root, 'launchwright.config.ts'), `import { queue } from './queue.ts';\nexport default { name: 'p', modules: { queue }, apps: { ${apps} } };\n`);
    const r = spawnSync(process.execPath, [join(outdir, 'main.mjs'), 'apps', 'contract'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, LW_NO_LOCAL: '1', VITEST: '', QUEUE_URL: 'amqp://user:queue-secret-value@q/1', UNDECLARED_SECRET: 'undeclared-secret-value' },
    });
    expect(r.status, r.stderr).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect(text).not.toMatch(/(queue|undeclared)-secret-value/);
    expect((JSON.parse(text) as { sections: Record<string, unknown> }).sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' } });
    expect(r.stderr).toBe(
      'warning: sections.queue.token reads env key UNDECLARED_SECRET, which env.toml does not declare; contracts/apps.json reads it as unset, so Python does not get it\n',
    );
  });

  it('gives lw ops the env file value that a project file of the config reads', async () => {
    const root = await modproject();
    const pkgFile = join(root, 'package.json');
    const pkg = JSON.parse(await readFile(pkgFile, 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/ops'] = '0.1.0';
    await writeFile(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
    await writeFile(join(root, 'ops-keys.ts'), 'const balance = process.env.OPS_FAKE_BALANCE;\nexport const drivers = balance ? { fake: { balance: Number(balance) } } : {};\n');
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), `import { drivers } from './ops-keys.ts';\n${config.replace('env: {},', 'env: {},\n    ops: { status: { drivers } },')}`);
    await writeFile(join(root, '.env.local'), '# Ops\nOPS_FAKE_BALANCE=40\n');
    for (const args of [['db', 'diff', 'init'], ['db', 'migrate']]) expect(lw(root, args).status).toBe(0);
    const r = lw(root, ['ops', 'status', '--json']);
    expect(r.status, r.stderr).toBe(0);
    expect((JSON.parse(r.stdout) as Array<{ supplier: string; detail: string }>).map((s) => [s.supplier, s.detail])).toEqual([['fake', '40.00 USD balance']]);
  });

  it('reads the config of a CommonJS project as an ES module', async () => {
    const root = await modproject();
    const pkgFile = join(root, 'package.json');
    const pkg = JSON.parse(await readFile(pkgFile, 'utf8')) as Record<string, unknown>;
    delete pkg['type'];
    await writeFile(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
    const r = lw(root, ['verify', '--all']);
    expect(r.stdout).toMatch(/^ok +say +\d+\.\ds$/m);
  });
});
