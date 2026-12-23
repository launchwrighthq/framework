// tools/repo/typecheck.mts on a temp repository with two packages, where `shop` references `base`.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** The compiler options of the framework, for packages that import each other by path. */
const BASE = (await readFile(join(ROOT, 'tsconfig.base.json'), 'utf8')).replace('"types": ["node"]', '"types": []').replace('"rewriteRelativeImportExtensions": true', '"rewriteRelativeImportExtensions": false');

const FILES: Record<string, string> = {
  'tsconfig.json': json({ files: [], references: [{ path: './base' }, { path: './shop' }] }),
  'tsconfig.base.json': BASE,
  'base/package.json': json({ name: 'base', type: 'module' }),
  'base/tsconfig.json': json({ extends: '../tsconfig.base.json', include: ['src/**/*.mts'] }),
  'base/src/index.mts': 'export const price: number = 1;\n',
  'shop/package.json': json({ name: 'shop', type: 'module' }),
  'shop/tsconfig.json': json({ extends: '../tsconfig.base.json', include: ['src/**/*.mts'], references: [{ path: '../base' }] }),
  'shop/src/index.mts': "import { price } from '../../base/src/index.mts';\nexport const total: number = price * 2;\n",
};

async function repository(files: Record<string, string> = {}): Promise<string> {
  const root = await tmpDir();
  for (const [path, text] of Object.entries({ ...FILES, ...files })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

function typecheck(root: string, dir: string): Promise<{ code: number | null; out: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'tools', 'repo', 'typecheck.mts'), dir, '--root', root], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (data) => (out += data));
    child.stderr.on('data', (data) => (out += data));
    child.on('error', fail);
    child.on('close', (code) => done({ code, out }));
  });
}

/** Writes a file with a time before every build, as a sync does with a file that changed before the build on this machine. */
async function writeOld(root: string, path: string, text: string): Promise<void> {
  await writeFile(join(root, path), text);
  await utimes(join(root, path), new Date(0), new Date(0));
}

const recordOf = (root: string, dir: string): string => join(root, dir, 'node_modules', '.tsbuild', 'tsconfig.tsbuildinfo');

describe('tools/repo/typecheck.mts', () => {
  it('builds the references once when two runs start together', async () => {
    const root = await repository();
    const runs = await Promise.all([typecheck(root, 'shop'), typecheck(root, 'shop'), typecheck(root, 'base')]);
    expect(runs.map((run) => run.code), runs.map((run) => run.out).join('\n')).toEqual([0, 0, 0]);
    const built = ['base', 'shop'].map((dir) => statSync(recordOf(root, dir)).mtimeMs);
    expect((await typecheck(root, 'shop')).out).toBe('typecheck: shop passes\n');
    expect(['base', 'shop'].map((dir) => statSync(recordOf(root, dir)).mtimeMs)).toEqual(built);
  });

  it('fails on a type error of the package and prints it', async () => {
    const root = await repository({ 'shop/src/index.mts': "export const total: number = 'two';\n" });
    const run = await typecheck(root, 'shop');
    expect(run.code).toBe(1);
    expect(run.out).toContain("src/index.mts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.");
    expect(run.out).toContain('typecheck: shop has type errors');
  });

  it('fails on a change of a reference that breaks the package', async () => {
    const root = await repository();
    expect((await typecheck(root, 'shop')).code).toBe(0);
    await writeFile(join(root, 'base', 'src', 'index.mts'), "export const price: string = 'one';\n");
    expect((await typecheck(root, 'base')).code).toBe(0);
    expect((await typecheck(root, 'shop')).out).toContain('error TS2362');
  });

  it('finds a type error in a changed file that is older than the last build', async () => {
    const root = await repository();
    expect((await typecheck(root, 'base')).code).toBe(0);
    await writeOld(root, 'base/src/index.mts', "export const price: number = 'one';\n");
    expect((await typecheck(root, 'base')).out).toContain('src/index.mts(1,14): error TS2322');
  });

  it('finds a type error in a new file that is older than the last build', async () => {
    const root = await repository();
    expect((await typecheck(root, 'base')).code).toBe(0);
    await writeOld(root, 'base/src/tax.mts', "export const tax: number = 'one';\n");
    expect((await typecheck(root, 'base')).out).toContain('src/tax.mts(1,14): error TS2322');
  });

  it('gives a package the new declarations of a reference whose change is older than the last build', async () => {
    const root = await repository();
    expect((await typecheck(root, 'shop')).code).toBe(0);
    await writeOld(root, 'base/src/index.mts', 'export const price: number = 1;\nexport const tax: number = 2;\n');
    await writeFile(join(root, 'shop/src/index.mts'), "import { price, tax } from '../../base/src/index.mts';\nexport const total: number = price * tax;\n");
    const run = await typecheck(root, 'shop');
    expect(run.code, run.out).toBe(0);
  });

  it('passes a package whose reference includes a file outside its folder', async () => {
    const root = await repository({
      'base/tsconfig.json': json({ extends: '../tsconfig.base.json', compilerOptions: { rootDir: '..' }, include: ['src/**/*.mts', '../presets/*.mts'] }),
      'presets/tax.mts': 'export const tax: number = 2;\n',
      'base/src/index.mts': "import { tax } from '../../presets/tax.mts';\nexport const price: number = tax;\n",
    });
    const run = await typecheck(root, 'shop');
    expect(run.code, run.out).toBe(0);
  });

  it('checks a package again after a change of its options that is older than the last build', async () => {
    const root = await repository({ 'base/src/index.mts': 'export function price(count) {\n  return count;\n}\n', 'base/tsconfig.json': json({ extends: '../tsconfig.base.json', compilerOptions: { noImplicitAny: false }, include: ['src/**/*.mts'] }) });
    expect((await typecheck(root, 'base')).code).toBe(0);
    await writeOld(root, 'base/tsconfig.json', FILES['base/tsconfig.json'] ?? '');
    expect((await typecheck(root, 'base')).out).toContain('error TS7006');
  });

  it('fails on a file that the step inputs leave out', async () => {
    // tests/ of a reference is no input, because no source may import it.
    const root = await repository({
      'base/tsconfig.json': json({ extends: '../tsconfig.base.json', include: ['src/**/*.mts', 'tests/**/*.mts'] }),
      'base/tests/unit/price.mts': 'export const price: number = 1;\n',
      'shop/src/index.mts': "export { price } from '../../base/tests/unit/price.mts';\n",
    });
    const run = await typecheck(root, 'shop');
    expect(run.code).toBe(1);
    expect(run.out).toContain('tsc read files that are no input of the step of shop');
    expect(run.out).toContain('  base/tests/unit/price.mts\n');
  });

  it('exits 2 for a folder that is no package', async () => {
    const run = await typecheck(await repository(), 'attic');
    expect(run).toEqual({ code: 2, out: 'typecheck: name one package folder of the root tsconfig.json, such as modules/kernel/ts, not attic\n' });
  });
});
