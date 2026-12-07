import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { partytownLib, partytownTargets } from '../../../src/index.mts';
import { listFiles, outDir, viteBuild } from '../../support/build.mts';

const WEB = 'G-WEB1234567';
const MINI = 'G-MINI123456';

describe('partytownTargets', () => {
  it.each([
    ['no analytics section', {}, []],
    ['no GA4 tag', { analytics: { ga4: {} } }, []],
    ['the short form with the default loaders', { analytics: { ga4: { measurementId: WEB } } }, ['web']],
    ['the short form in server mode', { analytics: { ga4: { measurementId: WEB, mode: 'server' } } }, []],
    ['the short form with the worker on both surfaces', { analytics: { ga4: { measurementId: WEB, loader: { mini: 'worker' } } } }, ['web', 'mini']],
    ['the short form with the web loader off', { analytics: { ga4: { measurementId: WEB, loader: { web: 'off' } } } }, []],
    [
      'a web tag on the default loader and a mini tag on its own worker loader',
      { analytics: { ga4: { tags: { web: { measurementId: WEB, surfaces: ['web'] }, mini: { measurementId: MINI, surfaces: ['mini'], loader: 'worker' } } } } },
      ['web', 'mini'],
    ],
    [
      'a mini tag only, on the default mini loader',
      { analytics: { ga4: { tags: { mini: { measurementId: MINI, surfaces: ['mini'] } } } } },
      [],
    ],
    [
      'a tag on both surfaces with its own main loader',
      { analytics: { ga4: { tags: { all: { measurementId: WEB, loader: 'main' } } } } },
      [],
    ],
  ])('derives the worker targets for %s', (_name, sections, targets) => {
    expect(partytownTargets(sections)).toEqual(targets);
  });

  it('takes a tag with no surfaces as a tag of both surfaces', () => {
    expect(partytownTargets({ analytics: { ga4: { loader: { mini: 'worker' }, tags: { all: { measurementId: WEB } } } } })).toEqual(['web', 'mini']);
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
