// Packs `storage` and `proxy` and checks that each npm package and each wheel carries the fixture
// files that its source reads, and that the packed source finds them in its own folder.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { defaultVersion, packAll, ROOT } from '../../../release/pack.mjs';

// The output sits under the ignored `tools/.lw/` folder, so the packed sources resolve
// `@launchwrighthq/kernel` from the packages of `tools/`.
mkdirSync(join(ROOT, 'tools', '.lw'), { recursive: true });
const out = mkdtempSync(join(ROOT, 'tools', '.lw', 'pack-fixtures-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

interface Packed {
  npm: Array<{ module: string; files: string[] | null }>;
  wheels: Array<{ module: string; file: string }>;
}

describe('tools/release/pack.mjs fixtures', () => {
  const result = packAll({ modules: ['storage', 'proxy'], version: defaultVersion() as string, out }) as Packed;
  const files = (m: string): string[] => result.npm.find((p) => p.module === m)?.files ?? [];
  const wheel = (m: string): Buffer => readFileSync(result.wheels.find((w) => w.module === m)?.file ?? '');

  it('puts the listed fixtures in each npm package and no other fixture', () => {
    expect(files('storage').filter((f) => f.startsWith('fixtures/'))).toEqual(['fixtures/contract/conditional-put.cases.json', 'fixtures/contract/storage.cases.json', 'fixtures/contract/upload.cases.json']);
    expect(files('proxy')).toEqual(expect.arrayContaining(['fixtures/contract/proxy.cases.json', 'fixtures/geo/country-centroids.json']));
    expect(files('proxy').filter((f) => f.startsWith('fixtures/routes/') || f.startsWith('fixtures/cases/'))).toEqual([]);
  });

  it('puts the fixtures that the Python source reads in each wheel', () => {
    // A wheel is a zip file: the central directory holds each member name as plain bytes.
    for (const name of ['launchwright/storage/fixtures/contract/storage.cases.json', 'launchwright/storage/fixtures/contract/upload.cases.json']) {
      expect(wheel('storage').includes(name)).toBe(true);
    }
    for (const name of ['launchwright/proxy/fixtures/contract/proxy.cases.json', 'launchwright/proxy/fixtures/geo/country-centroids.json']) {
      expect(wheel('proxy').includes(name)).toBe(true);
    }
  });

  it('lets the packed storage contract read its cases file from the package folder', async () => {
    const contract = (await import(pathToFileURL(join(out, 'npm', 'storage', 'src', 'testing', 'contract.mts')).href)) as {
      storageContract: { kind: string; cases: unknown[] };
    };
    const cases = JSON.parse(readFileSync(join(ROOT, 'modules', 'storage', 'fixtures', 'contract', 'storage.cases.json'), 'utf8')) as { cases: unknown[] };
    expect(contract.storageContract.cases).toHaveLength(cases.cases.length);
  });

  it('lets the packed proxy read its centroid table from the package folder', async () => {
    const geo = (await import(pathToFileURL(join(out, 'npm', 'proxy', 'src', 'services', 'geo.mts')).href)) as { centroids(): Record<string, unknown> };
    const table = JSON.parse(readFileSync(join(ROOT, 'modules', 'proxy', 'fixtures', 'geo', 'country-centroids.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(geo.centroids())).toEqual(Object.keys(table));
  });
});
