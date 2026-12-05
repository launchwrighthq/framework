// The parts of a project `pyproject.toml` that `lw` reads: the `launchwright-<m>` requirements and
// their `[tool.uv.sources]` entries.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, TomlError } from 'smol-toml';
import { isFile } from '../files.mts';
import { CliError } from '../registry.mts';

export interface Pyproject {
  project?: { dependencies?: unknown; 'optional-dependencies'?: unknown };
  'dependency-groups'?: unknown;
  tool?: { uv?: { sources?: Record<string, unknown> } };
}

/** The parsed `<root>/pyproject.toml`, or null when it is missing. Throws CliError for bad TOML. */
export async function readPyproject(root: string): Promise<Pyproject | null> {
  const file = join(root, 'pyproject.toml');
  if (!(await isFile(file))) return null;
  try {
    return parse(await readFile(file, 'utf8')) as Pyproject;
  } catch (cause) {
    if (cause instanceof TomlError) throw new CliError(`${file} is not valid TOML: ${cause.message.split('\n')[0]}`, { cause });
    throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
  }
}

/** Every string in `value`, an array or a table at any depth. */
export function tomlStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(tomlStrings);
  return [];
}

/**
 * The module of each `launchwright-<m>` requirement (`project.dependencies`, optional dependencies,
 * dependency groups): `launchwright-gpu-image>=0.1` gives `gpu-image`.
 */
export function requiredModules(data: Pyproject): Set<string> {
  const reqs = [...tomlStrings(data.project?.dependencies), ...tomlStrings(data.project?.['optional-dependencies']), ...tomlStrings(data['dependency-groups'])];
  const out = new Set<string>();
  for (const r of reqs) {
    const m = /^launchwright-([a-z0-9-]+)/.exec(r.trim());
    if (m?.[1]) out.add(m[1]);
  }
  return out;
}
