import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readVersionFile } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { themeCommand } from '../../../src/commands/theme.command.mts';
import { defineTheme, themeCss } from '../../../src/services/theme-entry.mts';

const UI_PACKAGE = join(import.meta.dirname, '../../..');
const REPO_ROOT = join(import.meta.dirname, '../../../../../..');
const BRAND_PACKAGE = join(import.meta.dirname, '../../../../../brand/ts');
const FONT = join(import.meta.dirname, '../../../../fixtures/fonts/NotoSans-Subset.ttf');

async function run(args: string[], cwd: string): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await themeCommand.run(args, { cwd, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}

/**
 * A project folder where a theme package resolves @launchwrighthq/ui to this module. The project
 * also has the brand module, which `lw theme brand` calls.
 */
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-theme-'));
  mkdirSync(join(dir, 'node_modules/@launchwrighthq'), { recursive: true });
  symlinkSync(UI_PACKAGE, join(dir, 'node_modules/@launchwrighthq/ui'), 'dir');
  symlinkSync(BRAND_PACKAGE, join(dir, 'node_modules/@launchwrighthq/brand'), 'dir');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'project', private: true, type: 'module' }));
  return dir;
}

describe('lw theme', () => {
  it('is a command spec with a name and a summary', () => {
    expect(themeCommand.name).toBe('theme');
    expect(themeCommand.summary.length).toBeGreaterThan(0);
  });

  it('new: writes a theme package whose CSS is already built', async () => {
    const dir = project();
    const { code, out } = await run(['new', 'ocean-blue', '--seed', '#0277BD', '--variant', 'Content'], dir);
    expect(code).toBe(0);
    const pkgDir = join(dir, 'themes/ocean-blue');
    expect(out).toEqual(['package.json', 'src/index.mts', 'README.md', 'css/theme.css', 'css/kit.css', 'css/tailwind.css'].map((p) => `wrote ${join(pkgDir, p)}`));
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as Record<string, any>;
    expect(pkg.name).toBe('theme-ocean-blue');
    expect(pkg.exports['.']).toBe('./src/index.mts');
    expect(pkg.dependencies['@launchwrighthq/ui']).toBe(`^${readVersionFile(REPO_ROOT)}`);
    const index = readFileSync(join(pkgDir, 'src/index.mts'), 'utf8');
    expect(index).toContain("export const oceanBlueTheme = defineTheme({ name: 'ocean-blue', seed: '#0277bd', variant: 'Content' });");
    expect(index).toContain('export const oceanBlueThemeProvider = themeProvider(oceanBlueTheme);');
    const fresh = themeCss(defineTheme({ name: 'ocean-blue', seed: '#0277bd', variant: 'Content' }));
    expect(readFileSync(join(pkgDir, 'css/theme.css'), 'utf8')).toBe(fresh.css);
    expect(readFileSync(join(pkgDir, 'css/kit.css'), 'utf8')).toBe(fresh.kit);
    expect(pkg.exports['./kit.css']).toBe('./css/kit.css');

    expect(await run(['build', 'themes/ocean-blue', '--check'], dir)).toEqual({ code: 0, out: [], err: [] });
  });

  it('build: --check names a stale file and exits 1; build rewrites it', async () => {
    const dir = project();
    await run(['new', 'stale', '--dir', 'pkg'], dir);
    appendFileSync(join(dir, 'pkg/css/tailwind.css'), '/* edited */\n');
    const pkgDir = join(dir, 'pkg');
    expect(await run(['build', '--check'], pkgDir)).toEqual({
      code: 1,
      out: [`${join(pkgDir, 'css/tailwind.css')}: differs; run lw theme build`],
      err: [],
    });
    expect((await run(['build'], pkgDir)).out).toEqual(['css/theme.css', 'css/kit.css', 'css/tailwind.css'].map((p) => `wrote ${join(pkgDir, p)}`));
    expect((await run(['build', '--check'], pkgDir)).code).toBe(0);
  });

  it('build: writes the aliases of theme.json, and --check sees a change of them', async () => {
    const dir = project();
    await run(['new', 'acme', '--dir', 'pkg'], dir);
    const pkgDir = join(dir, 'pkg');
    writeFileSync(join(pkgDir, 'theme.json'), JSON.stringify({ aliases: { '--bg': '--lw-color-surface' } }));
    expect((await run(['build', '--check'], pkgDir)).out).toEqual([`${join(pkgDir, 'css/theme.css')}: differs; run lw theme build`]);
    expect((await run(['build'], pkgDir)).code).toBe(0);
    expect(readFileSync(join(pkgDir, 'css/theme.css'), 'utf8')).toContain('  --bg: var(--lw-color-surface);');
    writeFileSync(join(pkgDir, 'theme.json'), '{ "aliases": [] }');
    expect(await run(['build'], pkgDir)).toMatchObject({ code: 1, err: [expect.stringContaining('theme.json must hold an object whose "aliases"')] });
  });

  it('brand: an alias of the brand module that writes the brand files of the theme, and --check passes after', async () => {
    const dir = project();
    await run(['new', 'acme', '--dir', 'acme'], dir);
    const { code, out } = await run(['brand', 'acme', '--text', 'Acme', '--font', FONT], dir);
    expect(code).toBe(0);
    expect(out).toHaveLength(11);
    expect(out[0]).toBe(`wrote ${join(dir, 'acme/brand/wordmark.svg')}`);
    expect(await run(['brand', 'acme', '--text', 'Acme', '--font', FONT, '--check'], dir)).toEqual({ code: 0, out: [], err: [] });
    const check = await run(['brand', 'acme', '--text', 'Acme Co', '--font', FONT, '--check'], dir);
    expect(check.code).toBe(1);
    expect(check.out).toContain(`${join(dir, 'acme/brand/wordmark.svg')}: differs; run lw theme brand`);
  });

  it('reports a framework error as one line and exits 1', async () => {
    const dir = project();
    expect(await run(['new', 'Bad Name'], dir)).toMatchObject({ code: 1, err: [expect.stringMatching(/^lw theme new: theme name "Bad Name"/)] });
    expect((await run(['new', 'x', '--variant', 'Pastel'], dir)).err[0]).toMatch(/variant "Pastel" is not one of/);
    expect((await run(['build', 'nowhere'], dir)).err[0]).toMatch(/^lw theme build: cannot read .*nowhere\/package\.json/);
    await run(['new', 'acme', '--dir', 'acme'], dir);
    expect((await run(['brand', 'acme', '--text', 'Acme', '--font', 'missing.ttf'], dir)).err[0]).toMatch(/cannot read the font/);
  });

  it('build: refuses a package that exports no theme', async () => {
    const dir = project();
    mkdirSync(join(dir, 'empty/src'), { recursive: true });
    writeFileSync(join(dir, 'empty/package.json'), JSON.stringify({ name: 'empty', type: 'module', exports: { '.': './src/index.mts' } }));
    writeFileSync(join(dir, 'empty/src/index.mts'), 'export const answer = 42;\n');
    expect((await run(['build', 'empty'], dir)).err[0]).toMatch(/must export one theme from defineTheme\(\).*it exports 0$/);
  });

  it('new: refuses a folder that is not empty', async () => {
    const dir = project();
    mkdirSync(join(dir, 'themes/taken'), { recursive: true });
    writeFileSync(join(dir, 'themes/taken/keep'), '');
    const { code, err } = await run(['new', 'taken'], dir);
    expect(code).toBe(1);
    expect(err).toEqual([`${join(dir, 'themes/taken')} exists and is not empty; pick another --dir`]);
  });

  it('prints the usage and exits 2 for an unknown subcommand, a missing argument or an unknown flag', async () => {
    const dir = project();
    for (const args of [['paint'], [], ['new'], ['brand', '--text', 'x'], ['build', '--force']]) {
      const { code, err } = await run(args, dir);
      expect({ args, code }).toEqual({ args, code: 2 });
      expect(err.some((line) => line.startsWith('usage: lw theme new'))).toBe(true);
    }
  });
});
