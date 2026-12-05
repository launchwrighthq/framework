import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Exec, playwrightRunner } from '../../../src/services/playwright-runner.mts';
import type { FileResult } from '../../../src/services/record.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const CHECKOUT = 'apps/web/tests/e2e/checkout.e2e.mts';
const LOGIN = 'apps/web/tests/e2e/login.e2e.mts';

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** A report of the Playwright JSON reporter: one suite per file, with the status of each test. */
function report(files: Record<string, string[]>): string {
  const suites = Object.entries(files).map(([file, statuses]) => ({
    title: file,
    file,
    specs: statuses.map((status, i) => ({ title: `flow ${i + 1}`, tests: [{ status, results: [{ duration: 1500 }] }] })),
  }));
  return JSON.stringify({ config: { rootDir: '/elsewhere' }, suites, errors: [] });
}

interface Seen {
  cmd: string;
  args: string[];
  cwd: string;
}

/** A fake `npx` that records the call and writes `json` where the env tells the JSON reporter to. */
function fakeNpx(seen: Seen[], json: string | null, code: number): Exec {
  return async (cmd, args, opts) => {
    seen.push({ cmd, args, cwd: opts.cwd });
    const out = opts.env?.PLAYWRIGHT_JSON_OUTPUT_NAME;
    if (json !== null && out !== undefined) await writeFile(out, json);
    return { code, tail: code === 0 ? [] : ['1 failed'], stdout: [] };
  };
}

async function project(): Promise<{ root: string; record: string }> {
  const root = await tmpDir();
  await put(root, { 'apps/web/package.json': '{ "name": "web" }\n', 'apps/web/playwright.config.mts': 'export default {};\n' });
  return { root, record: join(root, 'record') };
}

describe('playwrightRunner', () => {
  it('runs playwright test in the package with the e2e files and writes their results', async () => {
    const { root, record } = await project();
    const seen: Seen[] = [];
    const json = report({ 'checkout.e2e.mts': ['expected', 'unexpected'], 'login.e2e.mts': ['expected'] });
    const run = playwrightRunner(fakeNpx(seen, json, 1));
    const r = await run({ root, files: [CHECKOUT, LOGIN], env: { LW_TEST_RECORD_DIR: record }, coverage: false, out: () => undefined });
    expect(seen).toEqual([
      { cmd: 'npx', args: ['playwright', 'test', 'tests/e2e/checkout.e2e.mts', 'tests/e2e/login.e2e.mts', '--reporter=list,json'], cwd: join(root, 'apps/web') },
    ]);
    expect(r).toEqual({ code: 1, tail: ['1 failed'] });
    const files = JSON.parse(await readFile(join(record, 'playwright-files.json'), 'utf8')) as FileResult[];
    expect(files).toEqual([
      { path: CHECKOUT, runner: 'playwright', tier: 'e2e', status: 'fail', durationMs: 3000, tests: 2, failures: [`${CHECKOUT} > flow 2`] },
      { path: LOGIN, runner: 'playwright', tier: 'e2e', status: 'pass', durationMs: 1500, tests: 1, failures: [] },
    ]);
  });

  it('marks a planned file that the report lacks as a crash', async () => {
    const { root, record } = await project();
    const run = playwrightRunner(fakeNpx([], null, 1));
    await run({ root, files: [CHECKOUT], env: { LW_TEST_RECORD_DIR: record }, coverage: false, out: () => undefined });
    const files = JSON.parse(await readFile(join(record, 'playwright-files.json'), 'utf8')) as FileResult[];
    expect(files).toEqual([expect.objectContaining({ path: CHECKOUT, status: 'crash' })]);
  });

  it('fails with testing.e2e.config before it runs a package without a Playwright config', async () => {
    const root = await tmpDir();
    await put(root, { 'apps/web/package.json': '{ "name": "web" }\n' });
    const seen: Seen[] = [];
    const run = playwrightRunner(fakeNpx(seen, null, 0));
    await expect(run({ root, files: [CHECKOUT], env: { LW_TEST_RECORD_DIR: join(root, 'record') }, coverage: false, out: () => undefined })).rejects.toMatchObject({
      code: 'testing.e2e.config',
      message: expect.stringContaining('apps/web/playwright.config.mts'),
    });
    expect(seen).toEqual([]);
  });
});
