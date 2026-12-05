// The brand files of a theme package: `lw theme brand`, which the `ui` module keeps as an alias
// of this function. The wordmark is outlined from a font,
// the mark is the first letter on a tile, and the colours are the theme's roles.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs } from '@launchwrighthq/kernel/args';
import { loadThemePackage } from '@launchwrighthq/ui/brand';
import { brandOutputs, type BrandOutput } from './monogram.mts';

/** The result of a write or a check: the paths written, and the paths that differ (with the reason). */
export interface SyncResult {
  written: string[];
  stale: Array<{ path: string; reason: string }>;
}

/** Writes the outputs into `dir`, or with `check` lists the ones that differ, byte for byte. */
export async function syncBrandFiles(dir: string, outputs: BrandOutput[], opts: { check?: boolean } = {}): Promise<SyncResult> {
  const result: SyncResult = { written: [], stale: [] };
  for (const output of outputs) {
    const path = join(dir, output.path);
    const bytes = 'text' in output ? Buffer.from(output.text) : output.render();
    if (opts.check) {
      if (!existsSync(path)) result.stale.push({ path: output.path, reason: 'missing' });
      else if (!(await readFile(path)).equals(bytes)) result.stale.push({ path: output.path, reason: 'differs' });
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    result.written.push(output.path);
  }
  return result;
}

export interface ThemeBrandOptions {
  cwd: string;
  out: (line: string) => void;
}

/**
 * `lw theme brand [DIR] --text TEXT --font FILE [--out OUT] [--check]`. Returns the exit code, or
 * null for a usage error. Throws LaunchwrightError `brand.font` when the font cannot be read.
 */
export async function runThemeBrand(args: string[], opts: ThemeBrandOptions): Promise<number | null> {
  const { values, switches, positionals } = parseCommandArgs({ values: ['text', 'font', 'out'], switches: ['check'] }, args);
  if (positionals.length > 1 || values.text === undefined || values.font === undefined) return null;
  const dir = resolve(opts.cwd, positionals[0] ?? '.');
  const out = resolve(dir, values.out ?? 'brand');
  const fontPath = resolve(opts.cwd, values.font);
  let font: Uint8Array;
  try {
    font = await readFile(fontPath);
  } catch (cause) {
    throw new LaunchwrightError('brand.font', `cannot read the font ${fontPath}`, { cause });
  }
  const theme = await loadThemePackage(dir);
  const check = switches.has('check');
  const result = await syncBrandFiles(out, brandOutputs({ theme, text: values.text, font }), { check });
  if (check) {
    for (const s of result.stale) opts.out(`${join(out, s.path)}: ${s.reason}; run lw theme brand`);
    return result.stale.length === 0 ? 0 : 1;
  }
  for (const path of result.written) opts.out(`wrote ${join(out, path)}`);
  return 0;
}
