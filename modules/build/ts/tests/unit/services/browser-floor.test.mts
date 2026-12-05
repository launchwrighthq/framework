import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { BROWSER_FLOOR, browserFloor } from '../../../src/index.mts';
import { FIXTURES, outDir, text, viteBuild } from '../../support/build.mts';

async function css(dir: string): Promise<string> {
  const file = (await readdir(join(dir, 'assets'))).find((f) => f.endsWith('.css'));
  if (!file) throw new Error(`no CSS file in ${dir}/assets`);
  return text(join(dir, 'assets', file));
}

describe('browserFloor', () => {
  it('sets build.target and build.cssTarget of the client to the floor', async () => {
    const config = await resolveConfig({ root: join(FIXTURES, 'vanilla'), configFile: false, logLevel: 'silent', plugins: [browserFloor()] }, 'build');
    expect(BROWSER_FLOOR).toEqual(['chrome87', 'edge87', 'firefox78', 'safari14.1']);
    expect(config.environments.client?.build.target).toEqual([...BROWSER_FLOOR]);
    expect(config.environments.client?.build.cssTarget).toEqual([...BROWSER_FLOOR]);
    expect(config.environments.ssr?.build.target).not.toEqual([...BROWSER_FLOOR]);
  });

  it('keeps a target that the config names', async () => {
    const config = await resolveConfig(
      { root: join(FIXTURES, 'vanilla'), configFile: false, logLevel: 'silent', build: { target: 'es2022' }, plugins: [browserFloor()] },
      'build',
    );
    expect(config.environments.client?.build.target).toBe('es2022');
    expect(config.environments.client?.build.cssTarget).toEqual([...BROWSER_FLOOR]);
  });

  it('keeps min-width media queries and lowers class static blocks in the built output', async () => {
    const floor = await outDir();
    await viteBuild('vanilla', { build: { outDir: floor, emptyOutDir: true }, plugins: [browserFloor()] });
    expect(await css(floor)).toContain('(min-width:900px)');
    const entry = (await readdir(join(floor, 'assets'))).find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(await text(join(floor, 'assets', entry ?? 'missing'))).not.toMatch(/static\s*\{/);

    const modern = await outDir();
    await viteBuild('vanilla', { build: { outDir: modern, emptyOutDir: true, cssTarget: 'chrome120' } });
    expect(await css(modern)).toContain('(width>=900px)');
  });
});
