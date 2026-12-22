// Writes the CSS file of each kit part next to its source, or with --check lists the stale ones.
// Run it with `pnpm --filter @launchwrighthq/ui kit-css [--check]` after a change to a part.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KIT_CSS_PARTS } from '../kit-css.mts';
import { kitCssFile } from './shared.mts';

/** The path of the CSS file of the part `name`. */
export function kitCssPath(name: string): string {
  return fileURLToPath(new URL(`./${name}.css`, import.meta.url));
}

/** Writes each stale part file, or with `check` only lists them. Returns the paths that differ from their part. */
export function syncKitCss(options: { check: boolean }): string[] {
  const stale: string[] = [];
  for (const part of KIT_CSS_PARTS) {
    const path = kitCssPath(part.name);
    const text = kitCssFile(part);
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
    stale.push(path);
    if (!options.check) writeFileSync(path, text);
  }
  return stale;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const stale = syncKitCss({ check });
  for (const path of stale) process.stdout.write(`${check ? 'stale' : 'wrote'} ${path}\n`);
  process.exitCode = check && stale.length > 0 ? 1 : 0;
}
