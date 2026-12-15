// The credentials of a store: the env keys `ASSETS_<STORE>_*` of the env file of `--env`. In a
// worktree, a key that the file leaves empty comes from the same env file of the main checkout.
import { join } from 'node:path';
import { parseEnvText } from '@launchwrighthq/env';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { AssetStore } from '../config.mts';

/** The env keys that the store `name` needs, by role. */
export function storeKeys(name: string, store: AssetStore): { accessKeyId?: string; secretAccessKey?: string } {
  const upper = name.toUpperCase();
  if (store.driver === 's3') return { accessKeyId: `ASSETS_${upper}_ACCESS_KEY_ID`, secretAccessKey: `ASSETS_${upper}_SECRET_ACCESS_KEY` };
  if (store.driver === 'bunny') return { secretAccessKey: `ASSETS_${upper}_SECRET_ACCESS_KEY` };
  return {};
}

/** Where the keys come from. `envFile` is relative to the checkout, as `lw` names it. */
export interface KeySource {
  /** The values of the env file of `--env` in this checkout. */
  values: Readonly<Record<string, string>>;
  envFile: string;
  root: string;
  /** The main checkout. Equal to `root` outside a worktree. */
  main: string;
}

/** The value of each key of `names`, from the checkout file, then for an empty one the main checkout file. */
async function keyValues(names: readonly string[], source: KeySource): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of names) if ((source.values[name] ?? '') !== '') out[name] = source.values[name] as string;
  const missing = names.filter((name) => out[name] === undefined);
  if (missing.length === 0 || source.main === source.root) return out;
  const text = await readTextOrNull(join(source.main, source.envFile));
  const main = text === null ? {} : parseEnvText(text);
  for (const name of missing) if ((main[name] ?? '') !== '') out[name] = main[name] as string;
  return out;
}

/** The credentials of each store of `stores`, by store name. A missing key throws `assets.credentials.missing`. */
export async function storeCredentials(stores: Readonly<Record<string, AssetStore>>, source: KeySource): Promise<Record<string, Record<string, string>>> {
  const wanted = Object.entries(stores).map(([name, store]) => ({ name, keys: storeKeys(name, store) }));
  const values = await keyValues(wanted.flatMap((w) => Object.values(w.keys)), source);
  const missing = wanted.flatMap((w) => Object.values(w.keys)).filter((key) => values[key] === undefined);
  if (missing.length > 0) {
    const where = source.main === source.root ? source.envFile : `${source.envFile} and ${join(source.main, source.envFile)}`;
    throw new LaunchwrightError(
      'assets.credentials.missing',
      `${where} set no value for ${missing.join(', ')}; run lw env pull to fill ${source.envFile} from the secret store, or set the keys there`,
      { context: { keys: missing, envFile: source.envFile } },
    );
  }
  const out: Record<string, Record<string, string>> = {};
  for (const { name, keys } of wanted) {
    out[name] = Object.fromEntries(Object.entries(keys).map(([role, key]) => [role, values[key] as string]));
  }
  return out;
}
