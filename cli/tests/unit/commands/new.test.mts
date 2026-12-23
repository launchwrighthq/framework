import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkLayout, loadEnvRegistry, renderTemplate } from '@launchwrighthq/env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogueRoot, loadCatalogue, resolveModules } from '../../../src/catalogue.mts';
import { packagesCheck } from '../../../src/commands/doctor.mts';
import { newCommand, stubImports, type Io } from '../../../src/commands/new.mts';
import { configApps } from '../../../src/config-apps.mts';
import { configModules } from '../../../src/config-edit.mts';
import { isDir, isFile, walkFiles } from '../../../src/files.mts';
import { main } from '../../../src/main.mts';
import { capture, FRAMEWORK_VERSION, temp } from '../../support/cli.mts';

/** The first auth options of a project without mail: a password sign-in, every mail feature off. */
const AUTH_WITHOUT_MAIL = "{ methods: { default: 'password' }, passwordReset: false, invites: false }";


afterEach(() => {
  vi.restoreAllMocks();
});

/** A catalogue root with the skeleton and the manifests, env.toml files and stubs of `modules`. */
async function frameworkWith(modules: string[]): Promise<string> {
  const repo = await catalogueRoot();
  const root = await temp('lw-catalogue-');
  await cp(join(repo, 'skeleton'), join(root, 'skeleton'), { recursive: true });
  for (const m of modules) {
    for (const part of ['module.toml', 'env.toml', 'stubs']) {
      if (existsSync(join(repo, 'modules', m, part))) await cp(join(repo, 'modules', m, part), join(root, 'modules', m, part), { recursive: true });
    }
  }
  return root;
}


describe('lw new', () => {
  it('writes the skeleton, the stubs of the picked modules, config, env.toml and passes lw check', async () => {
    const base = await temp();
    const io = capture();
    const code = await main(['new', 'demo', '--modules', 'http,db,rbac', '--no-install'], { cwd: base });
    expect(io.err.join('')).toBe('');
    expect(code).toBe(0);
    const root = join(base, 'demo');
    expect(await walkFiles(root, new Set())).toEqual([
      '.env.example',
      '.gitignore',
      'AGENTS.md',
      'CHANGELOG.md',
      'CLAUDE.md',
      'README.md',
      'REVIEW.md',
      'VERSION',
      'apps/api/package.json',
      'apps/api/src/commands/.gitkeep',
      'apps/api/src/domain/.gitkeep',
      'apps/api/src/http/.gitkeep',
      'apps/api/src/modules/.gitkeep',
      'apps/api/src/providers/app.provider.mts',
      'apps/api/src/routes.mts',
      'apps/api/tests/contract/.gitkeep',
      'apps/api/tests/guards/.gitkeep',
      'apps/api/tests/integration/.gitkeep',
      'apps/api/tests/live/.gitkeep',
      'apps/api/tests/support/.gitkeep',
      'apps/api/tests/unit/.gitkeep',
      'apps/api/tsconfig.json',
      'contracts/apps.json',
      'contracts/jobs/kinds/.gitkeep',
      'docs/README.md',
      'env.toml',
      'eslint.config.mjs',
      'launchwright.config.ts',
      'package.json',
      'packages/db/migrations/.gitkeep',
      'packages/db/package.json',
      'packages/db/src/extend/.gitkeep',
      'packages/db/src/schema/.gitkeep',
      'playwright.config.mts',
      'pyproject.toml',
      'ruff.toml',
      'tsconfig.base.json',
      'vitest.config.mts',
    ]);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("import { defineConfig } from '@launchwrighthq/kernel';");
    expect(configModules(config)).toEqual(['http', 'db', 'rbac']);
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { name: string; dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.name).toBe('demo');
    expect(Object.keys(pkg.dependencies)).toEqual(['@launchwrighthq/db', '@launchwrighthq/http', '@launchwrighthq/kernel', '@launchwrighthq/rbac']);
    expect(pkg.dependencies['@launchwrighthq/db']).toBe(`^${FRAMEWORK_VERSION}`);
    expect(pkg.devDependencies['@launchwrighthq/cli']).toBe(`^${FRAMEWORK_VERSION}`);
    expect(await readFile(join(root, 'packages/db/package.json'), 'utf8')).toContain('"@demo/db"');
    expect(await readFile(join(root, 'AGENTS.md'), 'utf8')).toMatch(/^# demo: working on this project/);
    expect(await readFile(join(root, 'REVIEW.md'), 'utf8')).toMatch(/^# Code review of demo\n[^]*\n## Product checks\n/);
    expect(await packagesCheck(root, base, {})).toMatchObject({ status: 'ok' });
    expect(io.out.join('')).toContain('created demo with http, db, rbac\n');
    expect(io.out.join('')).toContain('project anatomy: no findings');
  });

  it('writes section apps with each default app whose folder the project has', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'demo', '--modules', 'http', '--no-install'], { cwd: base })).toBe(0);
    const config = await readFile(join(base, 'demo', 'launchwright.config.ts'), 'utf8');
    expect(configApps(config)).toEqual({ api: { runtime: 'node', path: 'apps/api' } });
  });

  it('writes apps/ai only when a chosen module has the py role', async () => {
    const base = await temp();
    capture();
    // db has a Python side with the shared role, so it gives a pyproject.toml and no Python app.
    expect(await main(['new', 'tsapp', '--modules', 'db', '--no-install'], { cwd: base })).toBe(0);
    expect(await isDir(join(base, 'tsapp', 'apps/ai'))).toBe(false);
    vi.restoreAllMocks();
    const io = capture();
    expect(await main(['new', 'gpuapp', '--modules', 'weights', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'gpuapp');
    expect(configApps(await readFile(join(root, 'launchwright.config.ts'), 'utf8'))).toEqual({ api: { runtime: 'node', path: 'apps/api' }, ai: { runtime: 'python', path: 'apps/ai' } });
    expect(await isFile(join(root, 'apps/ai/src/gpuapp_ai/__init__.py'))).toBe(true);
    // The Python app has one import package, so a Python domain module has a host at once.
    expect(await main(['make:domain', 'transcripts', '--host', 'ai'], { cwd: root })).toBe(0);
    expect(await isFile(join(root, 'apps/ai/src/gpuapp_ai/modules/transcripts/domain.toml'))).toBe(true);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toMatch(/^\[tool\.uv\]\npackage = false\n\n\[tool\.uv\.workspace\]\nmembers = \["apps\/ai"\]\n/);
    expect(io.out.join('')).toContain('project anatomy: no findings');
  });

  it('copies the job kind contracts of the picked modules into contracts/jobs/kinds', async () => {
    const framework = await frameworkWith(['kernel', 'db', 'cache']);
    const contract = `${JSON.stringify({ kind: 'cache.warm', owner: 'api', payload: { type: 'object' } })}\n`;
    await mkdir(join(framework, 'modules/cache/contracts/jobs/kinds'), { recursive: true });
    await writeFile(join(framework, 'modules/cache/contracts/jobs/kinds/cache.warm.json'), contract);
    const base = await temp();
    const code = await newCommand({ cwd: base, home: base, frameworkRoot: framework, io: { out: () => undefined, err: () => undefined } }).run(['demo'], { modules: 'cache', install: false });
    expect(code).toBe(0);
    expect(await readFile(join(base, 'demo', 'contracts/jobs/kinds/cache.warm.json'), 'utf8')).toBe(contract);
  });

  it('writes VERSION at 0.1.0, a changelog with no section and every manifest at 0.1.0, and passes the version check', async () => {
    const base = await temp();
    const io = capture();
    expect(await main(['new', 'gpuapp', '--modules', 'weights', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'gpuapp');
    const read = (file: string): Promise<string> => readFile(join(root, file), 'utf8');
    expect(await read('VERSION')).toBe('0.1.0\n');
    expect(await read('CHANGELOG.md')).toMatch(/^# Changelog\n/);
    expect(await read('CHANGELOG.md')).not.toMatch(/^## /m);
    expect((JSON.parse(await read('package.json')) as { version: string }).version).toBe('0.1.0');
    expect((JSON.parse(await read('apps/api/package.json')) as { version: string }).version).toBe('0.1.0');
    expect(await read('apps/ai/pyproject.toml')).toContain('\nversion = "0.1.0"\n');
    expect(io.out.join('')).toContain('version 0.1.0: 3 copies agree');
  });

  it('writes a new pyproject.toml at the version of VERSION', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'http', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'shop');
    await writeFile(join(root, 'VERSION'), '1.2.0\n');
    await rm(join(root, 'pyproject.toml'), { force: true });
    expect(await main(['add', 'weights', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toContain('\nversion = "1.2.0"\n');
  });

  it('generates .env.example, docker-compose.yml and the ci workflows', async () => {
    const base = await temp();
    const io = capture();
    const code = await main(['new', 'shop', '--modules', 'dev,ci', '--no-install'], { cwd: base });
    expect(io.err.join('')).toBe('');
    expect(code).toBe(0);
    const root = join(base, 'shop');
    const read = (file: string): Promise<string> => readFile(join(root, file), 'utf8');
    expect(await read('.gitignore')).toMatch(/^\.lw\/$/m);
    expect(await read('.env.example')).toMatch(/^# Generated by `lw env template`/);
    const compose = await read('docker-compose.yml');
    expect(compose).toMatch(/^# Written by lw new from the picked drivers/);
    expect(compose).toContain('name: shop');
    expect(compose).toContain('  postgres:');
    expect(compose).not.toContain('  redis:');
    expect(await read('.github/workflows/gate.yml')).toContain('runs-on: ubuntu-24.04');
    expect(io.out.join('')).toContain('project anatomy: no findings');
  });

  it('writes the provider keys of the picked modules into env.toml and .env.example, secrets blank', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'mail,payments', '--drivers', 'transport=mailgun,payment=stripe', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'shop');
    const envToml = await readFile(join(root, 'env.toml'), 'utf8');
    for (const key of ['MAILGUN_API_KEY', 'MAILGUN_DOMAIN', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) expect(envToml).toContain(`[keys.${key}]`);
    const example = await readFile(join(root, '.env.example'), 'utf8');
    expect(example).toMatch(/^# Generated by `lw env template`/);
    expect(example).toContain('# Mailgun\n# Mailgun API key (mail transport and ops status drivers)\nMAILGUN_API_KEY=\n');
    expect(example).toContain('# Stripe\n# Stripe secret key (sk_...) of the stripe driver\nSTRIPE_SECRET_KEY=\n');
    expect(example).toContain('\nSTRIPE_WEBHOOK_SECRET=\n');
  });

  it('writes no generated file for a module that is not picked', async () => {
    const base = await temp();
    capture();
    // i18n has no env.toml, so no picked module adds an env key.
    expect(await main(['new', 'lean', '--modules', 'i18n', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'lean');
    for (const file of ['.env.example', 'docker-compose.yml', '.claude/settings.json', '.codex/hooks.json']) {
      expect(await isFile(join(root, file))).toBe(false);
    }
  });

  it('picks the redis service from a driver pair', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'dev,cache', '--drivers', 'cache=redis', '--no-install'], { cwd: base })).toBe(0);
    const compose = await readFile(join(base, 'shop', 'docker-compose.yml'), 'utf8');
    expect(compose).toContain('  postgres:');
    expect(compose).toContain('  redis:');
  });

  it('fails on an unknown module before it writes any file', async () => {
    const base = await temp();
    const io = capture();
    expect(await main(['new', 'demo', '--modules', 'http,nope,also-nope', '--no-install'], { cwd: base })).toBe(2);
    expect(io.err.join('')).toContain('unknown modules nope, also-nope');
    expect(await readdir(base)).toEqual([]);
  });

  it('fails on an unknown driver before it writes any file', async () => {
    const base = await temp();
    const io = capture();
    expect(await main(['new', 'demo', '--modules', 'cache', '--drivers', 'cache=nope', '--no-install'], { cwd: base })).toBe(2);
    expect(io.err.join('')).toMatch(/driver kind cache has no driver nope; drivers: .*memory/);
    expect(await main(['new', 'demo', '--modules', 'cache', '--drivers', 'queue=postgres', '--no-install'], { cwd: base })).toBe(2);
    expect(io.err.join('')).toContain('no picked module has driver kind queue');
    expect(await readdir(base)).toEqual([]);
  });

  it('writes the drivers per environment and renders stub placeholders', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'cache,ci', '--drivers', 'cache=memory', '--dir', 'x/shop', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'x', 'shop');
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("local: { cache: 'memory' },");
    expect(await readFile(join(root, '.github/workflows/gate.yml'), 'utf8')).toContain('runs-on: ubuntu-24.04');
  });

  it('refuses a folder that is not empty and a bad name', async () => {
    const base = await temp();
    await writeFile(join(base, 'keep.txt'), 'x');
    const io = capture();
    expect(await main(['new', 'demo', '--modules', 'db', '--dir', '.', '--no-install'], { cwd: base })).toBe(2);
    expect(io.err.join('')).toContain('exists and is not empty');
    expect(await main(['new', 'Demo', '--modules', 'db', '--no-install'], { cwd: base })).toBe(2);
    expect(await readdir(base)).toEqual(['keep.txt']);
  });

  it('asks for modules and drivers when --modules is absent', async () => {
    const base = await temp();
    const answers = ['db, cache', 'cache=memory'];
    const lines: string[] = [];
    const io: Io = { out: (l) => lines.push(l), err: (l) => lines.push(l), ask: async () => answers.shift() ?? '' };
    const spec = newCommand({ cwd: base, home: base, io });
    expect(await spec.run(['demo'], { install: false })).toBe(0);
    expect(lines.some((l) => /^ {2}cache +Cache drivers/.test(l))).toBe(true);
    expect(configModules(await readFile(join(base, 'demo', 'launchwright.config.ts'), 'utf8'))).toEqual(['db', 'cache']);
  });

  it('adds a TypeScript-only module to a project with no pyproject.toml and writes none', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'tsapp', '--modules', 'cache', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'tsapp');
    await rm(join(root, 'pyproject.toml'), { force: true });
    capture();
    expect(await main(['add', 'modals', '--no-install'], { cwd: root })).toBe(0);
    expect(await readdir(root)).not.toContain('pyproject.toml');
    capture();
    expect(await main(['add', 'weights', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toContain(`"launchwright-weights~=${FRAMEWORK_VERSION}",`);
  });

  it('writes a Python-only module to pyproject.toml, not to package.json', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'gpuapp', '--modules', 'weights', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'gpuapp');
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@launchwrighthq/weights']).toBeUndefined();
    expect(pkg.dependencies['@launchwrighthq/storage']).toBe(`^${FRAMEWORK_VERSION}`);
    const app = await readFile(join(root, 'apps/ai/pyproject.toml'), 'utf8');
    expect(app).toContain('name = "gpuapp-ai"');
    // The modules that weights requires come along, each with its Python side.
    expect(app).toContain(`dependencies = [\n  "launchwright-kernel~=${FRAMEWORK_VERSION}",\n  "launchwright-storage~=${FRAMEWORK_VERSION}",\n  "launchwright-weights~=${FRAMEWORK_VERSION}",\n]\n`);
    // Outside the framework repo the package comes from the framework git repo at the release tag.
    const pyproject = await readFile(join(root, 'pyproject.toml'), 'utf8');
    expect(pyproject).toContain(`\nlaunchwright-weights = { git = "https://github.com/launchwrighthq/framework", tag = "v${FRAMEWORK_VERSION}", subdirectory = "modules/weights/py" }\n`);
    vi.restoreAllMocks();

    await writeFile(join(root, 'pyproject.toml'), '[project]\nname = "gpuapp"\nversion = "0.1.0"\n\n[tool.uv]\npackage = false\n');
    const io = capture();
    expect(await main(['add', 'gpu-image', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain(`added    launchwright-gpu-image~=${FRAMEWORK_VERSION} to pyproject.toml`);
    const git = (m: string) => `launchwright-${m} = { git = "https://github.com/launchwrighthq/framework", tag = "v${FRAMEWORK_VERSION}", subdirectory = "modules/${m}/py" }\n`;
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toBe(
      `[project]\ndependencies = [\n  "launchwright-kernel~=${FRAMEWORK_VERSION}",\n  "launchwright-storage~=${FRAMEWORK_VERSION}",\n  "launchwright-weights~=${FRAMEWORK_VERSION}",\n  "launchwright-gpu-image~=${FRAMEWORK_VERSION}",\n]\nname = "gpuapp"\nversion = "0.1.0"\n\n[tool.uv]\npackage = false\n\n` +
        `[tool.uv.sources]\n${git('kernel')}${git('storage')}${git('weights')}${git('gpu-image')}`,
    );
    vi.restoreAllMocks();

    // A second module goes into the existing sources table; an own source stays.
    await writeFile(join(root, 'pyproject.toml'), '[project]\nname = "gpuapp"\ndependencies = ["launchwright-gpu-image"]\n\n[tool.uv.sources]\nlaunchwright-gpu-image = { path = "../fork" }\n');
    capture();
    // gpu-image requires weights, so it goes first.
    expect(await main(['remove', 'gpu-image', '--no-install'], { cwd: root })).toBe(0);
    expect(await main(['remove', 'weights', '--no-install'], { cwd: root })).toBe(0);
    expect(await main(['add', 'weights', '--no-install'], { cwd: root })).toBe(0);
    const text = await readFile(join(root, 'pyproject.toml'), 'utf8');
    expect(text).toContain(`\nlaunchwright-weights = { git = "https://github.com/launchwrighthq/framework", tag = "v${FRAMEWORK_VERSION}", subdirectory = "modules/weights/py" }\nlaunchwright-gpu-image = { path = "../fork" }\n`);
  });

  it('writes the stub_config options and the contributed packages of a module', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'site', '--modules', 'i18n,ui', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'site');
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("    i18n: { locales: ['en'] },\n");
    expect(config).toContain("    ui: { theme: 'default' },\n");
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@launchwrighthq/theme-default']).toBe(`^${FRAMEWORK_VERSION}`);
    expect(await readFile(join(root, 'apps/api/src/providers/theme.provider.mts'), 'utf8')).toContain('export default defaultThemeProvider;');
  });

  it('writes the auth options without mail features for a project without mail, and the defaults with mail', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'plain', '--modules', 'auth', '--no-install'], { cwd: base })).toBe(0);
    expect(await main(['new', 'mailed', '--modules', 'auth,mail', '--no-install'], { cwd: base })).toBe(0);
    const plain = await readFile(join(base, 'plain', 'launchwright.config.ts'), 'utf8');
    const mailed = await readFile(join(base, 'mailed', 'launchwright.config.ts'), 'utf8');
    expect([plain.includes(`    auth: ${AUTH_WITHOUT_MAIL},\n`), mailed.includes('    auth: {},\n')]).toEqual([true, true]);
  });

  it('writes the env profiles of llm and imports envProfiles from the kernel', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'chat', '--modules', 'llm', '--no-install'], { cwd: base })).toBe(0);
    const config = await readFile(join(base, 'chat', 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("import { defineConfig, envProfiles } from '@launchwrighthq/kernel';\n");
    expect(config).toContain("    llm: envProfiles(process.env, 'LLM', { tasks: [], refs: { API_KEY: 'keyRef' } }),\n");
  });

  it('adds the env profiles of proxy and its kernel import on lw add', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'scraper', '--modules', 'db,secrets', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'scraper');
    expect(await main(['add', 'proxy', '--no-install'], { cwd: root })).toBe(0);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("import { defineConfig, envProfiles } from '@launchwrighthq/kernel';\n");
    expect(config).toContain("proxy: envProfiles(process.env, 'PROXY', { tasks: [] })");
  });

  it('writes the brand gate step into ci.gate when the project has ci and brand', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'ci,brand', '--no-install'], { cwd: base })).toBe(0);
    expect(await readFile(join(base, 'shop', 'launchwright.config.ts'), 'utf8')).toContain("    ci: { gate: [{ name: 'brand', cmd: 'lw brand check' }] },\n");
    expect(await main(['new', 'plain', '--modules', 'ci', '--no-install'], { cwd: base })).toBe(0);
    expect(await readFile(join(base, 'plain', 'launchwright.config.ts'), 'utf8')).toContain('    ci: {},\n');
    const late = join(base, 'late');
    expect(await main(['new', 'late', '--modules', 'brand', '--no-install'], { cwd: base })).toBe(0);
    expect(await main(['add', 'ci', '--no-install'], { cwd: late })).toBe(0);
    expect(await readFile(join(late, 'launchwright.config.ts'), 'utf8')).toContain("ci: { gate: [{ name: 'brand', cmd: 'lw brand check' }] }");
  });

  it('appends the gate step of a module that lw add adds to a project with ci, once', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'ci', '--no-install'], { cwd: base })).toBe(0);
    const root = join(base, 'shop');
    expect(await main(['add', 'brand', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toContain("    ci: {\n      gate: [{ name: 'brand', cmd: 'lw brand check' }],\n    },\n");
    expect(await main(['add', 'lab', '--no-install'], { cwd: root })).toBe(0);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(config).toContain("      gate: [{ name: 'brand', cmd: 'lw brand check' }, { name: 'lab', cmd: 'lw lab check' }],\n");
    expect(config.match(/name: 'lab'/g)).toHaveLength(1);
    expect(await readFile(join(root, 'lab', '.gitignore'), 'utf8')).toBe('*/runs/*/records.jsonl\n*/runs/*/out/\n*/runs/*/stop\n');
  });

  it('needs --modules when no terminal can answer', async () => {
    const base = await temp();
    const spec = newCommand({ cwd: base, home: base, io: { out: () => undefined, err: () => undefined } });
    await expect(spec.run(['demo'], { install: false })).rejects.toThrow('lw new needs --modules');
  });
});

describe('lw add and lw remove', () => {
  async function project(): Promise<string> {
    const base = await temp();
    capture();
    expect(await main(['new', 'demo', '--modules', 'db', '--no-install'], { cwd: base })).toBe(0);
    vi.restoreAllMocks();
    return join(base, 'demo');
  }

  it('lw add mail writes the mail keys into .env.example in the env layout, and keeps a .env.example the project wrote', async () => {
    const root = await project();
    const before = await readFile(join(root, '.env.example'), 'utf8');
    expect(before).not.toContain('MAILGUN_API_KEY');
    const io = capture();
    expect(await main(['add', 'mail', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('updated  .env.example\n');
    const example = await readFile(join(root, '.env.example'), 'utf8');
    expect(example).toContain('# Mailgun\n# Mailgun API key (mail transport and ops status drivers)\nMAILGUN_API_KEY=\n');
    expect(example).toBe(renderTemplate(await loadEnvRegistry([join(root, 'env.toml')]), { secretsBlank: true }));
    expect(checkLayout(example)).toEqual([]);
    vi.restoreAllMocks();

    const own = '# App\nAPP_URL=\n';
    await writeFile(join(root, '.env.example'), own);
    const late = capture();
    expect(await main(['remove', 'mail', '--no-install'], { cwd: root })).toBe(0);
    expect(await main(['add', 'mail', '--no-install'], { cwd: root })).toBe(0);
    expect(late.out.join('')).toContain('kept     .env.example');
    expect(await readFile(join(root, '.env.example'), 'utf8')).toBe(own);
  });

  it('lw add deploy adds the Terraform state paths to .gitignore and the seal key to .env.example', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['add', 'deploy', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('added    lw_state_override.tf.json to .gitignore\nadded    .lw/tfstate/ to .gitignore\n');
    const ignore = (await readFile(join(root, '.gitignore'), 'utf8')).split('\n');
    expect(ignore.filter((line) => line === 'lw_state_override.tf.json' || line === '.lw/tfstate/')).toEqual(['lw_state_override.tf.json', '.lw/tfstate/']);
    const example = await readFile(join(root, '.env.example'), 'utf8');
    expect(example).toMatch(/^# Deploy\n# 32-byte key in base64 that seals each Terraform state copy[^\n]*\nTFSTATE_SEAL_KEY=\n/m);
    expect(checkLayout(example)).toEqual([]);
  });

  it('lw new with deploy writes the Terraform state paths into the skeleton .gitignore once', async () => {
    const base = await temp();
    capture();
    expect(await main(['new', 'shop', '--modules', 'deploy', '--no-install'], { cwd: base })).toBe(0);
    const ignore = (await readFile(join(base, 'shop', '.gitignore'), 'utf8')).split('\n');
    expect(ignore.filter((line) => line === 'lw_state_override.tf.json' || line === '.lw/tfstate/')).toEqual(['lw_state_override.tf.json', '.lw/tfstate/']);
    expect(await readFile(join(base, 'shop', '.env.example'), 'utf8')).toMatch(/^TFSTATE_SEAL_KEY=$/m);
  });

  it('adds and removes the qa module under the package name of its manifest', async () => {
    const root = await project();
    const deps = async (): Promise<Record<string, string>> => (JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies;
    capture();
    expect(await main(['add', 'qa', '--no-install'], { cwd: root })).toBe(0);
    const qa = (await loadCatalogue(await catalogueRoot())).modules.get('qa')?.manifest.package;
    expect(qa).toBe('@launchwrighthq/qa-adapter');
    expect((await deps())[qa as string]).toBe(`^${FRAMEWORK_VERSION}`);
    vi.restoreAllMocks();

    capture();
    expect(await main(['remove', 'qa', '--no-install'], { cwd: root })).toBe(0);
    expect(Object.keys(await deps())).not.toContain(qa);
  });

  it('adds a module with its requirements, then removes it and keeps a changed stub', async () => {
    const root = await project();
    const before = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    let io = capture();
    expect(await main(['add', 'seo', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('added http, i18n, seo');
    expect(io.out.join('')).toContain('wrote    apps/api/src/routes.mts');
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(configModules(config)).toEqual(['db', 'http', 'i18n', 'seo']);
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@launchwrighthq/http']).toBe(`^${FRAMEWORK_VERSION}`);
    vi.restoreAllMocks();

    io = capture();
    expect(await main(['add', 'http', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('module http is in launchwright.config.ts already');
    vi.restoreAllMocks();

    io = capture();
    expect(await main(['remove', 'http', '--no-install'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('module http is required by seo');
    vi.restoreAllMocks();

    capture();
    expect(await main(['remove', 'seo', '--no-install'], { cwd: root })).toBe(0);
    vi.restoreAllMocks();

    await writeFile(join(root, 'apps/api/src/routes.mts'), '// changed by the project\n');
    io = capture();
    expect(await main(['remove', 'http', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('removed  apps/api/src/http/.gitkeep');
    expect(io.out.join('')).toContain('kept     apps/api/src/routes.mts (changed by the project');
    expect(await readFile(join(root, 'apps/api/src/routes.mts'), 'utf8')).toBe('// changed by the project\n');
    expect(await isDir(join(root, 'apps/api/src/http'))).toBe(false);
    vi.restoreAllMocks();

    capture();
    expect(await main(['remove', 'i18n', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toBe(before);
    const after = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(after.dependencies)).toEqual(['@launchwrighthq/db', '@launchwrighthq/kernel']);
  });

  it('removes unchanged stubs in a round trip and leaves no trace', async () => {
    const root = await project();
    const files = await walkFiles(root, new Set());
    capture();
    expect(await main(['add', 'ci', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, '.github/workflows/gate.yml'), 'utf8')).toContain('runs-on: ubuntu-24.04');
    expect(await main(['remove', 'ci', '--no-install'], { cwd: root })).toBe(0);
    // ci requires testing, so lw add ci also added testing and its stubs.
    expect(await main(['remove', 'testing', '--no-install'], { cwd: root })).toBe(0);
    expect(await walkFiles(root, new Set())).toEqual(files);
  });

  it('lw remove ui removes the theme package that lw add ui added, and its provider stub', async () => {
    const root = await project();
    const pkgOf = async () => (JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies;
    capture();
    expect(await main(['add', 'ui', '--no-install'], { cwd: root })).toBe(0);
    expect(Object.keys(await pkgOf())).toEqual(expect.arrayContaining(['@launchwrighthq/ui', '@launchwrighthq/theme-default']));
    vi.restoreAllMocks();
    const io = capture();
    expect(await main(['remove', 'ui', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('removed  @launchwrighthq/theme-default from package.json');
    expect(io.out.join('')).toContain('removed  apps/api/src/providers/theme.provider.mts');
    expect(Object.keys(await pkgOf())).toEqual(['@launchwrighthq/db', '@launchwrighthq/kernel']);
  });

  it('lw add auth writes the sign-in pages of the client kind: Solid by default, React for a React client', async () => {
    const solid = await project();
    capture();
    expect(await main(['add', 'auth', '--no-install'], { cwd: solid })).toBe(0);
    expect(await readFile(join(solid, 'apps/client/src/pages/auth/sign-in.page.tsx'), 'utf8')).toContain("from '@launchwrighthq/auth/ui/solid'");
    expect(await isDir(join(solid, '@solid'))).toBe(false);
    vi.restoreAllMocks();

    const react = await project();
    await mkdir(join(react, 'apps/client'), { recursive: true });
    await writeFile(join(react, 'apps/client/package.json'), '{ "dependencies": { "react": "^19.0.0" } }\n');
    let io = capture();
    expect(await main(['add', 'auth', '--no-install'], { cwd: react })).toBe(0);
    expect(io.out.join('')).toContain('wrote    apps/client/src/pages/auth/sign-in.page.tsx');
    for (const page of ['sign-in', 'two-factor', 'magic-link', 'security']) {
      const text = await readFile(join(react, `apps/client/src/pages/auth/${page}.page.tsx`), 'utf8');
      expect(text).toContain("from '@launchwrighthq/auth/ui/react'");
      expect(text).toContain("from '@launchwrighthq/client/react'");
    }
    expect(await readFile(join(react, 'apps/client/src/auth/client.mts'), 'utf8')).toContain("from '@launchwrighthq/auth/ui/react'");
    expect(await isDir(join(react, '@react'))).toBe(false);
    vi.restoreAllMocks();

    io = capture();
    expect(await main(['remove', 'auth', '--no-install'], { cwd: react })).toBe(0);
    expect(io.out.join('')).toContain('removed  apps/client/src/pages/auth/sign-in.page.tsx');
    expect(await isDir(join(react, 'apps/client/src/pages'))).toBe(false);
  });

  it('lw add auth adds no mail module and prints the mail hint once for a project without mail', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['add', 'auth', '--no-install'], { cwd: root })).toBe(0);
    const lines = io.out.join('').split('\n');
    expect([lines.filter((l) => l === 'auth: the mail features need lw add mail').length, configModules(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).includes('mail')]).toEqual([1, false]);
  });

  it('lw add auth writes the auth options without mail features for a project without mail', async () => {
    const root = await project();
    capture();
    expect(await main(['add', 'auth', '--no-install'], { cwd: root })).toBe(0);
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toContain(`auth: ${AUTH_WITHOUT_MAIL}`);
  });

  it('lw add auth prints no mail hint when the project lists mail', async () => {
    const root = await project();
    capture();
    expect(await main(['add', 'mail', '--no-install'], { cwd: root })).toBe(0);
    vi.restoreAllMocks();
    const io = capture();
    expect(await main(['add', 'auth', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).not.toContain('the mail features need lw add mail');
  });

  it('lw add telegram writes the bot catalog that the start feature reads', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['add', 'telegram', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote    locales/en/bot.json');
    const catalog = JSON.parse(await readFile(join(root, 'locales/en/bot.json'), 'utf8')) as Record<string, Record<string, string>>;
    expect(catalog['start']?.['welcome']).toBe('Welcome to demo.');
    const feature = await readFile(join(root, 'apps/api/src/telegram/start.feature.mts'), 'utf8');
    for (const [, key] of feature.matchAll(/'bot\.([a-z.]+)'/g)) {
      const [group, leaf] = (key as string).split('.');
      expect(catalog[group as string]?.[leaf as string], `bot.${key}`).toBeTypeOf('string');
    }
  });

  it('refuses to remove the kernel and an absent module', async () => {
    const root = await project();
    const io = capture();
    expect(await main(['remove', 'kernel', '--no-install'], { cwd: root })).toBe(2);
    expect(await main(['remove', 'ci', '--no-install'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('module ci is not in this project');
  });
});

describe('the catalogue', () => {
  it('adds required modules in requires order', async () => {
    const catalogue = await loadCatalogue(await catalogueRoot());
    expect(resolveModules(catalogue, ['rbac'])).toEqual(['kernel', 'db', 'rbac']);
    expect(catalogue.modules.get('cache')?.drivers.cache).toContain('redis');
  });

  it('reads the stub_imports lines of a module and refuses a value that is not an import line', async () => {
    const catalogue = await loadCatalogue(await catalogueRoot());
    expect(stubImports(catalogue, 'http')).toEqual(["import { forwardTargets } from '@launchwrighthq/http';"]);
    expect(stubImports(catalogue, 'db')).toEqual([]);
    const http = catalogue.modules.get('http')!;
    catalogue.modules.set('http', { ...http, manifest: { ...http.manifest, contributes: { stub_imports: ['forwardTargets()'] } } });
    expect(() => stubImports(catalogue, 'http')).toThrow('module http: [contributes] stub_imports must be a list of import lines');
  });
});
