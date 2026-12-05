import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import { LaunchwrightError, moduleFixture } from '../../../src/index.mts';

async function put(dir: string, file: string, text: string): Promise<void> {
  await mkdir(join(dir, file, '..'), { recursive: true });
  await writeFile(join(dir, file), text);
}

/** The URL of a source file `src/testing/contract.mts` in the package folder `pkg`. */
const sourceIn = (pkg: string): string => pathToFileURL(join(pkg, 'src', 'testing', 'contract.mts')).href;

describe('moduleFixture', () => {
  it('reads the fixture that the published package carries', async () => {
    const pkg = await tmpDir();
    await put(pkg, 'package.json', '{}\n');
    await put(pkg, 'fixtures/contract/store.cases.json', '{}\n');
    expect(moduleFixture(sourceIn(pkg), 'contract/store.cases.json').href).toBe(pathToFileURL(join(pkg, 'fixtures', 'contract', 'store.cases.json')).href);
  });

  it('reads the module fixture next to ts/ in the framework repo', async () => {
    const module = await tmpDir();
    await put(module, 'ts/package.json', '{}\n');
    await put(module, 'fixtures/geo/centroids.json', '{}\n');
    expect(moduleFixture(sourceIn(join(module, 'ts')), 'geo/centroids.json').href).toBe(pathToFileURL(join(module, 'fixtures', 'geo', 'centroids.json')).href);
  });

  it('names the package path when neither layout holds the fixture', async () => {
    const pkg = await tmpDir();
    await put(pkg, 'package.json', '{}\n');
    expect(moduleFixture(sourceIn(pkg), 'contract/missing.cases.json').href).toBe(pathToFileURL(join(pkg, 'fixtures', 'contract', 'missing.cases.json')).href);
  });

  it('refuses a source file outside a package folder', async () => {
    const dir = await tmpDir();
    let error: unknown;
    try {
      moduleFixture(pathToFileURL(join(dir, 'loose.mts')).href, 'contract/store.cases.json');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('kernel.fixture.package');
  });
});
