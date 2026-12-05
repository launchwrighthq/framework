import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { lwPlugin } from '../../../../src/eslint/index.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';

const SOURCE = 'modules/queue/ts/src/services/lease.mts';

async function lint(code: string, file: string, baseline: object): Promise<string[]> {
  const root = await tmpDir();
  await writeFile(join(root, 'tests-baseline.json'), JSON.stringify(baseline));
  await mkdir(join(root, file, '..'), { recursive: true });
  const linter = new Linter({ cwd: root });
  const messages = linter.verify(
    code,
    [{ files: ['**/*.mts'], plugins: { lw: lwPlugin }, rules: { 'lw/no-direct-time': 'error' }, languageOptions: { ecmaVersion: 2024, sourceType: 'module' } }],
    { filename: join(root, file) },
  );
  return messages.map((m) => m.message);
}

describe('lw/no-direct-time', () => {
  it('flags Date.now in a file outside the baseline', async () => {
    const messages = await lint('const t = Date.now();', SOURCE, { directTime: [] });
    expect(messages).toEqual([
      'read time through CLOCK: inject Clock from @launchwrighthq/kernel and call clock.now(), clock.date() or clock.sleep(ms) instead of Date.now() (spec 2.9.4)',
    ]);
  });

  it('passes Date.now in a file listed in the baseline', async () => {
    expect(await lint('const t = Date.now();', SOURCE, { directTime: [SOURCE] })).toEqual([]);
  });

  it('flags new Date without arguments and performance.now', async () => {
    const messages = await lint('const a = new Date(); const b = performance.now();', SOURCE, { directTime: [] });
    expect(messages).toHaveLength(2);
  });

  it('passes new Date with an argument', async () => {
    expect(await lint('const a = new Date(iso);', SOURCE, { directTime: [] })).toEqual([]);
  });

  it('flags setTimeout used as a sleep', async () => {
    const messages = await lint('await new Promise((r) => setTimeout(r, 5));', SOURCE, { directTime: [] });
    expect(messages).toHaveLength(1);
  });

  it('passes the kernel clock implementation by rule', async () => {
    const file = 'modules/kernel/ts/src/services/clock.mts';
    expect(await lint('const t = Date.now();', file, { directTime: [] })).toEqual([]);
  });
});
