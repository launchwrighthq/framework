import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigEnv, Plugin, UserConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { buildStamp, resolveBuildStamp, stampDefines } from '../../../src/index.mts';
import { FIXTURES, outDir, text, viteBuild } from '../../support/build.mts';

const VARS = { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d', LW_COMMIT: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', LW_BUILT_AT: '2026-11-20T10:31:07Z' };

async function bundleText(dir: string): Promise<string> {
  const file = (await readdir(join(dir, 'assets'))).find((f) => f.endsWith('.js'));
  if (file === undefined) throw new Error(`no script in ${dir}/assets`);
  return text(join(dir, 'assets', file));
}

/** The `define` that the plugin gives for one Vite command. */
function definesOf(plugin: Plugin, command: ConfigEnv['command']): Record<string, string> | undefined {
  const hook = plugin.config as (config: UserConfig, env: ConfigEnv) => UserConfig;
  return hook({ root: join(FIXTURES, 'stamp') }, { command, mode: command === 'serve' ? 'development' : 'production' }).define as Record<string, string> | undefined;
}

describe('buildStamp', () => {
  it('writes the version and the release of the build variables into the bundle', async () => {
    const dir = await outDir();
    await viteBuild('stamp', { build: { outDir: dir, emptyOutDir: true, minify: false }, plugins: [buildStamp({ vars: VARS })] });
    expect(await bundleText(dir)).toContain('stamp 1.4.0 1842-a1b2c3d');
  });

  it('gives a dev server release dev', () => {
    expect(definesOf(buildStamp({ vars: VARS }), 'serve')).toEqual(stampDefines({ version: '1.4.0', release: 'dev' }));
    expect(definesOf(buildStamp({ vars: VARS }), 'build')).toEqual(stampDefines({ version: '1.4.0', release: '1842-a1b2c3d' }));
  });
});

describe('resolveBuildStamp', () => {
  it('falls back to release dev and version 0.0.0 with no variables and no VERSION file', () => {
    expect(resolveBuildStamp(join(FIXTURES, 'stamp'), 'build', {})).toMatchObject({ version: '0.0.0', release: 'dev' });
  });

  it('refuses a release variable that is not a release id', () => {
    expect(() => resolveBuildStamp(join(FIXTURES, 'stamp'), 'build', { LW_RELEASE: 'build-42' })).toThrow(expect.objectContaining({ code: 'kernel.stamp.invalid' }));
  });
});
