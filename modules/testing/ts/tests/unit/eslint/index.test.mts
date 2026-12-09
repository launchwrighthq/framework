import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Linter } from 'eslint';
import { Linter as Linter9 } from 'eslint-9';
import { describe, expect, it } from 'vitest';
import config from '../../../src/eslint/index.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const CODE = [
  "import { it } from 'vitest';",
  "it('waits for the provider', { timeout: 300000 }, async () => {",
  '  await new Promise((r) => setTimeout(r, 5000));',
  '});',
].join('\n');

/** The part of a linter that both ESLint majors share. Their own types differ, so the test names it. */
type LinterClass = new (options: { cwd: string }) => {
  version: string;
  verify(code: string, config: unknown, options: { filename: string }): Array<{ ruleId: string | null; message: string }>;
};

const MAJORS: Array<[number, LinterClass]> = [
  [9, Linter9 as unknown as LinterClass],
  [10, Linter as unknown as LinterClass],
];

async function lint(file: string, linterClass: LinterClass): Promise<{ major: number; ruleIds: string[] }> {
  const root = await tmpDir();
  await mkdir(join(root, file, '..'), { recursive: true });
  const linter = new linterClass({ cwd: root });
  const messages = linter.verify(CODE, [...config, { languageOptions: { ecmaVersion: 2024, sourceType: 'module' } }], { filename: join(root, file) });
  const ruleIds = messages.map((m) => m.ruleId ?? m.message).filter((id) => id.startsWith('lw-test/')).sort();
  return { major: Number(linter.version.split('.')[0]), ruleIds };
}

async function ruleIds(file: string): Promise<string[]> {
  return (await lint(file, Linter as unknown as LinterClass)).ruleIds;
}

describe('lw-test config', () => {
  it('refuses a real sleep and a timeout in a unit test', async () => {
    expect(await ruleIds('modules/mail/ts/tests/unit/send.test.mts')).toEqual(['lw-test/no-real-sleep', 'lw-test/no-timeout']);
  });

  it('refuses a real sleep and a timeout in a helper of tests/support/', async () => {
    expect(await ruleIds('modules/mail/ts/tests/support/send.mts')).toEqual(['lw-test/no-real-sleep', 'lw-test/no-timeout']);
  });

  it('allows both in a live test, which waits for a real provider', async () => {
    expect(await ruleIds('modules/mail/ts/tests/live/send.test.mts')).toEqual([]);
  });

  it.each(MAJORS)('reports a real sleep and a timeout under ESLint %i', async (major, linterClass) => {
    expect(await lint('modules/mail/ts/tests/unit/send.test.mts', linterClass)).toEqual({ major, ruleIds: ['lw-test/no-real-sleep', 'lw-test/no-timeout'] });
  });
});
