// The desired state files `deploy/edge/<name>.toml`. Each file is one stack (for example
// `production`). Each table names a capability, its provider, its settings and optional driver
// options:
//
//   [dns]
//   provider = "cloudflare"
//   options = { zoneId = "..." }
//   records = [ { type = "A", name = "www.example.com", content = "203.0.113.10" } ]
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { type Capability, CAPABILITIES, isCapability } from './capabilities.mts';
import { SPECS } from './specs.mts';

export interface DesiredEntry {
  capability: Capability;
  provider: string;
  /** The settings after the schema of the capability, with defaults. */
  settings: unknown;
  /** Driver config keys for this stack only, for example a zone id. Never a secret: secrets stay in env. */
  options: Record<string, unknown>;
}

export interface DesiredStack {
  name: string;
  file: string;
  entries: DesiredEntry[];
}

function invalid(file: string, key: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('edge.desired.invalid', `${file}: ${key} ${reason}`, { ...(cause !== undefined ? { cause } : {}), context: { file, key } });
}

/** Parses the text of one desired state file. Throws `edge.desired.invalid` that names the file and the key. */
export function parseDesiredStack(name: string, file: string, text: string): DesiredStack {
  let doc: Record<string, unknown>;
  try {
    doc = parse(text) as Record<string, unknown>;
  } catch (err) {
    throw invalid(file, '(file)', `is not valid TOML: ${messageOf(err)}`, err);
  }
  const entries: DesiredEntry[] = [];
  for (const [key, value] of Object.entries(doc)) {
    if (!isCapability(key)) throw invalid(file, key, `is not an edge capability (use one of: ${CAPABILITIES.join(', ')})`);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(file, key, 'must be a table');
    const { provider, options, ...rest } = value as Record<string, unknown>;
    if (typeof provider !== 'string' || provider === '') throw invalid(file, `${key}.provider`, 'is missing');
    if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) throw invalid(file, `${key}.options`, 'must be a table');
    const parsed = SPECS[key].settings.safeParse(rest);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = [key, ...(issue?.path ?? []).map(String)].join('.');
      throw invalid(file, path, issue?.message ?? 'is invalid', parsed.error);
    }
    entries.push({ capability: key, provider, settings: parsed.data, options: (options as Record<string, unknown> | undefined) ?? {} });
  }
  // The fixed capability order, so a plan reads the same each time.
  entries.sort((a, b) => CAPABILITIES.indexOf(a.capability) - CAPABILITIES.indexOf(b.capability));
  return { name, file, entries };
}

/** Reads `<dir>/*.toml`, or only `<dir>/<only>.toml`. Throws `edge.desired.missing` when there is none. */
export async function readDesiredStacks(dir: string, only?: string): Promise<DesiredStack[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((f) => f.endsWith('.toml')).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LaunchwrightError('edge.desired.missing', `No desired state folder ${dir}. Write ${join(dir, '<stack>.toml')} first.`, { cause: err, context: { dir } });
    }
    throw new LaunchwrightError('edge.desired.read', `Cannot read ${dir}`, { cause: err, context: { dir } });
  }
  if (only !== undefined) names = names.filter((f) => basename(f, '.toml') === only);
  if (names.length === 0) {
    const what = only !== undefined ? `${only}.toml` : '*.toml';
    throw new LaunchwrightError('edge.desired.missing', `No desired state file ${join(dir, what)}`, { context: { dir, stack: only } });
  }
  const stacks: DesiredStack[] = [];
  for (const f of names) {
    const file = join(dir, f);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (err) {
      throw new LaunchwrightError('edge.desired.read', `Cannot read ${file}`, { cause: err, context: { file } });
    }
    stacks.push(parseDesiredStack(basename(f, '.toml'), file, text));
  }
  return stacks;
}
