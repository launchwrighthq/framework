// The prompt folder as the console shows it: each file with its kind, its version and the prompt
// hash of each call that reads it, and the versions of one file with the hash each version gives.
import { posix } from 'node:path';
import { PROMPT, PromptError, type PromptLibrary, SCHEMA, TABLE } from './prompts.mts';

/** One version of a prompt file override. `@launchwrighthq/llm/store` keeps them in `llm_prompts`. */
export interface PromptOverride {
  path: string;
  version: number;
  body: string;
  createdAt: Date;
}

export type PromptFileKind = 'call' | 'fragment' | 'table' | 'schema' | 'other';

export interface PromptFileView {
  path: string;
  kind: PromptFileKind;
  /** The call name (`chat/reply`) of a call file, else null. */
  name: string | null;
  /** The prompt hash of a call file, null for another kind or a call with faults. */
  hash: string | null;
  /** The calls whose hash covers this file, sorted. */
  usedBy: string[];
  /** The version in force: 0 is the file on disk, 1 and up are override rows. */
  version: number;
  onDisk: boolean;
  faults: string[];
}

export interface PromptVersionView {
  /** 0 is the file on disk. */
  version: number;
  createdAt: Date | null;
  body: string;
  /** The prompt hash of each call that reads the file, with this version in place. */
  hashes: Record<string, string>;
  /** True for the version in force. */
  current: boolean;
  faults: string[];
}

export function kindOf(path: string): PromptFileKind {
  if (path.endsWith(PROMPT)) return posix.basename(path).startsWith('_') ? 'fragment' : 'call';
  if (path.endsWith(TABLE)) return 'table';
  if (path.endsWith(SCHEMA)) return 'schema';
  return 'other';
}

interface Loaded {
  hashes: Map<string, string>;
  /** File path to the calls that read it. */
  readers: Map<string, string[]>;
  faults: Map<string, string>;
}

/** Loads every call of `lib`. A call that breaks the format gives a fault, never a hash. */
function loadAll(lib: PromptLibrary): Loaded {
  const out: Loaded = { hashes: new Map(), readers: new Map(), faults: new Map() };
  for (const name of lib.names()) {
    try {
      const call = lib.load(name);
      out.hashes.set(name, call.hash);
      for (const f of call.files) out.readers.set(f, [...(out.readers.get(f) ?? []), name]);
    } catch (err) {
      if (!(err instanceof PromptError)) throw err;
      out.faults.set(name, err.message);
    }
  }
  return out;
}

/**
 * Every file of `lib` (the folder with its overrides in place). `versions` maps a path to its newest
 * override version. `base` is the folder on disk.
 */
export function describeFolder(lib: PromptLibrary, base: PromptLibrary, versions: Map<string, number>): PromptFileView[] {
  const loaded = loadAll(lib);
  return lib.files().map((path) => {
    const kind = kindOf(path);
    const name = kind === 'call' ? path.slice(0, -PROMPT.length) : null;
    const fault = name === null ? undefined : loaded.faults.get(name);
    return {
      path,
      kind,
      name,
      hash: name === null ? null : (loaded.hashes.get(name) ?? null),
      usedBy: [...(loaded.readers.get(path) ?? [])].sort(),
      version: versions.get(path) ?? 0,
      onDisk: base.exists(path),
      faults: [...lib.check(path), ...(fault === undefined ? [] : [fault])],
    };
  });
}

/**
 * The versions of `path`: the file on disk as version 0 when it exists, then each override row.
 * Each version is put in place over `current` (the newest override of every path) for its hashes.
 */
export function describeVersions(base: PromptLibrary, current: Map<string, string>, path: string, rows: PromptOverride[]): PromptVersionView[] {
  const newest = rows.at(-1)?.version ?? 0;
  const view = (version: number, body: string, createdAt: Date | null): PromptVersionView => {
    const lib = base.withOverrides(new Map([...current, [path, body]]));
    const loaded = loadAll(lib);
    const hashes: Record<string, string> = {};
    for (const name of loaded.readers.get(path) ?? []) hashes[name] = loaded.hashes.get(name) as string;
    return { version, createdAt, body, hashes, current: version === newest, faults: lib.check(path) };
  };
  const out: PromptVersionView[] = [];
  if (base.exists(path)) out.push(view(0, base.text(path), null));
  for (const r of rows) out.push(view(r.version, r.body, r.createdAt));
  return out;
}
