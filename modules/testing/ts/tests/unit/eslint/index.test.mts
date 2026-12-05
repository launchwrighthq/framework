import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import config from '../../../src/eslint/index.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const CODE = [
  "import { it } from 'vitest';",
  "it('waits for the provider', { timeout: 300000 }, async () => {",
  '  await new Promise((r) => setTimeout(r, 5000));',
  '});',
].join('\n');

async function ruleIds(file: string): Promise<string[]> {
  const root = await tmpDir();
  await mkdir(join(root, file, '..'), { recursive: true });
  const linter = new Linter({ cwd: root });
  const messages = linter.verify(CODE, [...config, { languageOptions: { ecmaVersion: 2024, sourceType: 'module' } }], { filename: join(root, file) });
  return messages.map((m) => m.ruleId ?? m.message).filter((id) => id.startsWith('lw-test/')).sort();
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
});
