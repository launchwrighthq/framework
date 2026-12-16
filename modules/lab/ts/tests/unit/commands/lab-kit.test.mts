import { join } from 'node:path';
import { UsageError } from '@launchwrighthq/kernel/args';
import { describe, expect, it } from 'vitest';
import { labCommand } from '../../../src/commands/lab.command.mts';
import { kitBase, kitBuildOptions } from '../../../src/commands/lab-kit.mts';
import type { KitBuildOptions } from '../../../src/ui/services/kit-build.mts';
import { labProject } from '../../support/lab-project.mts';

const CONFIG = { lab: { client: 'apps/web/vite.config.ts', apps: ['apps/admin/vite.config.ts'], kit: { css: ['brand/kit.css'] } }, ui: { theme: 'ocean' } };

describe('kitBase', () => {
  it('gives the root for no base and a slash at each end of a path', () => {
    expect([undefined, '/', 'framework/kit/react', '/framework/kit/solid/'].map(kitBase)).toEqual(['/', '/', '/framework/kit/react/', '/framework/kit/solid/']);
  });

  it('refuses a full URL, a query and a dot segment', () => {
    for (const base of ['https://example.com/kit/', '/kit/?x=1', '/kit/../docs/']) expect(() => kitBase(base)).toThrow(UsageError);
  });
});

describe('kitBuildOptions', () => {
  it('reads the apps, the theme and the Kit CSS of the config and writes to dist/kit/<kit> by default', () => {
    const options = kitBuildOptions(['--kit', 'react'], { cwd: '/repo', out: () => undefined, err: () => undefined, config: CONFIG });
    expect(options).toEqual({
      root: '/repo',
      kit: 'react',
      apps: ['apps/web/vite.config.ts', 'apps/admin/vite.config.ts'],
      theme: 'ocean',
      css: ['brand/kit.css'],
      base: '/',
      out: '/repo/dist/kit/react',
    });
  });

  it('takes the output folder relative to the project root', () => {
    const options = kitBuildOptions(['--kit', 'solid', '--out', 'site/kit', '--base', '/framework/kit/solid/'], { cwd: '/repo', out: () => undefined, err: () => undefined });
    expect([options.out, options.base]).toEqual(['/repo/site/kit', '/framework/kit/solid/']);
  });

  it('refuses a missing kit and a kit that is not react or solid', () => {
    const opts = { cwd: '/repo', out: () => undefined, err: () => undefined };
    expect(() => kitBuildOptions([], opts)).toThrow('lw lab kit build needs --kit react or --kit solid');
    expect(() => kitBuildOptions(['--kit', 'vue'], opts)).toThrow('--kit vue is not one of react, solid');
  });
});

describe('lw lab kit build', () => {
  it('runs the build with the options and prints the page it wrote', async () => {
    const root = await labProject();
    const out: string[] = [];
    const seen: KitBuildOptions[] = [];
    const code = await labCommand.run(['kit', 'build', '--kit', 'solid', '--base', '/framework/kit/solid/'], {
      cwd: root,
      out: (l) => void out.push(l),
      err: () => undefined,
      buildKit: async (options) => {
        seen.push(options);
        return { page: join(options.out, '~kit', 'index.html'), app: 'apps/client/vite.config.ts' };
      },
    });
    expect(code).toBe(0);
    expect(seen[0]).toMatchObject({ kit: 'solid', base: '/framework/kit/solid/', out: join(root, 'dist', 'kit', 'solid') });
    expect(out).toEqual(['wrote dist/kit/solid/~kit/index.html', 'lab kit build: the solid kit of apps/client/vite.config.ts under /framework/kit/solid/']);
  });

  it('prints the usage and exits 2 for a kit action other than build', async () => {
    const err: string[] = [];
    expect(await labCommand.run(['kit', 'serve'], { cwd: await labProject(), out: () => undefined, err: (l) => void err.push(l) })).toBe(2);
    expect(err[0]).toBe('lw lab kit takes build, not serve');
  });
});
