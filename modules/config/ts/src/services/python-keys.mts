// The keys that Python code declares with `config_key`, read through `uv run --no-sync python`
// from the project root. `lw config export` and `lw contract` merge them into the
// document.
import { resolve } from 'node:path';
import { type PythonRunner, uvPython } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { configSection } from '../config.mts';
import { type ConfigDocument, exportConfigDocument, isConfigDocument, mergeConfigDocuments } from './document.mts';
import type { ConfigRegistry } from './registry.mts';

/**
 * Reads `{ modules, paths }` on stdin, imports each module, and writes a config document with
 * every module-level `ConfigDocEntry`, list or tuple of them, and `ConfigRegistry`.
 */
export const PYTHON_KEYS_CODE = `import importlib, json, sys
from launchwright.config import ConfigDocEntry, ConfigRegistry
spec = json.load(sys.stdin)
sys.path[:0] = spec["paths"]
found = {}
def take(item, where):
    if not isinstance(item, ConfigDocEntry):
        return
    if found.get(item.key, item) is not item:
        sys.exit(f"config.registry.duplicate: config key {item.key} is declared twice ({where})")
    found[item.key] = item
for name in spec["modules"]:
    for value in vars(importlib.import_module(name)).values():
        if isinstance(value, ConfigRegistry):
            items = [*value.keys.values(), *value.families]
        elif isinstance(value, (list, tuple)):
            items = list(value)
        else:
            items = [value]
        for item in items:
            take(item, name)
entries = []
for e in sorted(found.values(), key=lambda e: e.key):
    row = {"key": e.key, "module": e.module, "scope": e.scope}
    if any(s != "tenant" for s in e.scopes):
        row["scopes"] = sorted(e.scopes)
    row["schema"] = e.schema
    if e.has_default:
        row["default"] = e.default
    row["summary"] = e.summary
    if e.restart:
        row["restart"] = True
    if e.parts:
        row["parts"] = {name: list(values) for name, values in e.parts.items()}
    if e.defaults:
        row["defaults"] = dict(e.defaults)
    if e.merge:
        row["merge"] = e.merge
    entries.append(row)
json.dump({"version": 1, "entries": entries}, sys.stdout)
`;

export interface PythonKeysOptions {
  /** The project root: `uv run` runs there. */
  cwd: string;
  /** The Python modules that declare keys, for example `acme.config`. */
  modules: readonly string[];
  /** Folders to put first on the Python import path, relative to `cwd`. */
  paths?: readonly string[];
  /** Runs the Python code. Default `uv run --no-sync python -I` in `cwd`. */
  python?: PythonRunner;
}

/** The document of the keys that the Python `modules` declare. Throws `config.python.*`. */
export async function pythonConfigDocument(opts: PythonKeysOptions): Promise<ConfigDocument> {
  const input = JSON.stringify({ modules: opts.modules, paths: (opts.paths ?? []).map((p) => resolve(opts.cwd, p)) });
  let text: string;
  try {
    text = await (opts.python ?? uvPython)(PYTHON_KEYS_CODE, input, opts.cwd);
  } catch (cause) {
    throw new LaunchwrightError('config.python.export', `Cannot read the Python config keys of ${opts.modules.join(', ')}.`, {
      cause,
      context: { key: 'config.pythonKeys' },
    });
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('config.python.output', 'The Python config key export did not print JSON.', { cause });
  }
  if (!isConfigDocument(doc)) throw new LaunchwrightError('config.python.output', 'The Python config key export did not print a config document of version 1.');
  return doc;
}

export interface ProjectDocumentOptions {
  cwd: string;
  /** The project config. Section `config` gives `pythonKeys` and `pythonPath`. */
  config?: Record<string, unknown> | undefined;
  python?: PythonRunner | undefined;
}

/**
 * The config document of a project: the TS registry, plus the keys of the Python modules that
 * `config.pythonKeys` names. Without `pythonKeys` no Python runs. A key in both throws
 * `config.registry.duplicate`.
 */
export async function projectConfigDocument(registry: ConfigRegistry, opts: ProjectDocumentOptions): Promise<ConfigDocument> {
  const ts = exportConfigDocument(registry);
  const section = configSection.safeParse(opts.config?.config ?? {});
  if (!section.success) {
    const issue = section.error.issues[0];
    throw new LaunchwrightError('config.section.invalid', `Config key config.${issue?.path.join('.') ?? ''} ${issue?.message ?? 'is invalid'}.`, { cause: section.error });
  }
  const { pythonKeys, pythonPath } = section.data;
  if (pythonKeys.length === 0) return ts;
  const py = await pythonConfigDocument({ cwd: opts.cwd, modules: pythonKeys, paths: pythonPath, ...(opts.python ? { python: opts.python } : {}) });
  return mergeConfigDocuments(ts, py);
}
