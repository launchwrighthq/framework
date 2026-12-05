// Finds the domain modules of a project: a `domain.toml` in a folder under `apps/<x>/` or
// `packages/<x>/`. The project check owns the full parser. The table renderer only asks whether one exists.
import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The manifest file of a domain module. */
export const DOMAIN_MANIFEST = 'domain.toml';

/** The folders that hold hosts of domain modules. */
const HOST_ROOTS = ['apps', 'packages'];

/** Folders that never hold a domain module. Dot folders are skipped too. */
const SKIPPED = new Set(['node_modules', 'dist', '.venv']);

async function entriesOf(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    throw new LaunchwrightError('db.domain.read', `Cannot read ${dir}.`, { cause, context: { dir } });
  }
}

function walked(entry: Dirent): boolean {
  return entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name);
}

async function holdsManifest(dir: string): Promise<boolean> {
  const entries = await entriesOf(dir);
  if (entries.some((e) => e.isFile() && e.name === DOMAIN_MANIFEST)) return true;
  for (const entry of entries) {
    if (walked(entry) && (await holdsManifest(join(dir, entry.name)))) return true;
  }
  return false;
}

/** True when a folder under `apps/<x>/` or `packages/<x>/` of `root` holds a `domain.toml`. */
export async function hasDomainModules(root: string): Promise<boolean> {
  for (const hostRoot of HOST_ROOTS) {
    for (const host of await entriesOf(join(root, hostRoot))) {
      if (walked(host) && (await holdsManifest(join(root, hostRoot, host.name)))) return true;
    }
  }
  return false;
}
