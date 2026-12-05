// The files that the domain rules read: every file of each host under apps/* and packages/*.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDir } from '../../files.mts';

const SKIP = new Set(['node_modules', 'dist', '.venv']);
const TS_CODE = /\.(?:mts|cts|ts|tsx|mjs|cjs|js|jsx)$/;
const DECLARATION = /\.d\.[mc]?ts$/;

export interface ProjectFiles {
  /** The host folders, such as `apps/api` and `packages/db`. */
  hosts: string[];
  /** Every file of every host, project-relative with `/` separators. */
  all: Set<string>;
  ts: string[];
  py: string[];
}

async function walk(root: string, rel: string, out: string[]): Promise<void> {
  for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) await walk(root, path, out);
    else if (entry.isFile()) out.push(path);
  }
}

/** The folders of `apps/*` and `packages/*`, sorted. */
async function listHosts(root: string): Promise<string[]> {
  const hosts: string[] = [];
  for (const group of ['apps', 'packages']) {
    if (!(await isDir(join(root, group)))) continue;
    for (const entry of await readdir(join(root, group), { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) hosts.push(`${group}/${entry.name}`);
    }
  }
  return hosts.sort();
}

export async function readProjectFiles(root: string): Promise<ProjectFiles> {
  const hosts = await listHosts(root);
  const files: string[] = [];
  for (const host of hosts) await walk(root, host, files);
  files.sort();
  return {
    hosts,
    all: new Set(files),
    ts: files.filter((f) => TS_CODE.test(f) && !DECLARATION.test(f)),
    py: files.filter((f) => f.endsWith('.py')),
  };
}

/** The host folder of a project-relative file, or undefined outside every host. */
export function hostOf(file: string): string | undefined {
  const [group, name] = file.split('/');
  return (group === 'apps' || group === 'packages') && name !== undefined ? `${group}/${name}` : undefined;
}

export function within(file: string, dir: string): boolean {
  return file === dir || file.startsWith(`${dir}/`);
}

export function stripExtension(file: string): string {
  return file.replace(/\.[^./]+$/, '');
}
