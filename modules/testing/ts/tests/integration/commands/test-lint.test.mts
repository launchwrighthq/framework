import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import lint, { lintRoot, projectTestFiles } from '../../../src/commands/test-lint.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const ESLINT_PRESET = pathToFileURL(join(import.meta.dirname, '../../../src/eslint/index.mts')).href;

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

/** A project with launchwright.config.ts and the lw-test lint rules, and no tests-baseline.json. */
async function project(): Promise<string> {
  const root = await tmpDir();
  await write(root, 'launchwright.config.ts', 'export default {};\n');
  await write(root, 'eslint.config.mjs', `export { default } from '${ESLINT_PRESET}';\n`);
  return root;
}

describe('lw test lint without tests-baseline.json', () => {
  it('reports the findings of a test file in a project', async () => {
    const root = await project();
    const file = join(root, 'apps/api/tests/unit/sum.test.mts');
    await write(root, 'apps/api/tests/unit/sum.test.mts', "import { expect, it } from 'vitest';\n\nit('works', () => {\n  expect(1).toBe(1);\n});\n");
    const out: string[] = [];
    expect(await lint.run([file], { cwd: root, out: (l) => out.push(l), err: () => undefined, config: {}, env: {} })).toBe(1);
    expect(out.join('\n')).toContain('lw-test/title');
  });
});

describe('lw test lint with an unknown flag', () => {
  it('exits 2 with the kernel usage error and lints nothing', async () => {
    const root = await project();
    const out: string[] = [];
    const err: string[] = [];
    expect(await lint.run(['--nope', 'a.test.mts'], { cwd: root, out: (l) => out.push(l), err: (l) => err.push(l), config: {}, env: {} })).toBe(2);
    expect(err[0]).toMatch(/^lw test lint: Unknown option '--nope'/);
    expect(err.slice(1)).toEqual(['usage: lw test lint [files] | lw test lint --baseline-write']);
    expect(out).toEqual([]);
  });
});

describe('lw test lint without a file', () => {
  it('reports a finding in a project test outside modules', async () => {
    const root = await project();
    await write(root, 'pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    await write(root, 'apps/api/package.json', '{ "name": "api" }\n');
    await write(root, 'apps/api/tests/unit/sum.test.mts', "import { expect, it } from 'vitest';\n\nit('works', () => {\n  expect(1).toBe(1);\n});\n");
    const out: string[] = [];
    expect(await lint.run([], { cwd: root, out: (l) => out.push(l), err: () => undefined, config: {}, env: {} })).toBe(1);
    expect(out.join('\n')).toMatch(/apps\/api\/tests\/unit\/sum\.test\.mts[\s\S]*lw-test\/title/);
  });

  it('lists the TS and Python test files of every package and leaves out testing.exclude', async () => {
    const root = await project();
    await write(root, 'pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    await write(root, 'pyproject.toml', '[tool.uv.workspace]\nmembers = ["apps/ai"]\n');
    await write(root, 'apps/api/package.json', '{ "name": "api" }\n');
    await write(root, 'apps/api/tests/unit/sum.test.mts', '');
    await write(root, 'apps/ai/pyproject.toml', '[project]\nname = "ai"\n');
    await write(root, 'apps/ai/tests/unit/test_sum.py', '');
    await write(root, 'apps/old/package.json', '{ "name": "old" }\n');
    await write(root, 'apps/old/tests/unit/old.test.mts', '');
    expect(projectTestFiles(root, ['apps/old']).sort()).toEqual([join(root, 'apps/ai/tests/unit/test_sum.py'), join(root, 'apps/api/tests/unit/sum.test.mts')]);
  });
});

describe('lw test lint of a Python file', () => {
  it('throws testing.lint with the stderr of a Python check that stops', async () => {
    const root = await project();
    const file = join(root, 'apps/ai/tests/unit/test_sum.py');
    await write(root, 'apps/ai/tests/unit/test_sum.py', 'def test_x(:\n    pass\n');
    const run = lint.run([file], { cwd: root, out: () => undefined, err: () => undefined, config: {}, env: {} });
    await expect(run).rejects.toMatchObject({ code: 'testing.lint', message: expect.stringMatching(/The Python lint check stopped \(exit [12]\)[\s\S]*error/i) });
  });
});

describe('lintRoot', () => {
  it('takes the folder of tests-baseline.json, else of launchwright.config.ts, else the git root', async () => {
    const root = await tmpDir();
    await write(root, '.git/HEAD', 'ref: refs/heads/main\n');
    await write(root, 'app/launchwright.config.ts', 'export default {};\n');
    await write(root, 'app/sub/tests-baseline.json', '{}\n');
    await mkdir(join(root, 'app/sub/x'), { recursive: true });
    await mkdir(join(root, 'other'), { recursive: true });
    expect([lintRoot(join(root, 'app/sub/x')), lintRoot(join(root, 'app')), lintRoot(join(root, 'other'))]).toEqual([
      join(root, 'app/sub'),
      join(root, 'app'),
      root,
    ]);
  });
});
