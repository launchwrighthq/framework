// The keys of the sealed box by key id: the id that seals new values,
// the id that derive uses, and the bytes of each key. No function here prints a key.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The key id of `secrets.sealed.key` and of every value in the `v1.` layout. */
export const DEFAULT_KEY_ID = 'default';
/** A key id: letters, digits, `_` and `-`, 64 characters at most. It never holds a dot. */
export const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** The name of an env key, such as `SEAL_KEY_2026`. Config `secrets.sealed.keys` maps a key id to one. */
export const ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const KEY_BYTES = 32;

/** A 32-byte key, as bytes or as base64 / base64url text. */
export type KeyInput = Uint8Array | string;

/** The keys of the sealed box. `key` is the key with the id `default`. */
export interface SealedKeyOptions {
  key?: KeyInput | undefined;
  /** Key id to key. Each id matches `KEY_ID_PATTERN`. */
  keys?: Readonly<Record<string, KeyInput>> | undefined;
  /** The key id that seals new values. */
  current?: string | undefined;
  /** The key id of `derive`. Keep it when `current` changes, so a derived value stays the same. */
  deriveKey?: string | undefined;
}

export interface KeyRing {
  keys: ReadonlyMap<string, Buffer>;
  current: string;
  derive: string;
}

/** True for a valid key id. */
export function isKeyId(text: string): boolean {
  return KEY_ID_PATTERN.test(text);
}

function keyError(key: string, message: string): LaunchwrightError {
  return new LaunchwrightError('secrets.sealed.key', message, { context: { key } });
}

/** The 32 bytes of a key. A wrong length throws `secrets.sealed.key` with the config key in the context. */
export function keyBytes(input: KeyInput, key: string): Buffer {
  const bytes = typeof input === 'string' ? Buffer.from(input.trim(), 'base64') : Buffer.from(input);
  if (bytes.length !== KEY_BYTES) throw keyError(key, `the ${key} must be ${KEY_BYTES} bytes (base64), it is ${bytes.length}`);
  return bytes;
}

/**
 * The key values of config `secrets.sealed.keys`, which maps each key id to an env key name. A
 * missing or empty env key throws `secrets.sealed.key` that names the env key, never a value.
 */
export function keysFromEnv(names: Readonly<Record<string, string>>, env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const [id, name] of Object.entries(names)) {
    const value = env[name];
    if (value === undefined || value === '') throw keyError(`keys.${id}`, `the env key ${name} of key id ${id} is not set`);
    keys[id] = value;
  }
  return keys;
}

/**
 * True when the process holds a sealing key: `key` is set, or `env` sets an env key that `keys`
 * names. The env slice of a process without one holds no key, so that process does not seal.
 */
export function holdsSealingKey(
  sealed: { key?: string | undefined; keys?: Readonly<Record<string, string>> | undefined },
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return sealed.key !== undefined || Object.values(sealed.keys ?? {}).some((name) => (env[name] ?? '') !== '');
}

/** The sealed box options of a config `sealed` section, with each env key name of `keys` read from `env`. */
export function sealedOptionsFromEnv<T extends { keys?: Readonly<Record<string, string>> | undefined }>(
  sealed: T,
  env: Readonly<Record<string, string | undefined>>,
): Omit<T, 'keys'> & { keys: Record<string, string> } {
  return { ...sealed, keys: keysFromEnv(sealed.keys ?? {}, env) };
}

/**
 * The key ring of the options. Without `current` or `deriveKey`, the id is the only key, else
 * `default` when that key exists. Any other ring needs the id, as in the Python `key_ring`.
 */
export function keyRing(opts: SealedKeyOptions): KeyRing {
  const keys = new Map<string, Buffer>();
  if (opts.key !== undefined) keys.set(DEFAULT_KEY_ID, keyBytes(opts.key, 'key'));
  for (const [id, input] of Object.entries(opts.keys ?? {})) {
    if (!isKeyId(id)) throw keyError(`keys.${id}`, `the key id ${id} must hold letters, digits, _ and - only`);
    if (keys.has(id)) throw keyError(`keys.${id}`, `the key id ${id} is the id of key; set it in one place only`);
    keys.set(id, keyBytes(input, `keys.${id}`));
  }
  if (keys.size === 0) throw keyError('key', 'the key is not set: set key or keys');
  const current = pickId(keys, opts.current, 'current');
  return { keys, current, derive: pickId(keys, opts.deriveKey, 'deriveKey') };
}

function pickId(keys: ReadonlyMap<string, Buffer>, id: string | undefined, field: string): string {
  if (id !== undefined) {
    if (!keys.has(id)) throw keyError(field, `the ${field} key id ${id} is not in keys`);
    return id;
  }
  if (keys.size === 1) return [...keys.keys()][0] as string;
  if (keys.has(DEFAULT_KEY_ID)) return DEFAULT_KEY_ID;
  throw keyError(field, `the ${field} key id is required when keys holds more than one key`);
}
