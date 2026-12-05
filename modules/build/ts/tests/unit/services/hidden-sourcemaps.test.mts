import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hiddenSourcemaps, type SourceMapFile, type SourceMapUploadContext } from '../../../src/index.mts';
import { listFiles, outDir, rejection, text, viteBuild } from '../../support/build.mts';

const RELEASE = '1842-a1b2c3d';

describe('hiddenSourcemaps', () => {
  it('uploads nothing for a dev build, and still deletes the maps', async () => {
    const dir = await outDir();
    let called = false;
    await viteBuild('vanilla', {
      build: { outDir: dir, emptyOutDir: true },
      plugins: [
        hiddenSourcemaps({
          vars: {},
          upload: async () => {
            called = true;
          },
        }),
      ],
    });
    expect(called).toBe(false);
    expect((await listFiles(dir)).filter((f) => f.endsWith('.map'))).toEqual([]);
  });

  it('uploads every map, then deletes it, and no chunk names a map', async () => {
    const dir = await outDir();
    const seen: Array<{ fileName: string; sources: string[] }> = [];
    let ctx: SourceMapUploadContext | undefined;
    await viteBuild('vanilla', {
      build: { outDir: dir, emptyOutDir: true },
      plugins: [
        hiddenSourcemaps({
          vars: { LW_RELEASE: RELEASE },
          async upload(files: SourceMapFile[], c) {
            ctx = c;
            for (const f of files) {
              const map = JSON.parse(await readFile(f.path, 'utf8')) as { sources: string[] };
              seen.push({ fileName: f.fileName, sources: map.sources });
            }
          },
        }),
      ],
    });
    expect(ctx).toEqual({ dir, environment: 'client', release: RELEASE });
    expect(seen.map((s) => s.fileName)).toEqual([expect.stringMatching(/^assets\/index-[\w-]+\.js\.map$/), expect.stringMatching(/^assets\/lazy-[\w-]+\.js\.map$/)]);
    expect(seen[0]?.sources.some((s) => s.endsWith('src/greet.js'))).toBe(true);
    const files = await listFiles(dir);
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    for (const f of files.filter((name) => name.endsWith('.js'))) expect(await text(join(dir, f))).not.toContain('sourceMappingURL');
  });

  it('fails the build when the upload fails, and still deletes the maps', async () => {
    const dir = await outDir();
    const err = await rejection(
      viteBuild('vanilla', {
        build: { outDir: dir, emptyOutDir: true },
        plugins: [
          hiddenSourcemaps({
            vars: { LW_RELEASE: RELEASE },
            upload: () => Promise.reject(new Error('tracker said 401')),
          }),
        ],
      }),
    );
    expect(err.message).toContain('the source map upload failed for 2 files');
    const files = await listFiles(dir);
    expect(files.some((f) => f.endsWith('.js'))).toBe(true);
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
  });

  it('leaves other environments without maps', async () => {
    const dir = await outDir();
    let called = false;
    await viteBuild('vanilla', {
      build: { outDir: dir, emptyOutDir: true },
      plugins: [
        hiddenSourcemaps({
          environments: ['ssr'],
          upload: async () => {
            called = true;
          },
        }),
      ],
    });
    expect(called).toBe(false);
    expect((await listFiles(dir)).filter((f) => f.endsWith('.map'))).toEqual([]);
  });
});
