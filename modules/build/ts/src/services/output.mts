import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Rolldown } from 'vite';

/** The folder this environment really wrote to. `vite build --outDir` and per-environment folders change it. */
export function outputDir(root: string, out: Rolldown.NormalizedOutputOptions, fallback: string): string {
  return resolve(root, out.dir ?? fallback);
}

/** Every file under `dir` whose name ends with `suffix`, as absolute paths. Includes the copied public folder. */
export async function filesUnder(dir: string, suffix: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path, suffix)));
    else if (entry.name.endsWith(suffix)) found.push(path);
  }
  return found.sort();
}

/** True for an environment whose output goes to a browser. Server bundles have no document and no public folder. */
export function isBrowserEnvironment(name: string, consumer: string | undefined): boolean {
  return (consumer ?? (name === 'client' ? 'client' : 'server')) === 'client';
}
