import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { adapterModule, exampleAdapter, loadExampleAdapter, registerExampleAdapter } from '../../../../src/services/examples/adapter.mts';
import { makeAdapter, makeExampleEntry } from '../../../support/examples.mts';

const removals: Array<() => void> = [];

afterEach(() => {
  for (const remove of removals.splice(0)) remove();
});

/**
 * A project whose `node_modules` holds `@launchwrighthq/client` with an `./example` export. The
 * module default-exports `source`, a JS expression.
 */
async function projectWithClient(source: string): Promise<string> {
  const root = await tmpDir();
  const pkg = join(root, 'node_modules', '@launchwrighthq', 'client');
  await mkdir(pkg, { recursive: true });
  await mkdir(join(root, 'apps', 'client'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@launchwrighthq/client', type: 'module', exports: { './example': './example.mjs' } }));
  await writeFile(join(pkg, 'example.mjs'), `export default ${source};\n`);
  return root;
}

const CLIENT_ENTRY = makeExampleEntry({ name: 'client', kind: 'client', app: 'apps/client' });

describe('exampleAdapter', () => {
  it('gives the adapter that a module registered for the kind', () => {
    const adapter = makeAdapter(['/']);
    removals.push(registerExampleAdapter(adapter));
    expect(exampleAdapter('console')).toBe(adapter);
  });

  it('throws build.example.kind for a kind that no module registered', () => {
    expect(() => exampleAdapter('mobile')).toThrow(expect.objectContaining({ code: 'build.example.kind' }));
  });
});

describe('adapterModule', () => {
  it('names the example subpath of the package of the kind', () => {
    expect(adapterModule('console')).toBe('@launchwrighthq/console/example');
  });
});

describe('loadExampleAdapter', () => {
  it('loads the default export of the example module that the app resolves', async () => {
    const root = await projectWithClient("{ kind: 'client', routes: async () => ['/discover'], viteConfig: async () => ({}) }");
    const adapter = await loadExampleAdapter(root, CLIENT_ENTRY);
    expect(await adapter.routes({ root, entry: CLIENT_ENTRY })).toEqual(['/discover']);
  });

  it('prefers the adapter that a module registered', async () => {
    const adapter = { ...makeAdapter(['/']), kind: 'client' };
    removals.push(registerExampleAdapter(adapter));
    expect(await loadExampleAdapter(await tmpDir(), CLIENT_ENTRY)).toBe(adapter);
  });

  it('throws build.example.adapter when the default export has another kind', async () => {
    const root = await projectWithClient("{ kind: 'console', routes: async () => [], viteConfig: async () => ({}) }");
    await expect(loadExampleAdapter(root, CLIENT_ENTRY)).rejects.toMatchObject({ code: 'build.example.adapter' });
  });

  it('throws build.example.kind when the app does not resolve the module', async () => {
    const root = await tmpDir();
    await expect(loadExampleAdapter(root, CLIENT_ENTRY)).rejects.toMatchObject({ code: 'build.example.kind' });
  });
});
