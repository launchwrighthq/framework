import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseTomlFile } from '../../src/files.mts';
import { checkImports, checkManifestMatch } from '../../src/manifest-match.mts';
import type { ModuleManifest } from '../../src/registry.mts';

const MODULES = fileURLToPath(new URL('../../fixtures/framework/modules', import.meta.url));

async function importFindings(name: string) {
  const dir = join(MODULES, name);
  return checkImports(dir, MODULES, (await parseTomlFile(join(dir, 'module.toml'))) as unknown as ModuleManifest);
}

describe('checkImports', () => {
  it('reports the boundary and exports findings of the fixture modules', async () => {
    expect(await importFindings('bad-import')).toEqual([
      { file: 'ts/src/index.mts', rule: 'imports.exports', message: 'imports @launchwrighthq/good/hidden, which the exports of good/ts/package.json do not list' },
      { file: 'ts/src/index.mts', rule: 'imports.boundary', message: 'imports @launchwrighthq/bad-file, which module.toml requires does not list (nor ts/package.json peerDependencies)' },
      { file: 'py/src/launchwright/bad_import/__init__.py', rule: 'imports.boundary', message: 'imports launchwright.bad_file, which module.toml requires does not list (nor [project.optional-dependencies])' },
    ]);
  });

  it('gives no finding to a module that imports only its requires', async () => {
    expect(await importFindings('good')).toEqual([]);
  });
});

describe('checkManifestMatch', () => {
  it('passes a command file whose spec names the listed command', async () => {
    const dir = await tmpDir();
    const files = {
      'ts/package.json': '{ "name": "@x/testing" }\n',
      'ts/src/commands/make-test.command.mts': "export const a = { name: 'make:test' };\nexport const b = { name: 'make:fixture' };\n",
      'ts/src/commands/other.command.mts': "export default { name: 'other' };\n",
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    const manifest = { name: 'testing', contributes: { commands: ['lw make:test', 'lw make:fixture'] } };
    expect(await checkManifestMatch(dir, manifest)).toEqual([
      { file: 'ts/src/commands/other.command.mts', rule: 'manifest.match', message: 'defines command lw other, which module.toml [contributes] commands does not list' },
    ]);
  });
  it('passes a command file whose word is a listed subcommand', async () => {
    const dir = await tmpDir();
    const files = {
      'ts/package.json': '{ "name": "@x/dev" }\n',
      'ts/src/commands/dev.command.mts': "export default { name: 'dev' };\n",
      'ts/src/commands/ps.command.mts': "export default { name: 'ps' };\n",
      'ts/src/commands/other.command.mts': "export default { name: 'other' };\n",
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    const manifest = { name: 'dev', contributes: { commands: ['lw dev', 'lw dev ps'] } };
    expect(await checkManifestMatch(dir, manifest)).toEqual([
      { file: 'ts/src/commands/other.command.mts', rule: 'manifest.match', message: 'defines command lw other, which module.toml [contributes] commands does not list' },
    ]);
  });
});
