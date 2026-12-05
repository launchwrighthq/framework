import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { Catalogue } from '../../src/catalogue.mts';
import { sectionLoader } from '../../src/generate.mts';
import type { InstalledModule } from '../../src/installed.mts';

/** A provider whose schema has the safeParse shape of zod: `timeout` at most 100, default 60, and a fixed key. */
const PROVIDER = [
  'const schema = {',
  '  safeParse(raw) {',
  '    const timeout = raw.timeout ?? 60;',
  "    if (timeout > 100) return { success: false, error: { issues: [{ path: ['timeout'], message: 'Too big: expected 100 or less' }] } };",
  "    return { success: true, data: { timeout, fixed: 'preset' } };",
  '  },',
  '};',
  "export const demoProvider = { name: 'demo', config: { section: 'demo', schema }, register() {} };",
  '',
].join('\n');

/** A module `demo` that is not installed, with its provider in the catalogue source. */
async function demo(): Promise<{ root: string; installed: InstalledModule[]; catalogue: Catalogue }> {
  const root = await tmpDir();
  const dir = join(root, 'catalogue', 'demo');
  await mkdir(join(dir, 'ts', 'src'), { recursive: true });
  await writeFile(join(dir, 'ts', 'src', 'index.mts'), PROVIDER);
  const manifest = { name: 'demo', contributes: { providers: ['demoProvider'] } } as unknown as InstalledModule['manifest'];
  const catalogue = { root, skeletonDir: root, codemodsDir: root, modules: new Map([['demo', { name: 'demo', dir, manifest, drivers: {}, envToml: null, stubsDir: null }]]) } as Catalogue;
  return { root, installed: [{ name: 'demo', packageName: '@launchwrighthq/demo', packageDir: null, manifest }], catalogue };
}

describe('sectionLoader', () => {
  it('parses a section with the config schema of its module, defaults included', async () => {
    const t = await demo();
    const load = sectionLoader(t.root, t.installed, { demo: { timeout: 75 } }, t.catalogue);
    expect(await load('demo')).toEqual({ timeout: 75, fixed: 'preset' });
    expect(await sectionLoader(t.root, t.installed, {}, t.catalogue)('demo')).toEqual({ timeout: 60, fixed: 'preset' });
  });

  it('names the key of a section that its schema refuses', async () => {
    const t = await demo();
    await expect(sectionLoader(t.root, t.installed, { demo: { timeout: 500 } }, t.catalogue)('demo')).rejects.toThrow(/^config key demo\.timeout: /);
  });

  it('gives the raw value of a section that no module parses', async () => {
    const t = await demo();
    expect(await sectionLoader(t.root, t.installed, { ci: { base: 'main' } }, t.catalogue)('ci')).toEqual({ base: 'main' });
  });
});
