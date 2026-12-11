import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { partytownLib, partytownTargets } from '../../../src/index.mts';
import { listFiles, outDir, viteBuild } from '../../support/build.mts';

/** The cases that the `analytics` module checks against its own loader rules, so a rule change there fails here too. */
const CASES = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'analytics', 'fixtures', 'ga4', 'partytown-cases.json'), 'utf8')) as Array<{
  name: string;
  sections: Record<string, unknown>;
  worker: string[];
}>;

describe('partytownTargets', () => {
  it('derives the worker targets of each shared GA4 loader case as the analytics module does', () => {
    expect(CASES.map((c) => [c.name, partytownTargets(c.sections)])).toEqual(CASES.map((c) => [c.name, c.worker]));
  });
});

describe('partytownLib', () => {
  it('copies the library without the debug build to ~partytown of the output folder', async () => {
    const dir = await outDir();
    await viteBuild('vanilla', { build: { outDir: dir, emptyOutDir: true }, plugins: [partytownLib()] });
    const files = (await listFiles(dir)).filter((f) => f.startsWith('~partytown/'));
    expect(files).toEqual(['~partytown/partytown-atomics.js', '~partytown/partytown-media.js', '~partytown/partytown-sandbox-sw.html', '~partytown/partytown-sw.js', '~partytown/partytown.js']);
  });

  it('copies the library to the folder that outDir names', async () => {
    const dir = await outDir();
    const lib = join(dir, 'lib');
    await viteBuild('vanilla', { build: { outDir: join(dir, 'client'), emptyOutDir: true }, plugins: [partytownLib(lib)] });
    expect(await listFiles(lib)).toContain('~partytown/partytown.js');
  });
});
