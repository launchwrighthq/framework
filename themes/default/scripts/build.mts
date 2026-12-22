// Writes css/theme.css, css/kit.css and css/tailwind.css of this package, or with --check fails
// while they differ from a fresh build. It does what `lw theme build themes/default` does.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncThemeFiles } from '@launchwrighthq/ui/brand';
import { defaultTheme } from '../src/index.mts';

const dir = fileURLToPath(new URL('..', import.meta.url));
const check = process.argv.includes('--check');
const result = await syncThemeFiles(dir, defaultTheme, { check });
for (const path of result.written) process.stdout.write(`wrote ${join(dir, path)}\n`);
for (const stale of result.stale) process.stderr.write(`${join(dir, stale.path)}: ${stale.reason}; run pnpm --filter @launchwrighthq/theme-default build\n`);
process.exitCode = result.stale.length === 0 ? 0 : 1;
