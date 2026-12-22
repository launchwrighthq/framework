import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type TestingConfig, testingConfig } from '../../../src/config.mts';
import { compareSteps, gateStepsOf, syncSteps, writeSteps } from '../../../src/services/steps-sync.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const TS_TEST = "import { it } from 'vitest';\nit('runs', () => undefined);\n";
const PY_TEST = 'def test_runs_the_case():\n    pass\n';

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** The files of a module with a TS test, and with `python` a Python test. */
function moduleFiles(name: string, services: readonly string[], python = false): Record<string, string> {
  return {
    [`modules/${name}/module.toml`]: `name = "${name}"\n[testing]\nservices = ${JSON.stringify(services)}\n`,
    [`modules/${name}/ts/package.json`]: `{ "name": "@acme/${name}" }\n`,
    [`modules/${name}/ts/tests/unit/a.test.mts`]: TS_TEST,
    ...(python ? { [`modules/${name}/py/pyproject.toml`]: `[project]\nname = "acme-${name}"\n`, [`modules/${name}/py/tests/unit/test_a.py`]: PY_TEST } : {}),
  };
}

/** A workspace of modules: two that use Redis, in both languages, and one that uses no service. */
async function modules(): Promise<string> {
  const root = await tmpDir();
  await put(root, {
    'package.json': '{ "name": "shop" }\n',
    'pnpm-workspace.yaml': 'packages:\n  - modules/*/ts\n',
    'pyproject.toml': '[tool.uv.workspace]\nmembers = ["modules/*/py"]\n',
    'vitest.config.mts': 'export default {};\n',
    ...moduleFiles('cache', ['redis'], true),
    ...moduleFiles('mail', []),
    ...moduleFiles('queue', ['postgres', 'redis'], true),
  });
  return root;
}

const steps = (section: Record<string, unknown> = {}): TestingConfig => testingConfig.parse({ targets: { devbox: { steps: section } } });

/** The lines of the steps, without the comments and the empty lines. */
const linesOf = (text: string | null): string[] => (text ?? '').split('\n').filter((line) => line !== '' && !line.startsWith('#'));

describe('syncSteps', () => {
  it('writes one runner step per test folder and runs the Redis steps one after another', async () => {
    const vitest = (name: string): string => `../../../node_modules/.bin/vitest run --config ../../../vitest.config.mts --project '@acme/${name}:*'`;
    expect(linesOf(syncSteps(await modules(), steps(), [], null))).toEqual([
      `ts:cache runner=vitest retry=1 dir=modules/cache/ts/ -- ${vitest('cache')}`,
      `ts:mail runner=vitest retry=1 dir=modules/mail/ts/ -- ${vitest('mail')}`,
      `ts:queue after=ts:cache runner=vitest retry=1 dir=modules/queue/ts/ -- ${vitest('queue')}`,
      'py:cache after=ts:queue runner=pytest retry=1 dir=modules/cache/py/ -- uv run --no-sync pytest',
      'py:queue after=py:cache runner=pytest retry=1 dir=modules/queue/py/ -- uv run --no-sync pytest',
    ]);
  });

  it('adds the attributes of the config by step name and by prefix', async () => {
    const cfg = steps({ 'ts:*': { memory: '2G' }, 'ts:queue': { services: [], after: ['cli'], workers: 4, prepare: '../build.sh' }, 'ts:mail': { memory: '3G' } });
    const lines = linesOf(syncSteps(await modules(), cfg, [], null));
    expect(lines[0]).toContain('ts:cache runner=vitest retry=1 memory=2G dir=');
    expect(lines[1]).toContain('ts:mail runner=vitest retry=1 memory=3G dir=');
    expect(lines[2]).toMatch(/^ts:queue after=cli runner=vitest retry=1 memory=2G workers=4 dir=\S+ -- \.\.\/build\.sh && \.\./);
    expect(lines[3]).toMatch(/^py:cache after=ts:cache /);
  });

  it('writes one step per ci.gate step with its when globs as inputs', async () => {
    const root = await tmpDir();
    await put(root, { 'package.json': '{ "name": "shop" }\n' });
    const gate = gateStepsOf({
      gate: [
        { name: 'Type check', cmd: 'tsc -b && echo ok', when: ['src/**', 'tsconfig.json'] },
        { name: 'lint', cmd: 'tools/lint.sh --all', after: ['Type check'] },
      ],
    });
    expect(linesOf(syncSteps(root, steps(), gate, null))).toEqual([
      'type-check inputs=src/,tsconfig.json -- export PATH="$PWD/node_modules/.bin:$PATH"; tsc -b && echo ok',
      'lint after=type-check -- tools/lint.sh --all',
    ]);
  });

  it('names a step of a project after each app, and the root step after the project', async () => {
    const root = await tmpDir();
    await put(root, {
      'package.json': '{ "name": "shop" }\n',
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'vitest.config.ts': 'export default {};\n',
      'tests/guards/names.test.mts': TS_TEST,
      'apps/web/package.json': '{ "name": "@shop/web" }\n',
      'apps/web/tests/unit/a.test.mts': TS_TEST,
    });
    expect(linesOf(syncSteps(root, steps(), [], null))).toEqual([
      "ts:shop runner=vitest retry=1 -- node_modules/.bin/vitest run --config vitest.config.ts --project 'shop:*'",
      "ts:web runner=vitest retry=1 dir=apps/web/ -- ../../node_modules/.bin/vitest run --config ../../vitest.config.ts --project '@shop/web:*'",
    ]);
  });

  it('keeps the part of the project from its marker line on', async () => {
    const root = await modules();
    const own = '# devbox:custom\n# Our own step.\nsmoke   -- tools/smoke.sh\n';
    const text = syncSteps(root, steps(), [], `# old header\nts:gone -- true\n${own}`);
    expect(text?.endsWith(`\n\n${own}`)).toBe(true);
    expect(text).not.toContain('ts:gone');
    expect(syncSteps(root, steps(), [], text)).toBe(text);
  });

  it('leaves a file that the project wrote whole', async () => {
    expect(syncSteps(await modules(), steps(), [], 'test runner=vitest -- vitest run\n')).toBeNull();
  });

  it('refuses a generated file that lost its marker line', async () => {
    const root = await modules();
    const text = (syncSteps(root, steps(), [], null) as string).replace('# devbox:custom\n', '');
    expect(() => syncSteps(root, steps(), [], text)).toThrow('.devbox/steps lost its line "# devbox:custom"');
  });

  it('refuses a step name that the project part names too', async () => {
    const root = await modules();
    expect(() => syncSteps(root, steps(), [], '# devbox:custom\nts:mail -- true\n')).toThrow('.devbox/steps would name ts:mail twice');
  });

  it('refuses attributes for a step that sync does not write', async () => {
    const root = await modules();
    expect(() => syncSteps(root, steps({ 'ts:mial': { memory: '2G' } }), [], null)).toThrow('testing.targets.devbox.steps names ts:mial, and no generated step has that name');
  });
});

describe('gateStepsOf', () => {
  it('gives no step for a project without ci.gate', () => {
    expect([gateStepsOf(undefined), gateStepsOf({ base: 'main' })]).toEqual([[], []]);
  });

  it('refuses a ci.gate step without a command', () => {
    expect(() => gateStepsOf({ gate: [{ name: 'lint' }] })).toThrow('ci.gate cannot become devbox steps');
  });
});

describe('writeSteps', () => {
  it('writes the file once, and compareSteps finds an edit of a generated line', async () => {
    const root = await modules();
    expect(await compareSteps(root, steps(), [])).toBe('differs');
    expect(await writeSteps(root, steps(), [])).toBe('written');
    expect(await writeSteps(root, steps(), [])).toBe('same');
    expect(await compareSteps(root, steps(), [])).toBe('same');
    const file = join(root, '.devbox', 'steps');
    await writeFile(file, (await readFile(file, 'utf8')).replace('retry=1', 'retry=0'));
    expect(await compareSteps(root, steps(), [])).toBe('differs');
  });

  it('finds a test folder that has no step yet', async () => {
    const root = await modules();
    await writeSteps(root, steps(), []);
    await put(root, moduleFiles('search', []));
    expect(await compareSteps(root, steps(), [])).toBe('differs');
  });
});

describe('testingConfig targets.devbox.steps', () => {
  it.each([
    [{ 'ts:mail': { memory: '2 GB' } }],
    [{ 'ts:mail': { workers: 0 } }],
    [{ 'ts:mail': { prepare: 'a\nb' } }],
    [{ 'ts:mail': { retry: 1 } }],
    [{ 'TS mail': {} }],
  ])('refuses the malformed steps section %j', (section) => {
    expect(testingConfig.safeParse({ targets: { devbox: { steps: section } } }).success).toBe(false);
  });
});
