// The compiled build of `kernel` and `llm`: the two tarballs alone
// install with npm beside vitest 3 and no override, and a consumer loads the root call path through
// `require` from CommonJS, `import` from plain node (no tsx), and the `.d.ts` files in a `tsc` check
// with `skipLibCheck`, under nodenext and under the node10 resolution of a CommonJS project.
// `lw` builds the app of the project from the same files that the project code imports.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultVersion, packAll, ROOT } from '../../../release/pack.mjs';
import { installTarballs } from '../../../release/registry.mjs';

interface Packed {
  npm: Array<{ name: string; dir: string; tarball?: string }>;
}

const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const TSX = pathToFileURL(createRequire(join(ROOT, 'package.json')).resolve('tsx')).href;

/** A project provider: project source that imports both packages and binds the fake chat profile. */
const PROVIDER = `import { CONFIG, provider } from '@launchwrighthq/kernel';
import { LLM, llmConfig, llmManagerOf, MemoryLedger } from '@launchwrighthq/llm';
export default provider({
  name: 'calls',
  requires: ['kernel'],
  config: { section: 'llm', schema: llmConfig },
  register(app) {
    app.get(CONFIG);
    app.singleton(LLM, (c) => llmManagerOf(c, { ledger: new MemoryLedger() }));
  },
});
`;
const CONFIG_FILE = "export default { name: 'compiled', modules: { llm: { profiles: { main: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { 'demo.reply': 'main' } } } };\n";

/** Builds the app as `lw` does for a module command, then calls the manager by the token that `lw` imports. */
const BUILD = `import { buildApp } from ${JSON.stringify(join(ROOT, 'cli', 'src', 'commands', 'modules.mts'))};
import { installedModules } from ${JSON.stringify(join(ROOT, 'cli', 'src', 'installed.mts'))};
import { importFrom, loadProject } from ${JSON.stringify(join(ROOT, 'cli', 'src', 'loader.mts'))};
const root = process.cwd();
const installed = await installedModules(root);
const kernel = installed.find((m) => m.name === 'kernel');
const { app } = await buildApp(await loadProject(root, 'local'), installed, kernel, 'boot');
const llm = await importFrom(root, '@launchwrighthq/llm');
const manager = app.get(llm.LLM);
const result = await manager.chat('demo.reply', { messages: [{ role: 'user', content: 'Hi.' }] });
console.log(JSON.stringify({ profile: result.route.profile, manager: manager instanceof llm.LlmManager }));
await app.shutdown();
`;

/** One fake chat call through the root export: the answer, the route and the ledger row count. */
const CALL = `
  const ledger = new MemoryLedger();
  const llm = new LlmManager(llmConfig.parse({ profiles: { main: { driver: 'fake', defaultModel: 'fake-small' } }, tasks: { 'demo.reply': 'main' } }), { ledger });
  const result = await llm.chat('demo.reply', { messages: [{ role: 'user', content: 'Hi.' }] });
  console.log(JSON.stringify({ profile: result.route.profile, model: result.route.model, rows: ledger.rows.length, text: typeof result.text }));
`;
const WANT = { profile: 'main', model: 'fake-small', rows: 1, text: 'string' };

function node(dir: string, file: string, text: string): { status: number | null; stdout: string; stderr: string } {
  writeFileSync(join(dir, file), text);
  return spawnSync(process.execPath, [file], { cwd: dir, encoding: 'utf8' });
}

const VITEST = '3.2.4';

/**
 * A stand-in for vitest 3 that a consumer project installs: npm checks a peer range against the
 * version of the installed package, so the package needs no code.
 */
function vitestTarball(work: string): string {
  const pkg = join(work, 'vitest-stub', 'package');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'vitest', version: VITEST, type: 'module' }));
  const file = join(work, `vitest-${VITEST}.tgz`);
  const result = spawnSync('tar', ['-czf', file, '-C', join(work, 'vitest-stub'), 'package'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`tar of the vitest stand-in failed: ${result.stderr}`);
  return file;
}

function tsc(dir: string, files: Record<string, string>, options: Record<string, unknown> = { module: 'nodenext', moduleResolution: 'nodenext' }): { status: number | null; stdout: string } {
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  const compilerOptions = { ...options, target: 'es2022', strict: true, noEmit: true, skipLibCheck: true, types: [] };
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: Object.keys(files) }));
  return spawnSync(process.execPath, [TSC, '-p', dir], { cwd: dir, encoding: 'utf8' });
}

describe('the compiled kernel and llm packages', () => {
  let dir: string;
  beforeAll(async () => {
    const work = await tmpDir();
    const packed = packAll({ modules: ['kernel', 'llm'], version: defaultVersion() as string, out: join(work, 'pack'), wheels: false, dryRun: false, tarballs: true }) as Packed;
    dir = join(work, 'install');
    await installTarballs({ tarballs: [...packed.npm.map((p) => p.tarball as string), vitestTarball(work)], dir });
  });

  it('installs the root call path without the store peers', () => {
    expect(readdirSync(join(dir, 'node_modules', '@launchwrighthq')).sort()).toEqual(['kernel', 'llm']);
    expect(existsSync(join(dir, 'node_modules', 'drizzle-orm'))).toBe(false);
  });

  it('installs beside vitest 3 with no override, as a consumer on vitest 2 or 3 does', () => {
    const project = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { overrides?: unknown };
    const vitest = JSON.parse(readFileSync(join(dir, 'node_modules', 'vitest', 'package.json'), 'utf8')) as { version: string };
    expect({ overrides: project.overrides, vitest: vitest.version }).toEqual({ overrides: undefined, vitest: VITEST });
  });

  it('runs one fake chat call through require from CommonJS', () => {
    const code = `const { LlmManager, llmConfig, MemoryLedger } = require('@launchwrighthq/llm');\n(async () => {${CALL}})().catch((e) => { console.error(e); process.exit(1); });\n`;
    const result = node(dir, 'call.cjs', code);
    expect([result.status, result.stderr]).toEqual([0, '']);
    expect(JSON.parse(result.stdout)).toEqual(WANT);
    expect(node(dir, 'where.cjs', "console.log(require.resolve('@launchwrighthq/llm'));\n").stdout.trim()).toBe(join(dir, 'node_modules', '@launchwrighthq', 'llm', 'dist', 'index.cjs'));
  });

  it('runs one fake chat call through import from plain node', () => {
    const result = node(dir, 'call.mjs', `import { LlmManager, llmConfig, MemoryLedger } from '@launchwrighthq/llm';\n${CALL}`);
    expect([result.status, result.stderr]).toEqual([0, '']);
    expect(JSON.parse(result.stdout)).toEqual(WANT);
  });

  it('resolves every source export of kernel and llm to dist/ for import and for require', () => {
    const specs = ['kernel', 'llm'].flatMap((module) => {
      const own = JSON.parse(readFileSync(join(ROOT, 'modules', module, 'ts', 'package.json'), 'utf8')) as { exports: Record<string, string> };
      return Object.keys(own.exports).map((key) => (key === '.' ? `@launchwrighthq/${module}` : `@launchwrighthq/${module}/${key.slice(2)}`));
    });
    expect(specs).toEqual(expect.arrayContaining(['@launchwrighthq/kernel/testing', '@launchwrighthq/llm/console', '@launchwrighthq/llm/schema', '@launchwrighthq/llm/store/testing']));
    const code = [
      "import { createRequire } from 'node:module';",
      "import { fileURLToPath } from 'node:url';",
      'const require = createRequire(import.meta.url);',
      `const specs = ${JSON.stringify(specs)};`,
      "const inPackage = (file) => file.split('/node_modules/@launchwrighthq/')[1].split('/').slice(1).join('/');",
      'console.log(JSON.stringify(specs.map((spec) => [spec, inPackage(fileURLToPath(import.meta.resolve(spec))), inPackage(require.resolve(spec))])));',
      '',
    ].join('\n');
    const result = node(dir, 'resolve.mjs', code);
    expect([result.status, result.stderr]).toEqual([0, '']);
    for (const [spec, esm, cjs] of JSON.parse(result.stdout) as Array<[string, string, string]>) {
      expect({ spec, esm, cjs }).toEqual({ spec, esm: expect.stringMatching(/^dist\/.+\.mjs$/), cjs: expect.stringMatching(/^dist\/.+\.cjs$/) });
    }
  });

  it('builds the app of lw with one kernel, so a project provider and lw share the tokens', () => {
    mkdirSync(join(dir, 'apps', 'api', 'src', 'providers'), { recursive: true });
    writeFileSync(join(dir, 'apps', 'api', 'src', 'providers', 'calls.provider.mts'), PROVIDER);
    writeFileSync(join(dir, 'launchwright.config.ts'), CONFIG_FILE);
    writeFileSync(join(dir, 'build.mts'), BUILD);
    // `lw` registers tsx itself (`ensureTypeScript`), which it skips under Vitest.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'VITEST'));
    const result = spawnSync(process.execPath, ['--import', TSX, 'build.mts'], { cwd: dir, encoding: 'utf8', env });
    expect([result.status, result.stderr]).toEqual([0, '']);
    expect(JSON.parse(result.stdout)).toEqual({ profile: 'main', manager: true });
  });

  it('type checks an ESM and a CommonJS consumer against the declarations', () => {
    const use = "const llm: LlmManager = new LlmManager(llmConfig.parse({}));\nexport const tasks: string[] = Object.keys(llm.config.tasks);\nexport const flags: readonly string[] = KNOWN_FLAGS;\n";
    const good = tsc(dir, {
      'consumer.mts': `import { KNOWN_FLAGS, LlmManager, llmConfig } from '@launchwrighthq/llm';\nimport { LaunchwrightError } from '@launchwrighthq/kernel';\n${use}export const error = new LaunchwrightError('demo.code', 'demo');\n`,
      'consumer.cts': `import { KNOWN_FLAGS, LlmManager, llmConfig } from '@launchwrighthq/llm';\n${use}`,
    });
    expect([good.status, good.stdout]).toEqual([0, '']);
  });

  it('type checks a CommonJS consumer whose node10 resolution ignores exports, root and subpath', () => {
    // TypeScript 6 deprecates node10; a CommonJS project on TypeScript 5 uses it with no flag.
    const node10 = { module: 'commonjs', moduleResolution: 'node10', ignoreDeprecations: '6.0' };
    const good = tsc(
      dir,
      {
        'consumer-node10.ts': [
          "import { LlmManager, llmConfig } from '@launchwrighthq/llm';",
          "import { LLM_LEDGER, PriceBook } from '@launchwrighthq/llm/store';",
          "import { LaunchwrightError } from '@launchwrighthq/kernel';",
          'export const llm: LlmManager = new LlmManager(llmConfig.parse({}));',
          'export const ledger = LLM_LEDGER;',
          'export type Book = PriceBook;',
          "export const error = new LaunchwrightError('demo.code', 'demo');",
          '',
        ].join('\n'),
      },
      node10,
    );
    // Under `strict`, a package with no declarations is TS7016 and a missing one TS2307.
    expect([good.status, good.stdout]).toEqual([0, '']);
  });

  it('reports a type error of a consumer, so the declarations carry real types', () => {
    const bad = tsc(dir, { 'bad.mts': "import { LlmManager, llmConfig } from '@launchwrighthq/llm';\nexport const n: number = new LlmManager(llmConfig.parse({}));\n" });
    expect(bad.status).not.toBe(0);
    expect(bad.stdout).toContain('TS2322');
  });
});
