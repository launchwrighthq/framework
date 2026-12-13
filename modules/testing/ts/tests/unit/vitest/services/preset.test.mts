import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { withEnv } from '../../../../src/services/with-env.mts';
import { lwVitest } from '../../../../src/vitest/services/preset.mts';
import { QA_LIBRARY } from '../../../../src/vitest/services/projects.mts';

const HOST = { cpus: 8, memAvailable: 16 * 1024 ** 3, cpuMax: null, cgroupMemory: null };

type Project = { extends?: unknown; test: Record<string, any>; plugins?: unknown[] };

async function workspace(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  const all: Record<string, string> = {
    'pnpm-workspace.yaml': "packages:\n  - modules/*/ts\n  - cli\n",
    'modules/a/module.toml': 'name = "a"\n',
    'modules/a/ts/package.json': '{ "name": "@demo/a" }\n',
    'modules/a/ts/tests/unit/x.test.mts': '',
    'modules/b/ts/package.json': '{ "name": "@demo/b" }\n',
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

function preset(root: string) {
  return withEnv(
    { LW_TEST_WORKERS: '2', LW_TEST_SEED: '48213', LW_TEST_RECORD_DIR: undefined, LW_TEST_LIVE: undefined, LW_TEST_VITEST_REPORTER: undefined, VITEST_MAX_WORKERS: undefined },
    () => lwVitest({ root, workers: HOST }),
  );
}

async function projects(root: string): Promise<Project[]> {
  const config = await preset(root);
  return Promise.all((config.test?.projects ?? []) as Array<Project | Promise<Project>>);
}

describe('lwVitest', () => {
  it('sets the run settings of spec 2.8.1', async () => {
    const config = await preset(await workspace({}));
    expect(config.test).toMatchObject({
      retry: 0,
      allowOnly: false,
      passWithNoTests: false,
      testTimeout: 60000,
      hookTimeout: 120000,
      isolate: true,
      maxWorkers: 2,
      sequence: { shuffle: { files: false, tests: true }, seed: 48213 },
    });
  });

  it('makes a node and a dom project for each package with tests', async () => {
    const root = await workspace({});
    const list = await projects(root);
    expect(list.map((p) => p.test.name)).toEqual(['@demo/a:node', '@demo/a:dom']);
    const [node, dom] = list as [Project, Project];
    expect(node.extends).toBe(false);
    expect(node.test).toMatchObject({
      root: join(root, 'modules/a/ts'),
      environment: 'node',
      pool: 'forks',
      execArgv: ['--max-old-space-size=1024'],
      retry: 0,
      testTimeout: 60000,
      hookTimeout: 120000,
      unstubGlobals: true,
      unstubEnvs: true,
      restoreMocks: false,
      clearMocks: true,
      sequence: { shuffle: { files: false, tests: true }, seed: 48213 },
    });
    expect(node.test.include).toContain('tests/unit/**/*.test.mts');
    expect(node.test.include).not.toContain('tests/live/**/*.test.mts');
    expect(node.test.setupFiles).toHaveLength(1);
    expect(node.test.server).toEqual({ deps: { inline: [QA_LIBRARY] } });
    expect(dom.test).toMatchObject({ environment: 'jsdom', pool: 'threads', css: true });
    expect(dom.test.include).toContain('tests/unit/**/*.dom.test.tsx');
    expect(dom.test.setupFiles).toHaveLength(2);
  });

  it('adds an instance of the reporter file that LW_TEST_VITEST_REPORTER names', async () => {
    const root = await workspace({ 'ledger/reporter.mjs': "export default class Ledger { constructor() { this.kind = 'ledger'; } }\n" });
    const config = await withEnv(
      { LW_TEST_WORKERS: '2', LW_TEST_VITEST_REPORTER: join(root, 'ledger/reporter.mjs'), VITEST_MAX_WORKERS: undefined },
      () => lwVitest({ root, workers: HOST }),
    );
    expect(config.test?.reporters).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'ledger' })]));
  });

  it('adds only the default and the lw reporter when no reporter file is named', async () => {
    const config = await preset(await workspace({}));
    expect(config.test?.reporters).toHaveLength(2);
  });

  it('includes the live tier only when LW_TEST_LIVE is set', async () => {
    const root = await workspace({});
    const config = await withEnv({ LW_TEST_WORKERS: '2', LW_TEST_LIVE: 'stripe', VITEST_MAX_WORKERS: undefined }, () => lwVitest({ root, workers: HOST }));
    const [node] = (await Promise.all(config.test?.projects as Project[])) as [Project];
    expect(node.test.include).toContain('tests/live/**/*.test.mts');
  });

  it('refuses a test file in the old module tests folder', async () => {
    const root = await workspace({ 'modules/b/tests/unit/x.test.mts': '' });
    await expect(preset(root)).rejects.toThrow(
      expect.objectContaining({ code: 'testing.layout', message: expect.stringContaining('modules/b/tests/unit/x.test.mts') }),
    );
  });

  it('refuses a test file in a tier folder with a suffix that no project runs', async () => {
    const root = await workspace({ 'modules/a/ts/tests/unit/foo.test.ts': '' });
    await expect(preset(root)).rejects.toThrow(
      expect.objectContaining({
        code: 'testing.layout',
        message: expect.stringMatching(/modules\/a\/ts\/tests\/unit\/foo\.test\.ts[\s\S]*\.test\.mts/),
      }),
    );
  });

  it('refuses a test file outside a tier folder that the baseline does not list', async () => {
    const root = await workspace({ 'modules/a/ts/tests/stray.test.mts': '' });
    await expect(preset(root)).rejects.toThrow(
      expect.objectContaining({ code: 'testing.layout', message: expect.stringContaining('modules/a/ts/tests/stray.test.mts') }),
    );
  });

  it('adds the plugins of tests/vitest.plugins.mts', async () => {
    const root = await workspace({
      'modules/a/ts/tests/vitest.plugins.mts': "export default { plugins: [{ name: 'demo-plugin' }] };\n",
    });
    const [node] = (await projects(root)) as [Project];
    expect(node.plugins).toEqual([{ name: 'demo-plugin' }]);
  });

  it('throws on a vitest.plugins.mts with a pool key', async () => {
    const root = await workspace({
      'modules/a/ts/tests/vitest.plugins.mts': "export default { plugins: [], pool: 'threads' };\n",
    });
    await expect(projects(root)).rejects.toThrow(
      expect.objectContaining({ code: 'testing.layout', message: expect.stringContaining('pool') }),
    );
  });
});
