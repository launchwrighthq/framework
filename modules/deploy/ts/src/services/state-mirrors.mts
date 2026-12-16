// Builds the state mirrors of a `state` table, writes a state to each one, and guards an empty primary.
import { errorCode, LaunchwrightError } from '@launchwrighthq/kernel';
import { keysFromEnv, SealedBox } from '@launchwrighthq/secrets';
import { BunnyStorageDriver, DeferredS3StorageDriver, FakeStorageDriver, LocalStorageDriver, type StorageDriver } from '@launchwrighthq/storage';
import type { MirrorWrite, StateMirror, StateRef } from '../drivers/tfstate/contract.mts';
import { HcpApi } from './hcp-api.mts';
import { parseState } from './state-file.mts';
import { type HcpMirrorApi, HcpStateMirror } from './state-mirror-hcp.mts';
import { ObjectStateMirror } from './state-mirror-store.mts';
import { hcpTokenKey } from './tfstate-settings.mts';

/** One entry of `state.mirrors`: a name, a driver, `required`, and the settings of the driver. */
export interface MirrorEntry {
  name: string;
  driver: string;
  required?: boolean;
  /** Object store mirrors: the key prefix. Default the `prefix` option of `mirrorFor`. */
  prefix?: string;
  /** Object store mirrors: the copies of one root to keep. Default the `keep` option of `mirrorFor`. */
  keep?: number;
  [setting: string]: unknown;
}

export interface MirrorOptions {
  /** The run env. Store keys and the seal key come from it. */
  env: Readonly<Record<string, string>>;
  /** The default key prefix, `<project>/<environment>`. */
  prefix: string;
  keep: number;
  /** The env key of the seal key with the id `default`, such as `TFSTATE_SEAL_KEY`. */
  sealKey: string;
  /** The other keys of the seal key ring: key id to env key. */
  sealKeys?: Readonly<Record<string, string>> | undefined;
  /** The key id that seals new copies. */
  sealCurrent?: string | undefined;
  /** Builds a storage driver from its driver name and settings. Tests pass a fake. */
  storageFor?: (driver: string, settings: Record<string, unknown>) => StorageDriver;
  /** Builds the HCP API client. Tests pass a fake. */
  hcp?: (hostname: string, token: string) => HcpMirrorApi;
}

/** The default env key name of the `bunny` storage zone password. */
const BUNNY_KEY = 'BUNNY_STORAGE_ACCESS_KEY';

function configError(entry: MirrorEntry, message: string): LaunchwrightError {
  return new LaunchwrightError('deploy.state.config', `Mirror ${entry.name}: ${message}`, { context: { mirror: entry.name, driver: entry.driver } });
}

/** A string setting of the entry, or undefined. A value of another type throws `deploy.state.config`. */
function setting(entry: MirrorEntry, key: string): string | undefined {
  const value = entry[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value === '') throw configError(entry, `${key} must be a non-empty string`);
  return value;
}

function required(entry: MirrorEntry, key: string): string {
  const value = setting(entry, key);
  if (value === undefined) throw configError(entry, `driver ${entry.driver} needs ${key}`);
  return value;
}

/** The value of one env key. A missing or empty key throws `deploy.state.env`, which names the key and never a value. */
function envValue(entry: MirrorEntry, env: Readonly<Record<string, string>>, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    throw new LaunchwrightError('deploy.state.env', `Mirror ${entry.name} (driver ${entry.driver}) needs the env key ${key}, and the run env does not set it`, {
      context: { mirror: entry.name, driver: entry.driver, keys: [key] },
    });
  }
  return value;
}

/**
 * The S3 credentials of an entry: static from the env keys of `accessKeyEnv` and `secretKeyEnv`,
 * else of the default key names, else the AWS credential chain.
 */
function s3Credentials(entry: MirrorEntry, env: Readonly<Record<string, string>>, defaults?: { accessKey: string; secretKey: string }): Record<string, unknown> {
  const access = setting(entry, 'accessKeyEnv') ?? defaults?.accessKey;
  const secret = setting(entry, 'secretKeyEnv') ?? defaults?.secretKey;
  if (access === undefined && secret === undefined) return { credentials: 'chain' };
  if (access === undefined || secret === undefined) throw configError(entry, 'give accessKeyEnv and secretKeyEnv together');
  return { credentials: 'static', accessKeyId: envValue(entry, env, access), secretAccessKey: envValue(entry, env, secret) };
}

/** The settings of the storage driver of an object store mirror, in the config shape of the storage module. */
export function storageSettings(entry: MirrorEntry, env: Readonly<Record<string, string>>): Record<string, unknown> {
  switch (entry.driver) {
    case 'aws':
      return { bucket: required(entry, 'bucket'), ...(entry.region !== undefined ? { region: required(entry, 'region') } : {}), ...s3Credentials(entry, env) };
    case 's3':
      return {
        bucket: required(entry, 'bucket'),
        region: setting(entry, 'region') ?? 'us-east-1',
        endpoint: required(entry, 'endpoint'),
        forcePathStyle: entry.pathStyle === true,
        ...s3Credentials(entry, env, { accessKey: 'S3_ACCESS_KEY_ID', secretKey: 'S3_SECRET_ACCESS_KEY' }),
      };
    case 'digitalocean':
      // Spaces takes any region in the signature. The Spaces region sits in the endpoint host.
      return {
        bucket: required(entry, 'bucket'),
        region: 'us-east-1',
        endpoint: `https://${required(entry, 'region')}.digitaloceanspaces.com`,
        ...s3Credentials(entry, env, { accessKey: 'SPACES_ACCESS_KEY_ID', secretKey: 'SPACES_SECRET_ACCESS_KEY' }),
      };
    case 'bunny':
      return {
        zone: required(entry, 'zone'),
        accessKey: envValue(entry, env, setting(entry, 'accessKeyEnv') ?? BUNNY_KEY),
        ...(entry.region !== undefined ? { region: required(entry, 'region') } : {}),
      };
    case 'local':
      return { root: required(entry, 'path') };
    case 'fake':
      return {};
    default:
      throw configError(entry, `unknown driver ${entry.driver}; use aws, s3, digitalocean, bunny, local, fake or hcp`);
  }
}

/** The storage driver of a driver name. `aws`, `s3` and `digitalocean` load the AWS SDK on the first call only. */
export function defaultStorageFor(driver: string, settings: Record<string, unknown>): StorageDriver {
  if (driver === 'bunny') return new BunnyStorageDriver(settings);
  if (driver === 'local') return new LocalStorageDriver(settings);
  if (driver === 'fake') return new FakeStorageDriver(settings);
  return new DeferredS3StorageDriver(settings);
}

/** The seal key ring of a `state` table: the env key of each key id, and the id that seals new copies. */
export interface StateSeal {
  /** The env key of the key with the id `default`, such as `TFSTATE_SEAL_KEY`. */
  sealKey: string;
  /** Key id to env key, such as `{ k2027: 'TFSTATE_SEAL_KEY_2027' }`. */
  sealKeys?: Readonly<Record<string, string>> | undefined;
  /** The key id that seals new copies. Default: the one key, else `default`. */
  sealCurrent?: string | undefined;
}

/** The seal key ring fields of a `state` table, for the options of `mirrorFor`. */
export function stateSealOf(state: StateSeal): StateSeal {
  return { sealKey: state.sealKey, sealKeys: state.sealKeys, sealCurrent: state.sealCurrent };
}

function sealKeyError(message: string, context: Record<string, unknown>, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.state.seal-key', message, { context, ...(cause !== undefined ? { cause } : {}) });
}

/** The env key behind a key ring field of the secrets module: `key` or `keys.<id>`. */
function envKeyOf(seal: StateSeal, cause: unknown): string | undefined {
  const field = cause instanceof LaunchwrightError ? cause.context['key'] : undefined;
  if (field === 'key') return seal.sealKey;
  return typeof field === 'string' && field.startsWith('keys.') ? seal.sealKeys?.[field.slice('keys.'.length)] : undefined;
}

/** The values of the `sealKeys` ids. A missing env key throws `deploy.state.seal-key`, which names the env key and never a value. */
function ringKeys(env: Readonly<Record<string, string>>, seal: StateSeal): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const [id, name] of Object.entries(seal.sealKeys ?? {})) {
    try {
      Object.assign(keys, keysFromEnv({ [id]: name }, env));
    } catch (cause) {
      throw sealKeyError(`Seal key id ${id} of the state table reads the env key ${name}, and the run env does not set it. Set a 32-byte key in base64.`, { key: name, keyId: id }, cause);
    }
  }
  return keys;
}

/**
 * The sealed box of the seal key ring. The key of `sealKey` is required, unless `sealCurrent` names
 * an id of `sealKeys`: then it opens old copies when its env key is set. A missing key or a key of
 * another length throws `deploy.state.seal-key`. A bare string is the env key of a lone key.
 */
export function sealBox(env: Readonly<Record<string, string>>, seal: StateSeal | string): SealedBox {
  const ring: StateSeal = typeof seal === 'string' ? { sealKey: seal } : seal;
  const keys = ringKeys(env, ring);
  const current = ring.sealCurrent;
  const key = env[ring.sealKey];
  const hasKey = key !== undefined && key !== '';
  if (!hasKey && (current === undefined || keys[current] === undefined)) {
    throw sealKeyError(`A state mirror seals each copy with the env key ${ring.sealKey}, and the run env does not set it. Set a 32-byte key in base64.`, { key: ring.sealKey });
  }
  try {
    return new SealedBox({ ...(hasKey ? { key } : {}), keys, current });
  } catch (cause) {
    const name = envKeyOf(ring, cause);
    const message = name !== undefined ? `The env key ${name} must hold a 32-byte key in base64` : 'The seal key ring of the state table is not valid: check sealKeys and sealCurrent';
    throw sealKeyError(message, { key: name ?? ring.sealKey }, cause);
  }
}

function hcpMirror(entry: MirrorEntry, opts: MirrorOptions): StateMirror {
  const hostname = setting(entry, 'hostname') ?? 'app.terraform.io';
  const token = envValue(entry, opts.env, hcpTokenKey(hostname));
  const workspace = setting(entry, 'workspace');
  return new HcpStateMirror({
    name: entry.name,
    required: entry.required === true,
    api: (opts.hcp ?? ((h, t) => new HcpApi({ hostname: h, token: t })))(hostname, token),
    organization: required(entry, 'organization'),
    ...(workspace !== undefined ? { workspace } : {}),
  });
}

/** The mirror of one `state.mirrors` entry. An object store mirror needs the seal key. */
export function mirrorFor(entry: MirrorEntry, opts: MirrorOptions): StateMirror {
  if (entry.driver === 'hcp') return hcpMirror(entry, opts);
  const settings = storageSettings(entry, opts.env);
  const keep = entry.keep ?? opts.keep;
  return new ObjectStateMirror({
    name: entry.name,
    required: entry.required === true,
    storage: (opts.storageFor ?? defaultStorageFor)(entry.driver, settings),
    box: sealBox(opts.env, opts),
    prefix: setting(entry, 'prefix') ?? opts.prefix,
    keep,
    metadata: entry.driver !== 'bunny',
  });
}

/**
 * Writes one state to every mirror. A failed optional mirror gives a `failed` row with the error
 * code. A failed required mirror throws `deploy.state.mirror` after every mirror was tried.
 */
export async function syncMirrors(mirrors: readonly StateMirror[], ref: StateRef, state: Uint8Array, run: string): Promise<MirrorWrite[]> {
  const { serial } = parseState(state);
  const results = await Promise.allSettled(mirrors.map((m) => m.write(ref, state, { run })));
  const writes: MirrorWrite[] = [];
  const failed: Array<{ mirror: StateMirror; cause: unknown }> = [];
  results.forEach((result, i) => {
    const mirror = mirrors[i] as StateMirror;
    if (result.status === 'fulfilled') {
      writes.push({ mirror: mirror.name, root: ref.root, serial, status: result.value });
      return;
    }
    writes.push({ mirror: mirror.name, root: ref.root, serial, status: 'failed', code: errorCode(result.reason) });
    if (mirror.required) failed.push({ mirror, cause: result.reason });
  });
  if (failed.length > 0) {
    const names = failed.map((f) => f.mirror.name);
    // The run record keeps only this message, so it names the code of each failure.
    const reasons = failed.map((f) => `${f.mirror.name} (${errorCode(f.cause)})`);
    throw new LaunchwrightError('deploy.state.mirror', `State of root ${ref.root} at serial ${serial}: required mirror ${reasons.join(', ')} failed`, {
      cause: failed.length === 1 ? failed[0]?.cause : new AggregateError(failed.map((f) => f.cause)),
      context: { root: ref.root, serial, mirrors: names, writes },
    });
  }
  return writes;
}

/** The step summary line of each failed mirror write: `mirror <name> behind at serial <n>`. */
export function mirrorWarnings(writes: readonly MirrorWrite[]): string[] {
  return writes.filter((w) => w.status === 'failed').map((w) => `mirror ${w.mirror} behind at serial ${w.serial}`);
}

/** The serial and resource count of the newest copy of a root in a mirror, or null when it holds none. */
async function newestCopy(mirror: StateMirror, ref: StateRef): Promise<{ serial: number; resources: number } | null> {
  try {
    const { serial, resources } = parseState(await mirror.read(ref));
    return { serial, resources };
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'deploy.state.missing') return null;
    throw err;
  }
}

/**
 * Stops a plan whose primary holds no state of a root, or a state with no resources, while a
 * mirror holds a copy with resources. It throws `deploy.state.empty-primary` and names the mirror
 * with the highest serial. `allowEmpty` passes the guard. A read failure of an optional mirror goes
 * to `warn` when given.
 */
export async function checkEmptyPrimary(
  primary: Uint8Array | null,
  mirrors: readonly StateMirror[],
  ref: StateRef,
  opts: { allowEmpty?: boolean; warn?: (line: string) => void } = {},
): Promise<void> {
  if (opts.allowEmpty === true) return;
  const { warn } = opts;
  if (primary !== null && parseState(primary).resources > 0) return;
  let found: { mirror: string; serial: number; resources: number } | undefined;
  for (const mirror of mirrors) {
    let copy: { serial: number; resources: number } | null;
    try {
      copy = await newestCopy(mirror, ref);
    } catch (err) {
      if (mirror.required || warn === undefined) throw err;
      warn(`state ${ref.root}: mirror ${mirror.name} cannot be read for the empty-primary check (${errorCode(err)})`);
      continue;
    }
    if (copy !== null && copy.resources > 0 && (found === undefined || copy.serial > found.serial)) found = { mirror: mirror.name, ...copy };
  }
  if (found === undefined) return;
  const restore = `lw deploy state restore ${ref.environment} --root ${ref.root} --from ${found.mirror}`;
  throw new LaunchwrightError(
    'deploy.state.empty-primary',
    `State of root ${ref.root}: the primary store holds no resources, and mirror ${found.mirror} holds serial ${found.serial} with ${found.resources} resources. ` +
      `Restore it with "${restore}", or pass --allow-empty-state for a deliberate new start.`,
    { context: { root: ref.root, environment: ref.environment, mirror: found.mirror, serial: found.serial, command: restore } },
  );
}
