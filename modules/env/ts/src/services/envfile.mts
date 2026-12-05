// Plain env files: read the KEY=value lines, and write a file in the layout of the master
// template (L4: the master's blocks and order, header and key lines only). Nothing here prints or
// logs a value, and an error names the file, never a value.
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { declaredKey, type EnvRegistry } from './registry.mts';

/** An env file that cannot be read or written, code `env.file.read` or `env.file.write`. The message and `context.file` name the file, never a value. */
export class EnvFileError extends LaunchwrightError {
  constructor(message: string, options?: { cause?: unknown; context?: Record<string, unknown>; code?: string }) {
    super(options?.code ?? 'env.file.read', message, options);
  }
}

/**
 * An env file name that the harness read guards refuse to read: `.env` or `.env.<anything>`, except
 * a committed `*.example`. It is the rule of `bash-read-guard` and `deny-env-reads`, and
 * `tests/store.test.mts` runs that guard on a file that `lw env` wrote.
 */
const GUARDED_ENV_FILE = /^\.env(\..+)?$/;

/** True for a base name that the read guards refuse. `lw env` writes only such a file. */
export function isGuardedEnvFile(name: string): boolean {
  return GUARDED_ENV_FILE.test(name) && !name.endsWith('.example');
}

const KEY_LINE =/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const DOUBLE_ESCAPES: Record<string, string> = { n: '\n', '"': '"', '\\': '\\', $: '$' };

/** One value as written: a single-quoted value is literal, a double-quoted one has the escapes \n \" \\ \$. */
function unquote(raw: string): string {
  const first = raw[0];
  if (raw.length < 2 || (first !== '"' && first !== "'") || !raw.endsWith(first)) return raw;
  const inner = raw.slice(1, -1);
  return first === "'" ? inner : inner.replace(/\\([n"\\$])/g, (_, c: string) => DOUBLE_ESCAPES[c]!);
}

/** The KEY=value lines of an env file. A later line of a key wins. Comment and other lines are skipped. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = KEY_LINE.exec(line);
    if (match) out[match[1]!] = unquote(match[2]!);
  }
  return out;
}

/** The bytes of an env file, or undefined when the file does not exist. */
export async function readEnvBytes(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new EnvFileError(`cannot read env file ${file}`, { cause: error, context: { file } });
  }
}

/** A value as one line of an env file. A value with a space, a quote, `#`, `$` or `\` gets quotes. */
export function quoteValue(value: string): string {
  if (!/[\s#"'`$\\]/.test(value)) return value;
  if (!value.includes("'") && !/[\n\r]/.test(value)) return `'${value}'`;
  return `"${value.replace(/[\\"$]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')}"`;
}

/**
 * A plain env file in the layout of the master: the registry blocks in order, each with its
 * `# Title` header and the `KEY=value` lines of the keys that `values` holds. A block with no such
 * key is left out. A key that the registry does not declare is left out.
 */
export function renderEnvFile(reg: EnvRegistry, values: Record<string, string>): string {
  const blocks = new Map<string, string[]>();
  const listed = new Set(reg.keys.map((k) => k.name));
  // A family member that the registry does not list yet goes after the listed keys of its block.
  const extra = Object.keys(values)
    .filter((name) => !listed.has(name))
    .sort()
    .flatMap((name) => declaredKey(reg, name) ?? []);
  for (const key of [...reg.keys, ...extra]) {
    if (!Object.hasOwn(values, key.name)) continue;
    const lines = blocks.get(key.block) ?? [`# ${key.block}`];
    lines.push(`${key.name}=${quoteValue(values[key.name]!)}`);
    blocks.set(key.block, lines);
  }
  const body = [...blocks.values()].map((lines) => lines.join('\n')).join('\n\n');
  return body === '' ? '' : `${body}\n`;
}

/** Writes `text` to `file` with mode 0600, so only the owner reads it. */
export async function writeEnvFile(file: string, text: string): Promise<void> {
  try {
    await writeFile(file, text, { mode: 0o600 });
    await chmod(file, 0o600);
  } catch (error) {
    throw new EnvFileError(`cannot write env file ${file}`, { cause: error, context: { file }, code: 'env.file.write' });
  }
}

/** The keys of `values` that the registry does not declare, as a key or as a family member, sorted. */
export function undeclaredKeys(reg: EnvRegistry, values: Record<string, string>): string[] {
  return Object.keys(values)
    .filter((k) => declaredKey(reg, k) === undefined)
    .sort();
}

/** The sha256 of the bytes of an env file, as hex. The env-drift hook compares it with the push marker. */
export function digestOf(bytes: Buffer): string {
  return sha256(bytes);
}
