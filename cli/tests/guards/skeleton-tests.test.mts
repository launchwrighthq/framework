// The test layout and the test lint rules that `lw new` gives a project.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const SKELETON = fileURLToPath(new URL('../../../skeleton/', import.meta.url));

describe('skeleton test layout', () => {
  it('runs the test rules of the testing module in eslint', async () => {
    const eslint = new ESLint({ cwd: SKELETON, overrideConfigFile: join(SKELETON, 'eslint.config.mjs') });
    const code = ["import { expect, it } from 'vitest';", '', "it.skip('adds two numbers here', () => {", '  expect(1 + 1).toBe(2);', '});', ''].join('\n');
    const [result] = await eslint.lintText(code, { filePath: join(SKELETON, 'apps/api/tests/unit/sum.test.mts') });
    expect((result?.messages ?? []).map((m) => m.ruleId)).toContain('lw-test/no-skip');
  });

  it('selects the PT rules and the banned test APIs in ruff', () => {
    const ruff = readFileSync(join(SKELETON, 'ruff.toml'), 'utf8');
    expect(ruff).toMatch(/^select = \[.*"PT", "TID251"\]$/m);
    for (const api of ['"time.sleep".msg', '"pytest.skip".msg', '"random.random".msg']) expect(ruff).toContain(api);
  });

  it('calls the presets of the testing module in the runner config stubs', () => {
    expect(readFileSync(join(SKELETON, 'vitest.config.mts'), 'utf8')).toContain('export default lwVitest();');
    expect(readFileSync(join(SKELETON, 'playwright.config.mts'), 'utf8')).toContain('export default lwPlaywright();');
  });
});
