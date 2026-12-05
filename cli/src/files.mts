// File helpers of the project commands. A missing path is a normal answer; any other error throws.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { messageOf } from '@launchwrighthq/kernel';
import { pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { parse } from 'smol-toml';
import { CliError } from './registry.mts';

export async function isDir(path: string): Promise<boolean> {
  return (await pathKind(path)) === 'dir';
}

export async function isFile(path: string): Promise<boolean> {
  return (await pathKind(path)) === 'file';
}

/** The text of a file that must exist. A missing file throws CliError. */
export async function requireText(path: string): Promise<string> {
  const text = await readTextOrNull(path);
  if (text === null) throw new CliError(`cannot read ${path}: the file does not exist`, { exitCode: 1 });
  return text;
}

/** The JSON object of a file that must exist. Text that is not JSON throws CliError. */
export async function parseJsonFile(path: string): Promise<Record<string, unknown>> {
  const text = await requireText(path);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch (cause) {
    throw new CliError(`${path} is not valid JSON`, { cause, exitCode: 1 });
  }
}

/** The TOML table of a file that must exist. Text that is not TOML throws CliError with the first line of the parser message. */
export async function parseTomlFile(path: string): Promise<Record<string, unknown>> {
  const text = await requireText(path);
  try {
    return parse(text) as Record<string, unknown>;
  } catch (cause) {
    throw new CliError(`${path} is not valid TOML: ${messageOf(cause).split('\n')[0]}`, { cause, exitCode: 1 });
  }
}

/** Folders that a project walk never enters. */
export const SKIP_DIRS = new Set(['node_modules', '.git', '.lw', 'dist', '.venv', '.turbo', 'coverage']);

/**
 * Every file under `dir`, as paths relative to `dir` with `/` separators, sorted. Folders in
 * `SKIP_DIRS` are left out. Dot files are kept, so stub folders such as `.github/` copy.
 */
export async function walkFiles(dir: string, skip: Set<string> = SKIP_DIRS): Promise<string[]> {
  const out: string[] = [];
  const visit = async (rel: string): Promise<void> => {
    const entries = await readdir(join(dir, rel), { withFileTypes: true });
    for (const entry of entries) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) await visit(path);
      } else {
        out.push(path);
      }
    }
  };
  if (await isDir(dir)) await visit('');
  return out.sort();
}
