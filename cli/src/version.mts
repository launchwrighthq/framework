// The version of this CLI. It is read at run time from the package.json of the package that holds
// this file, not bundled, so a package packed with another version reports that version.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from './registry.mts';

let cached: string | undefined;

/** The `version` of the nearest `package.json` named `@launchwrighthq/cli` above this file. */
export function cliVersion(): string {
  if (cached !== undefined) return cached;
  const start = dirname(fileURLToPath(import.meta.url));
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    let pkg: { name?: unknown; version?: unknown } | undefined;
    try {
      pkg = JSON.parse(readFileSync(file, 'utf8')) as typeof pkg;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
    }
    if (pkg?.name === '@launchwrighthq/cli' && typeof pkg.version === 'string') return (cached = pkg.version);
    if (dirname(dir) === dir) throw new CliError(`no package.json of @launchwrighthq/cli above ${start}`, { exitCode: 1 });
  }
}
