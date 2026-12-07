// Reads a framework module folder for the docs generator.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';

export interface EnvKey {
  name: string;
  type: string;
  required: boolean;
  secret: boolean;
  apps: string[];
  summary: string;
}

export interface ModuleSource {
  name: string;
  dir: string;
  /** The npm package of the TS side when `module.toml` names one; else `@launchwrighthq/<name>`. */
  package?: string;
  summary: string;
  role: string;
  requires: string[];
  optional: string[];
  languages: ('ts' | 'py')[];
  tables: string[];
  commands: string[];
  env: EnvKey[];
  readme: string;
  configFile: string | null;
}

type Table = Record<string, unknown>;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function readToml(file: string): Table {
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('docs.sources', `docs.sources: cannot read ${file}`, { cause });
  }
}

function readEnvKeys(file: string): EnvKey[] {
  if (!existsSync(file)) return [];
  const keys = (readToml(file).keys ?? {}) as Record<string, Table>;
  return Object.entries(keys).map(([name, entry]) => ({
    name,
    type: String(entry.type ?? 'string'),
    required: entry.required === true,
    secret: entry.secret === true,
    apps: strings(entry.apps),
    summary: String(entry.summary ?? ''),
  }));
}

export function listModules(root: string): string[] {
  return readdirSync(join(root, 'modules'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export async function readModule(root: string, name: string): Promise<ModuleSource> {
  const dir = join(root, 'modules', name);
  const manifest = readToml(join(dir, 'module.toml'));
  const contributes = (manifest.contributes ?? {}) as Table;
  const config = join(dir, 'ts', 'src', 'config.mts');
  return {
    name,
    dir,
    ...(typeof manifest.package === 'string' ? { package: manifest.package } : {}),
    summary: String(manifest.summary ?? ''),
    role: String(manifest.role ?? ''),
    requires: strings(manifest.requires),
    optional: strings(manifest.optional),
    languages: strings(manifest.languages).filter((l): l is 'ts' | 'py' => l === 'ts' || l === 'py'),
    tables: strings(contributes.tables),
    commands: strings(contributes.commands),
    env: readEnvKeys(join(dir, 'env.toml')),
    readme: readFileSync(join(dir, 'README.md'), 'utf8'),
    configFile: existsSync(config) ? config : null,
  };
}
