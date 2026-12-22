// Writes the CSS file of each console part, or with --check lists the stale ones. Run it with
// `pnpm --filter @launchwrighthq/console console-css [--check]` after a change to a part.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CONSOLE_LAYER, KIT_LAYER, layeredCss } from '@launchwrighthq/ui';
import type { ConsoleCssPart } from '../css.mts';

/** The path of the CSS file of the part `name`. */
export function consoleCssPath(name: string): string {
  return fileURLToPath(new URL(`./${name}.css`, import.meta.url));
}

/** The text of the CSS file of `part`: its rules in the console layer, after those of the kit layer. */
export function consoleCssFile(part: ConsoleCssPart): string {
  const kit = part.kit === undefined ? '' : layeredCss(KIT_LAYER, part.kit.trimStart());
  return `/* GENERATED from ${part.name}-css.mts by pnpm --filter @launchwrighthq/console console-css. Do not edit. */\n${kit}${layeredCss(CONSOLE_LAYER, part.css.trimStart())}`;
}

/** Writes each stale file of `parts`, or with `check` only lists them. Returns the paths that differ. */
export function syncConsoleCss(parts: readonly ConsoleCssPart[], options: { check: boolean }): string[] {
  const stale: string[] = [];
  for (const part of parts) {
    const path = consoleCssPath(part.name);
    const text = consoleCssFile(part);
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
    stale.push(path);
    if (!options.check) writeFileSync(path, text);
  }
  return stale;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // A part reads values of the kit, whose modules import CSS files. Node has no loader for those.
  registerHooks({
    load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)),
  });
  const { CONSOLE_CSS_PARTS } = await import('../css.mts');
  const check = process.argv.includes('--check');
  const stale = syncConsoleCss(CONSOLE_CSS_PARTS, { check });
  for (const path of stale) process.stdout.write(`${check ? 'stale' : 'wrote'} ${path}\n`);
  process.exitCode = check && stale.length > 0 ? 1 : 0;
}
