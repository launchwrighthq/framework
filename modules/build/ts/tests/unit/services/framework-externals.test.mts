import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { frameworkExternal, frameworkSpecifiers, isFrameworkSource, relativeImport } from '../../../src/index.mts';
import { outDir } from '../../support/build.mts';

async function writePackage(dir: string, manifest: Record<string, unknown>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest));
}

describe('isFrameworkSource', () => {
  it.each([
    ['/repo/modules/kernel/ts/src/index.mts', true],
    ['/repo/modules/client/ts/src/services/renderer.mts', true],
    ['/app/node_modules/.pnpm/x/node_modules/@launchwrighthq/http/src/index.mts', true],
    ['/repo/modules/client/ts/src/solid/services/app.mts', false],
    ['/repo/modules/ui/ts/src/react/services/content.tsx', false],
    ['/repo/modules/auth/ts/src/ui/services/solid/sign-in.tsx', false],
    ['/repo/modules/abtests/ts/src/client/services/variant.tsx', false],
    ['/repo/modules/auth/ts/src/ui/machines/sign-in.mts', true],
    ['/repo/modules/build/fixtures/client-stub/solid.mts', false],
    ['/repo/playground/apps/client/src/root.tsx', false],
    ['/app/node_modules/solid-js/web/dist/server.js', false],
  ])('classifies %s as %s', (file, expected) => {
    expect(isFrameworkSource(file)).toBe(expected);
  });
});

describe('frameworkExternal', () => {
  it('keeps a bare import inside until it resolves, so an alias still applies', () => {
    expect(frameworkExternal('@launchwrighthq/kernel', '/repo/apps/web/src/root.tsx', false)).toBe(false);
    expect(frameworkExternal('/repo/modules/kernel/ts/src/index.mts', '/repo/apps/web/src/root.tsx', true)).toBe(true);
  });
});

describe('relativeImport', () => {
  it('gives the path of a framework file from the server folder', () => {
    expect(relativeImport('/repo/dist/web/server', '/repo/modules/kernel/ts/src/index.mts')).toBe('../../../modules/kernel/ts/src/index.mts');
    expect(relativeImport('/repo/dist', '/repo/dist/kernel/index.mjs')).toBe('./kernel/index.mjs');
  });
});

describe('frameworkSpecifiers', () => {
  it('lists each package and export subpath outside the JSX kits, through nested node_modules', async () => {
    const root = await outDir();
    const scope = join(root, 'node_modules', '@launchwrighthq');
    await writePackage(join(scope, 'fake-client'), { name: '@launchwrighthq/fake-client', exports: { '.': './src/index.mts', './solid': './src/solid/index.mts', './react': './src/react/index.mts', './ui/solid': './src/ui/solid/index.mts', './testing': './src/testing.mts' } });
    await writePackage(join(scope, 'fake-client', 'node_modules', '@launchwrighthq', 'fake-kernel'), { name: '@launchwrighthq/fake-kernel', exports: { '.': './src/index.mts' } });
    await writePackage(join(scope, 'fake-ui'), { name: '@launchwrighthq/fake-ui', exports: './src/index.mts' });
    const names = frameworkSpecifiers(join(root, 'apps', 'web')).filter((name) => name.startsWith('@launchwrighthq/fake-'));
    expect(names).toEqual(['@launchwrighthq/fake-client', '@launchwrighthq/fake-client/testing', '@launchwrighthq/fake-kernel', '@launchwrighthq/fake-ui']);
  });
});
