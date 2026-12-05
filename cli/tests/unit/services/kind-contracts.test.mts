import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { loadCatalogue } from '../../../src/catalogue.mts';
import { CliError } from '../../../src/registry.mts';
import { KIND_CONTRACTS_DIR, kindContractLines, projectKindSources, syncKindContracts } from '../../../src/services/kind-contracts.mts';
import { writeTree } from '../../support/file-tree.mts';

const CONTRACT = `${JSON.stringify({ kind: 'media.transcribe', owner: 'ai', payload: { type: 'object' } })}\n`;

/** A module folder that ships the kind contract `name` with `text`. */
async function moduleShipping(name: string, text: string): Promise<string> {
  const dir = await tmpDir();
  await mkdir(join(dir, KIND_CONTRACTS_DIR), { recursive: true });
  await writeFile(join(dir, KIND_CONTRACTS_DIR, name), text);
  return dir;
}

describe('syncKindContracts', () => {
  it('copies the kind contract of a module into the project', async () => {
    const root = await tmpDir();
    const dir = await moduleShipping('media.transcribe.json', CONTRACT);
    expect(await syncKindContracts(root, [{ name: 'ai-media', dir }])).toEqual([{ file: `${KIND_CONTRACTS_DIR}/media.transcribe.json`, module: 'ai-media', state: 'written' }]);
    expect(await readFile(join(root, KIND_CONTRACTS_DIR, 'media.transcribe.json'), 'utf8')).toBe(CONTRACT);
  });

  it('replaces a project copy that differs from the module file', async () => {
    const root = await moduleShipping('media.transcribe.json', '{}\n');
    const dir = await moduleShipping('media.transcribe.json', CONTRACT);
    expect((await syncKindContracts(root, [{ name: 'ai-media', dir }]))[0]?.state).toBe('replaced');
    expect(await readFile(join(root, KIND_CONTRACTS_DIR, 'media.transcribe.json'), 'utf8')).toBe(CONTRACT);
  });

  it('reports a current project copy as same', async () => {
    const root = await moduleShipping('media.transcribe.json', CONTRACT);
    const dir = await moduleShipping('media.transcribe.json', CONTRACT);
    expect((await syncKindContracts(root, [{ name: 'ai-media', dir }]))[0]?.state).toBe('same');
  });

  it('writes nothing for a module with no kinds folder', async () => {
    const root = await tmpDir();
    expect(await syncKindContracts(root, [{ name: 'mail', dir: await tmpDir() }])).toEqual([]);
  });

  it('refuses two modules that ship one kind', async () => {
    const root = await tmpDir();
    const a = await moduleShipping('media.transcribe.json', CONTRACT);
    const b = await moduleShipping('media.transcribe.json', CONTRACT);
    await expect(
      syncKindContracts(root, [
        { name: 'ai-media', dir: a },
        { name: 'gpu', dir: b },
      ]),
    ).rejects.toThrowError(CliError);
  });
});

describe('projectKindSources', () => {
  it('reads an installed package at its module.toml and a module with no package from the catalogue', async () => {
    const catalogue = await loadCatalogue(await writeTree({ 'modules/gpu/module.toml': 'name = "gpu"\n', 'modules/queue/module.toml': 'name = "queue"\n' }));
    const root = await writeTree({
      'launchwright.config.ts': 'export default { modules: { queue: {}, gpu: {} } };\n',
      'package.json': '{ "dependencies": { "@launchwrighthq/queue": "1.0.0" } }\n',
      'node_modules/@launchwrighthq/queue/package.json': '{ "name": "@launchwrighthq/queue" }\n',
      'node_modules/@launchwrighthq/queue/module.toml': 'name = "queue"\n',
    });
    expect(await projectKindSources(root, catalogue)).toEqual([
      { name: 'queue', dir: await realpath(join(root, 'node_modules/@launchwrighthq/queue')) },
      { name: 'gpu', dir: join(catalogue.root, 'modules/gpu') },
    ]);
  });
});

describe('kindContractLines', () => {
  it('prints a written and a replaced copy and leaves out a current one', () => {
    const copies = [
      { file: `${KIND_CONTRACTS_DIR}/a.json`, module: 'gpu', state: 'written' as const },
      { file: `${KIND_CONTRACTS_DIR}/b.json`, module: 'gpu', state: 'same' as const },
      { file: `${KIND_CONTRACTS_DIR}/c.json`, module: 'queue', state: 'replaced' as const },
    ];
    expect(kindContractLines(copies)).toEqual([
      `wrote    ${KIND_CONTRACTS_DIR}/a.json (job kind contract of module gpu)`,
      `replaced ${KIND_CONTRACTS_DIR}/c.json (job kind contract of module queue)`,
    ]);
  });
});
