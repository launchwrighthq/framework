// The input of a data experiment by name: each file of `input/`, and each entry of `input.json`
// (`{"<name>": {"key": "<storage key>", "sha256": "<hex>"}}`), which a storage reader reads and
// the sha256 checks. The Python twin is `load_input` of `data_run.py`.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { pathKind, readJsonOrNull, sha256 } from '@launchwrighthq/kernel/fs';
import { SHA256_RE } from './names.mts';
import { walkFiles } from './walk.mts';

/** Reads the bytes of a storage key, such as `StorageManager.get` of the `storage` module. */
export type StorageReader = (key: string) => Promise<Uint8Array>;

const storedInput = z.record(z.string().min(1), z.strictObject({ key: z.string().min(1), sha256: z.string().regex(SHA256_RE) }));

/** A `.json` file parsed, a `.jsonl` file as a list of values, any other file as text. */
export function parseInput(name: string, data: Uint8Array): unknown {
  const text = Buffer.from(data).toString('utf8');
  try {
    if (name.endsWith('.json')) return JSON.parse(text);
    if (name.endsWith('.jsonl')) return text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as unknown);
  } catch (cause) {
    throw new LaunchwrightError('lab.input.invalid', `input ${name} is not JSON: ${messageOf(cause)}`, { cause, context: { name } });
  }
  return text;
}

async function storedEntries(dir: string): Promise<Array<[string, { key: string; sha256: string }]>> {
  const parsed = storedInput.safeParse(await readJsonOrNull(join(dir, 'input.json')));
  if (!parsed.success) throw new LaunchwrightError('lab.input.invalid', `input.json is not a map of {key, sha256}: ${parsed.error.message}`, { context: { dir } });
  return Object.entries(parsed.data);
}

async function storedInputs(dir: string, reader: StorageReader | undefined): Promise<Record<string, unknown>> {
  const entries = await storedEntries(dir);
  if (entries.length > 0 && !reader) throw new LaunchwrightError('lab.input.reader', 'input.json names storage keys, and this run has no storage reader', { context: { dir } });
  const out: Record<string, unknown> = {};
  for (const [name, entry] of entries) {
    const data = await (reader as StorageReader)(entry.key);
    if (sha256(data) !== entry.sha256) {
      throw new LaunchwrightError('lab.input.hash', `input ${name} (key ${entry.key}) differs from its sha256`, { context: { name, key: entry.key } });
    }
    out[name] = parseInput(name, data);
  }
  return out;
}

export async function loadDataInput(dir: string, reader?: StorageReader): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const base = join(dir, 'input');
  if ((await pathKind(base)) === 'dir') {
    const dotted = (rel: string): boolean => rel.split('/').some((part) => part.startsWith('.'));
    for (const rel of (await walkFiles(base, dotted)).filter((r) => !dotted(r))) out[rel] = parseInput(rel, await readFile(join(base, rel)));
  }
  if ((await pathKind(join(dir, 'input.json'))) === 'file') {
    const stored = await storedInputs(dir, reader);
    const clash = Object.keys(stored).find((name) => name in out);
    if (clash) throw new LaunchwrightError('lab.input.invalid', `input ${clash} is in input/ and input.json`, { context: { dir } });
    Object.assign(out, stored);
  }
  return out;
}

/** The bytes of each `input.json` key in a temporary folder: `files` maps a key to its file. */
export interface StagedInput {
  files: Record<string, string>;
  /** Deletes the folder. */
  remove(): Promise<void>;
}

/**
 * Copies each `input.json` key into a new temporary folder, for `lw-lab`, which has no storage
 * reader. `load_input` checks the sha256. Gives null when the experiment names no key.
 */
export async function stageStoredInput(dir: string, reader: StorageReader): Promise<StagedInput | null> {
  if ((await pathKind(join(dir, 'input.json'))) !== 'file') return null;
  const keys = [...new Set((await storedEntries(dir)).map(([, stored]) => stored.key))];
  if (keys.length === 0) return null;
  const folder = await mkdtemp(join(tmpdir(), 'lw-lab-input-'));
  const remove = (): Promise<void> => rm(folder, { recursive: true, force: true });
  try {
    const files = keys.map((key, i) => [key, join(folder, String(i))] as const);
    for (const [key, file] of files) await writeFile(file, await reader(key));
    return { files: Object.fromEntries(files), remove };
  } catch (cause) {
    await remove();
    throw cause;
  }
}
