import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '@launchwrighthq/kernel';
import { vi } from 'vitest';
import type { Io } from '../../src/commands/new.mts';

/** The framework version in the root `VERSION`. A release changes it before the gate runs. */
export const FRAMEWORK_VERSION = readVersionFile(fileURLToPath(new URL('../../..', import.meta.url)));

const fixtures = fileURLToPath(new URL('../../fixtures', import.meta.url));
const cliDir = fileURLToPath(new URL('../..', import.meta.url));
// The workspace packages that the CLI package lists: the root node_modules holds no hoisted package.
const workspacePackages = fileURLToPath(new URL('../../node_modules/@launchwrighthq', import.meta.url));

/** Captures what `lw` writes to stdout and stderr. Call `vi.restoreAllMocks()` after each test. */
export function capture(): { out: string[]; err: string[]; text: () => string } {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  });
  return { out, err, text: () => out.join('') + err.join('') };
}

/**
 * Keeps the lines of the commands that take an `Io`: pass `sink` as `main(args, { io: sink })`.
 * It spies on nothing, so a test that Vitest stopped and that still runs cannot write into it.
 */
export function recordIo(): { out: string[]; err: string[]; sink: Io } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, sink: { out: (line) => out.push(`${line}\n`), err: (line) => err.push(`${line}\n`) } };
}

/** A new empty folder in the OS temp folder, outside every git checkout. */
export async function temp(prefix = 'lw-cli-'): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

/**
 * A copy of `fixtures/modproject` in `cli/node_modules/.cache/<name>`, so it resolves the workspace
 * packages, with the extra `deps` in package.json and `config` as its config file.
 */
export async function fixtureCopy(name: string, deps: string[], config: string): Promise<string> {
  const copy = join(cliDir, 'node_modules', '.cache', name);
  await rm(copy, { recursive: true, force: true });
  await cp(join(fixtures, 'modproject'), copy, { recursive: true });
  const pkg = JSON.parse(await readFile(join(copy, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  for (const d of deps) pkg.dependencies[`@launchwrighthq/${d}`] = '0.1.0';
  await writeFile(join(copy, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  await writeFile(join(copy, 'launchwright.config.ts'), config);
  return copy;
}

/**
 * A new temp copy of `fixtures/modproject` for one test, so no test sees the files, the database or
 * the config import of another. `node_modules/@launchwrighthq` links each workspace package, and
 * the PGlite database lives in `.lw/pg` of the copy.
 */
export async function modproject(): Promise<string> {
  const root = await temp('lw-modproject-');
  await cp(join(fixtures, 'modproject'), root, { recursive: true, filter: (src) => basename(src) !== '.lw' });
  const scope = join(root, 'node_modules', '@launchwrighthq');
  await mkdir(scope, { recursive: true });
  for (const name of await readdir(workspacePackages)) await symlink(join(workspacePackages, name), join(scope, name));
  const configFile = join(root, 'launchwright.config.ts');
  const config = await readFile(configFile, 'utf8');
  // PGlite resolves a relative dataDir from the process folder, so the copy gives an absolute one.
  await writeFile(configFile, config.replace("db: { driver: 'pglite' }", `db: { driver: 'pglite', dataDir: ${JSON.stringify(join(root, '.lw', 'pg'))} }`));
  return root;
}
