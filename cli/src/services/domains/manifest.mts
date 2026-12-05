// Reads each domain.toml: placement, keys and types, name clashes and unknown names.
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { messageOf } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { hostOf, type ProjectFiles } from './project-files.mts';
import { type DomainFinding, type DomainModule, MANIFEST } from './types.mts';

const KEYS = new Set(['name', 'summary', 'uses', 'tables', 'reads']);
const LISTS = ['uses', 'tables', 'reads'] as const;

export interface Manifests {
  modules: DomainModule[];
  findings: DomainFinding[];
}

interface Placed {
  file: string;
  dir: string;
  host: string;
  language: 'ts' | 'py';
}

/** The module folder shape of a host: `src/modules/<name>` for TS, `src/<pkg>/modules/<name>` for Python. */
function place(file: string, files: ProjectFiles): Placed | DomainFinding {
  const host = hostOf(file) as string;
  const dir = posix.dirname(file);
  const language = files.all.has(`${host}/pyproject.toml`) ? 'py' : 'ts';
  const parts = dir.slice(host.length + 1).split('/');
  const fits = language === 'ts' ? parts.length === 3 && parts[0] === 'src' && parts[1] === 'modules' : parts.length === 4 && parts[0] === 'src' && parts[2] === 'modules';
  if (fits) return { file, dir, host, language };
  const where = language === 'ts' ? `${host}/src/modules/<name>/` : `${host}/src/<package>/modules/<name>/`;
  return { file, rule: 'domain.manifest', message: `${MANIFEST} must sit in ${where}, the module folder of a ${language === 'ts' ? 'TS' : 'Python'} host` };
}

function entryOf(placed: Placed, files: ProjectFiles): string {
  if (placed.language === 'py') return `${placed.dir}/__init__.py`;
  return [`${placed.dir}/index.mts`, `${placed.dir}/index.ts`].find((f) => files.all.has(f)) ?? `${placed.dir}/index.mts`;
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/** The module of one parsed manifest, with a finding for each key that breaks the shape. */
function readManifest(placed: Placed, data: Record<string, unknown>, files: ProjectFiles, schema: Map<string, string>, findings: DomainFinding[]): DomainModule {
  const folder = posix.basename(placed.dir);
  const fail = (message: string): void => {
    findings.push({ file: placed.file, rule: 'domain.manifest', message });
  };
  for (const key of Object.keys(data)) if (!KEYS.has(key)) fail(`key ${key} is unknown; ${MANIFEST} takes ${[...KEYS].join(', ')}`);
  if (typeof data.name !== 'string') fail('name must be a string');
  else if (data.name !== folder) fail(`name ${data.name} differs from the folder name ${folder}`);
  if (data.summary !== undefined && typeof data.summary !== 'string') fail('summary must be a string');
  const lists: Record<(typeof LISTS)[number], string[]> = { uses: [], tables: [], reads: [] };
  for (const key of LISTS) {
    const value = data[key];
    if (value === undefined) continue;
    if (stringList(value)) lists[key] = value;
    else fail(`${key} must be a list of strings`);
  }
  const name = typeof data.name === 'string' ? data.name : folder;
  let tables = lists.tables;
  if (data.tables === undefined) tables = schema.has(name) ? [name] : [];
  else for (const t of tables) if (!schema.has(t)) findings.push({ file: placed.file, rule: 'domain.unknown', target: t, message: `tables names ${t}, which is no schema file of packages/db/src/schema/` });
  return { name, dir: placed.dir, host: placed.host, language: placed.language, entry: entryOf(placed, files), uses: lists.uses, tables: tables.filter((t) => schema.has(t)), reads: lists.reads };
}

/** The TOML table of a manifest, or the parser message when the text is not TOML. */
async function parseManifest(root: string, file: string): Promise<Record<string, unknown> | string> {
  const text = await readFile(join(root, file), 'utf8');
  try {
    return parse(text) as Record<string, unknown>;
  } catch (cause) {
    return `${MANIFEST} is not valid TOML: ${messageOf(cause).split('\n')[0]}`;
  }
}

/** Every domain module of the project and the findings of its manifest. */
export async function readManifests(root: string, files: ProjectFiles, schema: Map<string, string>): Promise<Manifests> {
  const modules: DomainModule[] = [];
  const findings: DomainFinding[] = [];
  for (const file of [...files.all].filter((f) => f.endsWith(`/${MANIFEST}`))) {
    const placed = place(file, files);
    if ('rule' in placed) {
      findings.push(placed);
      continue;
    }
    const data = await parseManifest(root, file);
    if (typeof data === 'string') findings.push({ file, rule: 'domain.manifest', message: data });
    else modules.push(readManifest(placed, data, files, schema, findings));
  }
  findings.push(...nameClashes(modules), ...unknownNames(modules));
  return { modules, findings };
}

function nameClashes(modules: DomainModule[]): DomainFinding[] {
  const first = new Map<string, DomainModule>();
  const out: DomainFinding[] = [];
  for (const m of modules) {
    const other = first.get(m.name);
    if (other === undefined) first.set(m.name, m);
    else out.push({ file: `${m.dir}/${MANIFEST}`, rule: 'domain.name.clash', target: m.name, message: `module name ${m.name} is in ${other.dir}/ and in ${m.dir}/; a module name is unique in the project` });
  }
  return out;
}

/** The module of each name: the first one when two modules clash. */
export function byName(modules: DomainModule[]): Map<string, DomainModule> {
  const out = new Map<string, DomainModule>();
  for (const m of modules) if (!out.has(m.name)) out.set(m.name, m);
  return out;
}

function unknownNames(modules: DomainModule[]): DomainFinding[] {
  const names = byName(modules);
  const out: DomainFinding[] = [];
  for (const m of modules) {
    const file = `${m.dir}/${MANIFEST}`;
    for (const use of m.uses) {
      const target = names.get(use);
      if (target === undefined) out.push({ file, rule: 'domain.unknown', target: use, message: `uses names ${use}, which is no domain module` });
      else if (target.language !== m.language) {
        out.push({ file, rule: 'domain.unknown', target: use, message: `uses names ${use}, a ${target.language} module that a ${m.language} module cannot import; use a job contract or a registered event` });
      }
    }
    for (const read of m.reads) if (!names.has(read)) out.push({ file, rule: 'domain.unknown', target: read, message: `reads names ${read}, which is no domain module` });
  }
  return out;
}
