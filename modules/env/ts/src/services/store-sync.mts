// `lw env push`, `pull` and `diff`: move the values of an env file to and from a secret store
//. Each step reports key names only. No function here prints or logs a value.
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { declaredKey, type EnvRegistry } from './registry.mts';

/**
 * The part of a secret store driver that `lw env` uses. A `SecretsDriver` of the `secrets` module
 * fits it. `set` is present only on a store with the capability `write`.
 */
export interface EnvSecretStore {
  readonly name: string;
  get(key: string): Promise<string | undefined>;
  set?(key: string, value: string): Promise<void>;
}

/**
 * The keys that a sync moves: the secret keys of the registry, or every key with `all`. A family
 * member that only `values` holds (the env file) is added after them.
 */
export function syncKeys(reg: EnvRegistry, all: boolean, values: Record<string, string> = {}): string[] {
  const listed = reg.keys.filter((k) => all || k.secret).map((k) => k.name);
  const known = new Set(reg.keys.map((k) => k.name));
  const extra = Object.keys(values)
    .filter((name) => !known.has(name))
    .sort()
    .filter((name) => {
      const key = declaredKey(reg, name);
      return key !== undefined && (all || key.secret);
    });
  return [...listed, ...extra];
}

function storeError(code: string, message: string, key: string, store: EnvSecretStore, cause: unknown): LaunchwrightError {
  return new LaunchwrightError(code, message, { cause, context: { key, store: store.name } });
}

async function storeValue(store: EnvSecretStore, key: string): Promise<string | undefined> {
  try {
    return await store.get(key);
  } catch (cause) {
    throw storeError('env.store.read', `cannot read ${key} from the ${store.name} store`, key, store, cause);
  }
}

export interface PushResult {
  pushed: string[];
  unchanged: string[];
}

/**
 * Sends each key of `keys` that has a non-empty value in `values` to the store. A key whose stored
 * value is equal (constant-time compare) is left alone. With `dryRun`, nothing is written.
 */
export async function pushValues(store: EnvSecretStore, keys: string[], values: Record<string, string>, dryRun: boolean): Promise<PushResult> {
  const write = store.set?.bind(store);
  if (write === undefined) {
    throw new LaunchwrightError('env.store.readonly', `the ${store.name} store has no capability write, so lw env push cannot send to it`, { context: { store: store.name } });
  }
  const result: PushResult = { pushed: [], unchanged: [] };
  for (const key of keys) {
    const value = values[key];
    if (value === undefined || value === '') continue;
    const current = await storeValue(store, key);
    if (current !== undefined && safeEqual(current, value)) {
      result.unchanged.push(key);
      continue;
    }
    if (!dryRun) {
      try {
        await write(key, value);
      } catch (cause) {
        throw storeError('env.store.write', `cannot write ${key} to the ${store.name} store`, key, store, cause);
      }
    }
    result.pushed.push(key);
  }
  return result;
}

export interface PullResult {
  values: Record<string, string>;
  missing: string[];
}

/** Reads each key of `keys` from the store. A key that the store does not hold goes to `missing`. */
export async function pullValues(store: EnvSecretStore, keys: string[]): Promise<PullResult> {
  const result: PullResult = { values: {}, missing: [] };
  for (const key of keys) {
    const value = await storeValue(store, key);
    if (value === undefined) result.missing.push(key);
    else result.values[key] = value;
  }
  return result;
}

export type DiffState = 'only in the file' | 'only in the store' | 'differs';

/** The keys whose value in the file and in the store are not the same, in `keys` order. An empty value counts as no value. */
export async function diffValues(store: EnvSecretStore, keys: string[], values: Record<string, string>): Promise<Array<{ key: string; state: DiffState }>> {
  const out: Array<{ key: string; state: DiffState }> = [];
  for (const key of keys) {
    const local = values[key] || undefined;
    const stored = (await storeValue(store, key)) || undefined;
    if (local === undefined && stored === undefined) continue;
    if (stored === undefined) out.push({ key, state: 'only in the file' });
    else if (local === undefined) out.push({ key, state: 'only in the store' });
    else if (!safeEqual(local, stored)) out.push({ key, state: 'differs' });
  }
  return out;
}
