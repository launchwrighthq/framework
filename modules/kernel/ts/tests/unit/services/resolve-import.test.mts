import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { resolveImport } from '../../../src/index.mts';
import { importSource } from '../../../src/services/import-source.mts';

async function put(dir: string, file: string, text = ''): Promise<void> {
  await mkdir(join(dir, file, '..'), { recursive: true });
  await writeFile(join(dir, file), text);
}

/** A project whose `node_modules/@demo/dual` has ESM and CommonJS builds for `.` and `./store`. */
async function dualProject(): Promise<string> {
  const root = await realpath(await tmpDir());
  const exportsField = {
    '.': { source: './src/index.mts', import: { types: './dist/index.d.ts', default: './dist/index.mjs' }, require: { types: './dist/index.d.cts', default: './dist/index.cjs' } },
    './store': { require: './dist/store.cjs', import: './dist/store.mjs' },
    './plain': './src/plain.mts',
  };
  const pkg = join(root, 'node_modules', '@demo', 'dual');
  await put(pkg, 'package.json', JSON.stringify({ name: '@demo/dual', type: 'module', exports: exportsField }));
  for (const file of ['src/index.mts', 'src/plain.mts', 'dist/index.mjs', 'dist/index.cjs', 'dist/store.mjs', 'dist/store.cjs']) await put(pkg, file);
  return root;
}

describe('resolveImport', () => {
  it('gives the ESM build of an export with import and require conditions, in the order of the exports', async () => {
    const root = await dualProject();
    const pkg = join(root, 'node_modules', '@demo', 'dual');
    expect(resolveImport('@demo/dual', root)).toBe(join(pkg, 'dist', 'index.mjs'));
    expect(resolveImport('@demo/dual/store', root)).toBe(join(pkg, 'dist', 'store.mjs'));
    expect(resolveImport('@demo/dual/plain', root)).toBe(join(pkg, 'src', 'plain.mts'));
  });

  it('finds the package in a parent folder and gives its real path through a link', async () => {
    const root = await dualProject();
    const linked = join(root, 'apps', 'api');
    await mkdir(join(linked, 'node_modules'), { recursive: true });
    await symlink(join(root, 'node_modules', '@demo'), join(linked, 'node_modules', '@demo'));
    expect(resolveImport('@demo/dual', linked)).toBe(join(root, 'node_modules', '@demo', 'dual', 'dist', 'index.mjs'));
    expect(resolveImport('@demo/dual', join(linked, 'src'))).toBe(join(root, 'node_modules', '@demo', 'dual', 'dist', 'index.mjs'));
  });

  it('gives main, or index.js, of a package without exports', async () => {
    const root = await realpath(await tmpDir());
    await put(join(root, 'node_modules', 'old'), 'package.json', JSON.stringify({ name: 'old', main: 'lib/main' }));
    await put(join(root, 'node_modules', 'old'), 'lib/main.js');
    await put(join(root, 'node_modules', 'bare'), 'package.json', JSON.stringify({ name: 'bare' }));
    await put(join(root, 'node_modules', 'bare'), 'index.js');
    expect(resolveImport('old', root)).toBe(join(root, 'node_modules', 'old', 'lib', 'main.js'));
    expect(resolveImport('bare', root)).toBe(join(root, 'node_modules', 'bare', 'index.js'));
  });

  it('throws kernel.resolve.failed for a missing package, export or file', async () => {
    const root = await dualProject();
    await put(join(root, 'node_modules', 'gone'), 'package.json', JSON.stringify({ name: 'gone', exports: './dist/index.mjs' }));
    const cases: Array<[string, string]> = [
      ['@demo/none', 'package @demo/none is not installed'],
      ['@demo/dual/nope', 'package @demo/dual exports no ./nope for import'],
      ['gone', '. of package gone names a file that does not exist'],
    ];
    for (const [specifier, reason] of cases) {
      expect(() => resolveImport(specifier, root)).toThrow(expect.objectContaining({ code: 'kernel.resolve.failed', context: { specifier, root }, message: `Cannot resolve ${specifier} from ${root}: ${reason}.` }));
    }
  });
});

describe('importSource', () => {
  it('imports a file relative to the folder and gives its exports', async () => {
    const root = await realpath(await tmpDir());
    await put(root, 'src/routes.mjs', 'export const answer = 42;\n');
    expect(await importSource('./src/routes.mjs', root, { code: 'demo.import', what: 'route source' })).toMatchObject({ answer: 42 });
  });

  it('throws the given code for a package that does not resolve', async () => {
    const root = await realpath(await tmpDir());
    await expect(importSource('@demo/absent', root, { code: 'demo.import', what: 'route source' })).rejects.toMatchObject({ code: 'demo.import', context: { source: '@demo/absent' } });
  });
});
