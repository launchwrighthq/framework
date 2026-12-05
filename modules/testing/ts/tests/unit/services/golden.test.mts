import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkGolden } from '../../../src/services/golden.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

async function moduleWithGolden(text: string): Promise<{ root: string; testFile: string }> {
  const root = await tmpDir();
  await mkdir(join(root, 'fixtures', 'golden', 'report'), { recursive: true });
  await writeFile(join(root, 'module.toml'), 'name = "demo"\n');
  await writeFile(join(root, 'fixtures', 'golden', 'report', 'summary.txt'), text);
  return { root, testFile: join(root, 'ts', 'tests', 'unit', 'report.test.mts') };
}

describe('checkGolden', () => {
  it('passes a value equal to the golden file', async () => {
    const { testFile } = await moduleWithGolden('total 3\nfailed 0\n');
    expect(() => checkGolden('report/summary.txt', 'total 3\nfailed 0\n', { testFile, env: {} })).not.toThrow();
  });

  it('prints the diff and the update command on a mismatch', async () => {
    const { root, testFile } = await moduleWithGolden('total 3\nfailed 0\n');
    let message = '';
    try {
      checkGolden('report/summary.txt', 'total 3\nfailed 1\n', { testFile, env: {}, repoRoot: root });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('- failed 0');
    expect(message).toContain('+ failed 1');
    expect(message).toContain('lw test ts/tests/unit/report.test.mts --update-golden');
  });

  it('compares an object as indented JSON', async () => {
    const { testFile } = await moduleWithGolden('{\n  "total": 3\n}\n');
    expect(() => checkGolden('report/summary.txt', { total: 3 }, { testFile, env: {} })).not.toThrow();
  });

  it('writes the golden file when LW_TEST_UPDATE_GOLDEN is set', async () => {
    const { root, testFile } = await moduleWithGolden('old\n');
    checkGolden('report/summary.txt', 'new\n', { testFile, env: { LW_TEST_UPDATE_GOLDEN: '1' } });
    expect(await readFile(join(root, 'fixtures', 'golden', 'report', 'summary.txt'), 'utf8')).toBe('new\n');
  });

  it('refuses --update-golden when CI is true', async () => {
    const { testFile } = await moduleWithGolden('old\n');
    expect(() => checkGolden('report/summary.txt', 'new\n', { testFile, env: { LW_TEST_UPDATE_GOLDEN: '1', CI: 'true' } })).toThrow(
      expect.objectContaining({ code: 'testing.golden', message: expect.stringContaining('CI') }),
    );
  });

  it('fails a missing golden file with the update command', async () => {
    const { testFile } = await moduleWithGolden('x\n');
    expect(() => checkGolden('report/other.txt', 'x\n', { testFile, env: {} })).toThrow(/--update-golden/);
  });
});
