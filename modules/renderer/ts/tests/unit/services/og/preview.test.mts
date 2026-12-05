// lw renderer preview: tofu, a changed hash and bad flags. The og gate with every template and
// locale is ts/tests/integration/services/og/preview.test.mts.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rendererCommand } from '../../../../src/commands/renderer.command.mts';
import { compareHashes, drawnText } from '../../../../src/index.mts';

const MODULE = fileURLToPath(new URL('../../../../../', import.meta.url));

describe('lw renderer preview', () => {
  it('reports tofu: ja without a CJK font fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-og-preview-'));
    const err: string[] = [];
    const code = await rendererCommand.run(['preview', '--out', dir, '--locales', 'ja', '--templates', 'og.page', '--themes', 'light'], {
      cwd: MODULE,
      out: () => undefined,
      err: (l) => err.push(l),
    });
    await rm(dir, { recursive: true, force: true });
    expect(code).toBe(1);
    expect(err[0]).toMatch(/^tofu: og\.page ja draws no glyph for U\+/);
  });

  it('reports a changed image against the hashes, and refuses bad flags', async () => {
    expect(compareHashes({ a: '1'.repeat(64), b: '2'.repeat(64) }, { a: '1'.repeat(64), b: '3'.repeat(64), c: '4'.repeat(64) })).toEqual([
      'b: 222222222222 committed, 333333333333 rendered',
      'c: new image 444444444444, not in the committed hashes',
    ]);
    expect(drawnText({ title: 'T', cover: { src: 'data:image/png;base64,AA' }, brand: { name: 'B', logo: { light: '<svg/>' } }, theme: 'dark' })).toBe('T B');
    const err: string[] = [];
    expect(await rendererCommand.run(['preview', '--colour', 'red'], { cwd: MODULE, out: () => undefined, err: (l) => err.push(l) })).toBe(2);
    expect(err[0]).toMatch(/^usage: lw renderer preview/);
    const bad: string[] = [];
    expect(await rendererCommand.run(['preview', '--templates', 'og.nope', '--out', tmpdir()], { cwd: MODULE, out: () => undefined, err: (l) => bad.push(l) })).toBe(1);
    expect(bad[0]).toMatch(/^renderer\.template\.unknown/);
  });
});
