// The module manifests that `lw harness sync` gives the agent-harness installer. Each module
// `harness.toml` (or a `[contributes] harness` skill list in `module.toml`) is copied to a stage
// folder with the files it names. Rule text and skill Markdown get their `{{lw:<key>}}` values
// there, so the installer copies plain files.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import type { HarnessConfig } from '../config.mts';

/** A module folder that may hold a `harness.toml`. */
export interface ModuleSource {
  name: string;
  dir: string;
}

/** `{{lw:<key>}}` or `{{lw:<section>.<key>}}`. A dotted key names a nested value: `testing.timeouts.vitest.test`. */
export const PLACEHOLDER = /\{\{lw:([A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)*)\}\}/g;

/** The harness keys that a placeholder may name without the `harness.` prefix. */
const PLAIN_KEYS = ['adapterDir', 'baseBranch', 'gateCommand', 'landCommand', 'envCommand', 'memoryIndex'] as const;

/**
 * Gives one config section of the project, parsed with the config schema of its module, so the
 * defaults of the module are in it. Undefined when the project has no such section.
 */
export type SectionLoader = (name: string) => Promise<unknown>;

/** The value of a placeholder key, or undefined when the config has none. */
export type TemplateValues = (key: string) => unknown;

function invalid(file: string, problem: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('harness.manifest.invalid', `${file}: ${problem}`, { cause, context: { file } });
}

/** The values of the placeholders: a plain harness key, or a dotted key into `harness` or a section of `sections`. */
export function templateValues(config: HarnessConfig, sections: Record<string, unknown> = {}): TemplateValues {
  const all: Record<string, unknown> = { ...sections, harness: config };
  return (key) => {
    const parts = key.split('.');
    if (parts.length === 1) return (PLAIN_KEYS as readonly string[]).includes(key) ? config[key as (typeof PLAIN_KEYS)[number]] : undefined;
    let at: unknown = all;
    for (const part of parts) {
      if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, part)) return undefined;
      at = (at as Record<string, unknown>)[part];
    }
    return at;
  };
}

/** The config section of each dotted placeholder in `text`, in text order. A plain harness key names none. */
export function placeholderSections(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => (m[1] as string).split('.')).flatMap((parts) => (parts.length > 1 ? [parts[0] as string] : []));
}

/** `text` with each placeholder replaced by its value. A value is a string, a number or a boolean. */
export function fillPlaceholders(text: string, values: TemplateValues, source: string): string {
  return text.replace(PLACEHOLDER, (whole, key: string) => {
    const value = values(key);
    if (value === undefined || value === null) {
      throw new LaunchwrightError('harness.template', `${source} uses ${whole}, which is not a config value`, { context: { source, key } });
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new LaunchwrightError('harness.template', `${source} uses ${whole}, which is a list or an object; name one text value in it`, { context: { source, key } });
    }
    return String(value);
  });
}

/** One module manifest: its text, the files it names and which of them get placeholder values. */
export interface ModuleManifest {
  module: string;
  dir: string;
  file: string;
  text: string;
  /** The files to copy, relative to `dir`. */
  files: string[];
  /** The files of `files` that get placeholder values: rule text and skill Markdown. */
  templates: Set<string>;
}

function walk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc') || entry.name.startsWith('.')) continue;
    const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(dir, path));
    else out.push(path);
  }
  return out;
}

const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : typeof value === 'string' ? [value] : []);

/** The manifest text of a module: its `harness.toml`, else a manifest of the skill list in `module.toml`, else null. */
function manifestText(module: string, dir: string): { file: string; text: string } | null {
  const file = join(dir, 'harness.toml');
  if (existsSync(file)) return { file, text: readFileSync(file, 'utf8') };
  const tomlFile = join(dir, 'module.toml');
  if (!existsSync(tomlFile)) return null;
  let data: { contributes?: { harness?: unknown } };
  try {
    data = parse(readFileSync(tomlFile, 'utf8')) as typeof data;
  } catch (cause) {
    throw invalid(tomlFile, 'not valid TOML', cause);
  }
  const items = data.contributes?.harness;
  if (!Array.isArray(items)) return null;
  const text = items
    .map((item) => {
      if (typeof item !== 'string' || !/^skills\/lw-[a-z0-9-]+$/.test(item)) {
        throw invalid(tomlFile, `contributes.harness item ${String(item)} of module ${module} is not skills/lw-<name>; add a harness.toml`);
      }
      return `[[skill]]\nid = "${item.slice('skills/'.length)}"\ndir = "harness/${item}"\n`;
    })
    .join('\n');
  return { file: tomlFile, text };
}

/** Reads the manifest of one module, or null when the module has none. */
export function readModuleManifest(module: string, dir: string): ModuleManifest | null {
  const found = manifestText(module, dir);
  if (found === null) return null;
  let data: Record<string, unknown>;
  try {
    data = parse(found.text);
  } catch (cause) {
    throw invalid(found.file, 'not valid TOML', cause);
  }
  const files = new Set<string>();
  const templates = new Set<string>();
  const add = (path: string, template = false): void => {
    if (isAbsolute(path) || normalize(path).startsWith('..')) throw invalid(found.file, `${path} must stay inside the module folder`);
    if (!existsSync(join(dir, path))) throw invalid(found.file, `${path} does not exist`);
    files.add(path);
    if (template) templates.add(path);
  };
  for (const hook of list(data.hook)) for (const path of [...strings(hook.script), ...strings(hook.files)]) add(path);
  for (const tool of list(data.tool)) for (const path of strings(tool.files)) add(path);
  for (const rule of list(data.rule)) for (const path of strings(rule.file)) add(path, true);
  for (const githook of list(data.githook)) for (const path of [...strings(githook.script), ...strings(githook.files)]) add(path);
  for (const skill of list(data.skill)) {
    for (const folder of strings(skill.dir)) {
      add(`${folder}/SKILL.md`, true);
      for (const path of walk(join(dir, folder))) add(`${folder}/${path}`, path.endsWith('.md'));
    }
  }
  return { module, dir, file: found.file, text: found.text, files: [...files], templates };
}

/** The manifests of `modules`, sorted by module name. A module without one is left out. */
export function readModuleManifests(modules: ModuleSource[]): ModuleManifest[] {
  return modules
    .map((m) => readModuleManifest(m.name, m.dir))
    .filter((m): m is ModuleManifest => m !== null)
    .sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0));
}

/** The config sections that the placeholders of the template files name, sorted, `harness` left out. */
export function templateSections(manifests: ModuleManifest[]): string[] {
  const names = new Set<string>();
  for (const m of manifests) {
    for (const path of m.templates) for (const name of placeholderSections(readFileSync(join(m.dir, path), 'utf8'))) if (name !== 'harness') names.add(name);
  }
  return [...names].sort();
}

/**
 * Writes `<stage>/<module>/harness.toml` and the files it names, with placeholder values in the
 * template files. Returns the path of the staged manifest. The installer names it after its folder.
 */
export function stageManifest(m: ModuleManifest, values: TemplateValues, stage: string): string {
  const root = join(stage, m.module);
  for (const path of m.files) {
    const source = join(m.dir, path);
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    if (m.templates.has(path)) {
      writeFileSync(target, fillPlaceholders(readFileSync(source, 'utf8'), values, source));
      chmodSync(target, statSync(source).mode & 0o777);
    } else {
      copyFileSync(source, target);
    }
  }
  const manifest = join(root, 'harness.toml');
  writeFileSync(manifest, m.text);
  return manifest;
}
