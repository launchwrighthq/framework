// The entries of the packed packages that another tool loads from node_modules: esbuild bundles an
// edge app and the browser entry of `client`, and plain Node and Playwright load the Playwright
// entries of `testing`. The packed kernel is the compiled build, which the workspace never loads.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultVersion, packAll, ROOT } from '../../../release/pack.mjs';
import { HOST_STORE_CACHE, installTarballs } from '../../../release/registry.mjs';

const TSX = pathToFileURL(createRequire(join(ROOT, 'package.json')).resolve('tsx')).href;
const SCOPE = '@launchwrighthq/';
/** The npm cache that `pack.test.mts` fills too. */
const INSTALL_CACHE = join(ROOT, 'node_modules', '.cache', 'lw-release-install');

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function manifest(module: string): Manifest {
  return JSON.parse(readFileSync(join(ROOT, 'modules', module, 'ts', 'package.json'), 'utf8')) as Manifest;
}

/** `modules` and each module that they need at install: dependencies and required peers. */
function withDependencies(modules: string[]): string[] {
  const found = new Set(modules);
  for (const module of found) {
    const pkg = manifest(module);
    const peers = Object.keys(pkg.peerDependencies ?? {}).filter((name) => pkg.peerDependenciesMeta?.[name]?.optional !== true);
    for (const name of [...Object.keys(pkg.dependencies ?? {}), ...peers]) {
      const next = name.slice(SCOPE.length);
      if (name.startsWith(SCOPE) && existsSync(join(ROOT, 'modules', next, 'ts', 'package.json'))) found.add(next);
    }
  }
  return [...found].sort();
}

describe('packed entries that another tool loads', () => {
  let dir: string;

  /** Runs `code` in the install folder with plain Node, or under tsx. */
  function run(file: string, code: string, args: string[] = []): { status: number | null; stdout: string; stderr: string } {
    writeFileSync(join(dir, file), code);
    return spawnSync(process.execPath, [...args, file], { cwd: dir, encoding: 'utf8' });
  }

  beforeAll(async () => {
    const work = await tmpDir();
    const packed = packAll({ modules: withDependencies(['edge', 'client', 'testing']), version: defaultVersion() as string, out: join(work, 'pack'), wheels: false, dryRun: false, tarballs: true }) as {
      npm: Array<{ tarball: string }>;
    };
    dir = join(work, 'install');
    mkdirSync(dir);
    const playwright = manifest('testing').devDependencies?.['@playwright/test'];
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'packed-entries', private: true, type: 'module', dependencies: { '@playwright/test': playwright } }));
    await installTarballs({ tarballs: packed.npm.map((p) => p.tarball), dir, cacheDir: INSTALL_CACHE, storeCacheDir: HOST_STORE_CACHE });
  });

  it.each(['workers', 'fastly', 'bunny'])('builds an edge app for %s with the packed kernel', (target) => {
    writeFileSync(join(dir, 'app.mjs'), "import { createEdgeApp } from '@launchwrighthq/edge/app';\nexport default createEdgeApp({ origin: async () => new Response('origin') });\n");
    const code = `import { buildEdgeApp } from '@launchwrighthq/edge';\nconst out = await buildEdgeApp({ entry: 'app.mjs', target: '${target}', outfile: 'dist/${target}.mjs' });\nconsole.log(JSON.stringify(out.inputs));\n`;
    const result = run(`edge-${target}.mjs`, code, ['--import', TSX]);
    expect([result.status, result.stderr]).toEqual([0, '']);
    expect(JSON.parse(result.stdout)).toContainEqual(expect.stringContaining('@launchwrighthq/kernel/dist/'));
    expect(readFileSync(join(dir, 'dist', `${target}.mjs`), 'utf8')).not.toMatch(/^\s*import\s|\brequire\(/m);
  });

  it('keeps the node: prefix in the compiled kernel', () => {
    const code = [
      "import { readdirSync, readFileSync } from 'node:fs';",
      "import { builtinModules } from 'node:module';",
      "const dist = 'node_modules/@launchwrighthq/kernel/dist/';",
      "const text = readdirSync(dist, { recursive: true }).filter((f) => /\\.[cm]js$/.test(f)).map((f) => readFileSync(dist + f, 'utf8')).join('\\n');",
      'const names = [...text.matchAll(/(?:from\\s*|import\\s*|require\\()["\']([^"\']+)["\']/g)].map((m) => m[1]);',
      'console.log(JSON.stringify([...new Set(names.filter((n) => builtinModules.includes(n)))].sort()));',
    ].join('\n');
    const result = run('bare.mjs', code);
    expect([result.status, result.stderr, result.stdout.trim()]).toEqual([0, '', '[]']);
  });

  it('bundles the root entry of client for a browser with no Node import', () => {
    const code = [
      "import { build } from 'esbuild';",
      "import { builtinModules } from 'node:module';",
      'const found = [];',
      "const builtins = { name: 'builtins', setup(b) { b.onResolve({ filter: /.*/ }, (a) => {",
      "  if (!a.path.startsWith('node:') && !builtinModules.includes(a.path)) return undefined;",
      "  found.push(`${a.path} in ${a.importer.split('/node_modules/').at(-1)}`);",
      '  return { path: a.path, external: true };',
      '}); } };',
      "await build({ stdin: { contents: \"export * from '@launchwrighthq/client';\", resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'browser', logLevel: 'silent', plugins: [builtins] });",
      'console.log(JSON.stringify(found.sort()));',
    ].join('\n');
    const result = run('browser.mjs', code);
    expect([result.status, result.stderr, result.stdout.trim()]).toEqual([0, '', '[]']);
  });

  it('gives the state page plugin from the qa entry of client', () => {
    const result = run('qa.mjs', "const qa = await import('@launchwrighthq/client/qa');\nconsole.log(typeof qa.qaStatesPage, qa.QA_STATES_PATH, qa.QA_STATES_ATTRIBUTE);\n", ['--import', TSX]);
    expect([result.status, result.stderr, result.stdout.trim()]).toEqual([0, '', 'function /__states data-qa-states']);
  });

  it('loads the test export and the global setup of Playwright in plain Node', () => {
    const code = [
      "import { lwPlaywright } from '@launchwrighthq/testing/playwright';",
      "const { globalSetup } = lwPlaywright({ server: { command: 'node server.mjs', migrations: 'migrations' } });",
      'console.log(globalSetup);',
    ].join('\n');
    const config = run('config.mjs', code);
    expect([config.status, config.stderr]).toEqual([0, '']);
    // A process of its own per entry: the config entry registers tsx for its process.
    const setup = run('setup.mjs', `console.log(typeof (await import(${JSON.stringify(config.stdout.trim())})).default);\n`);
    expect([setup.status, setup.stderr, setup.stdout.trim()]).toEqual([0, '', 'function']);
    const test = run('test.mjs', "const { expect, test } = await import('@launchwrighthq/testing/playwright/test');\nconsole.log(typeof expect, typeof test);\n");
    expect([test.status, test.stderr, test.stdout.trim()]).toEqual([0, '', 'function function']);
  });

  it('runs a Playwright test with the packed test export and the packed global setup', () => {
    // Without a server in the metadata, the global setup starts none, so the test needs no database.
    const config = [
      "import { lwPlaywright } from '@launchwrighthq/testing/playwright';",
      "const { metadata, ...config } = lwPlaywright({ server: { command: 'node server.mjs', migrations: 'migrations' } });",
      "export default { ...config, workers: 1, reporter: 'line' };",
    ].join('\n');
    writeFileSync(join(dir, 'playwright.config.mjs'), config);
    mkdirSync(join(dir, 'tests', 'e2e'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'e2e', 'sum.e2e.mts'),
      "import { expect, test } from '@launchwrighthq/testing/playwright/test';\ntest('has a base URL fixture', async ({ baseURL }) => {\n  expect(baseURL).toBeUndefined();\n});\n",
    );
    const result = spawnSync(process.execPath, [join(dir, 'node_modules', '@playwright', 'test', 'cli.js'), 'test'], { cwd: dir, encoding: 'utf8' });
    expect([result.status, `${result.stdout}${result.stderr}`]).toEqual([0, expect.stringContaining('1 passed')]);
  });
});
