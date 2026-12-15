// The run store in a bucket, through a storage driver of the optional peer @launchwrighthq/storage.
import type { Readable } from 'node:stream';
import { BaseDriver, LaunchwrightError, messageOf, optionalPeer, z } from '@launchwrighthq/kernel';
import { type LockHolder, newestRuns, type RunRecord } from '../../services/run-record.mts';
import { lockedError, parseRecord, refuseYoungLock, RUN_STORE_SPEC_VERSION, type RunLock, type RunLog, type RunStore, storeError, storeName } from './contract.mts';

const STORAGE_PEER = '@launchwrighthq/storage';

/** The calls of a `StorageDriver` of `@launchwrighthq/storage` that the store makes. */
export interface RunObjects {
  readonly name: string;
  supports(capability: string): boolean;
  put(key: string, body: string, opts?: { contentType?: string; ifAbsent?: boolean }): Promise<void>;
  get(key: string): Promise<Readable | null>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  list(prefix: string): AsyncIterable<{ key: string }>;
}

/** The part of `@launchwrighthq/storage` that the store loads. */
interface StoragePeer {
  DeferredS3StorageDriver: new (cfg: Record<string, unknown>) => RunObjects;
}

const PREFIX = /^[A-Za-z0-9][A-Za-z0-9._=-]*(\/[A-Za-z0-9][A-Za-z0-9._=-]*)*$/;
const storageKey = z.unknown().optional();

/**
 * Config of the `s3` run store: `prefix` and the keys of the storage module's `s3` driver. The
 * store checks the bucket and the credential pair when it is built, and that driver checks the
 * other keys on the first call of a run.
 */
export const s3RunStoreConfig = z.strictObject({
  /** The folder of the store in the bucket. */
  prefix: z.string().regex(PREFIX).default('deploy-runs'),
  bucket: storageKey,
  region: storageKey,
  endpoint: storageKey,
  forcePathStyle: storageKey,
  credentials: storageKey,
  accessKeyId: storageKey,
  secretAccessKey: storageKey,
  sessionToken: storageKey,
  partSize: storageKey,
  timeoutMs: storageKey,
});

/** The storage `s3` driver of the config. Throws `deploy.run.store` when the peer is absent or refuses the keys. */
async function storageOf(keys: Record<string, unknown>): Promise<RunObjects> {
  let peer: StoragePeer | undefined;
  try {
    peer = await optionalPeer<StoragePeer>(STORAGE_PEER, () => import(/* @vite-ignore */ STORAGE_PEER) as Promise<StoragePeer>);
    if (peer !== undefined) return new peer.DeferredS3StorageDriver(keys);
  } catch (e) {
    throw storeError('s3', `the storage s3 driver refuses deploy.runStore.drivers.s3: ${messageOf(e)}`, { cause: e });
  }
  throw storeError('s3', `the s3 run store needs the package ${STORAGE_PEER}. Add it to the project.`);
}

const CONFIG_PATH = 'deploy.runStore.drivers.s3';
const isSet = (v: unknown): boolean => typeof v === 'string' && v !== '';

/**
 * The first storage key that the config lacks: `bucket`, then the other key of an access key
 * pair. `credentials: "static"` needs both keys. Without keys, the storage driver uses the AWS
 * credential chain. An empty value, as an empty env key gives, counts as not set.
 */
function missingStorageKey(storage: Record<string, unknown>): string | undefined {
  if (!isSet(storage.bucket)) return 'bucket';
  const id = isSet(storage.accessKeyId);
  const secret = isSet(storage.secretAccessKey);
  if (storage.credentials === 'static' || id !== secret) {
    if (!id) return 'accessKeyId';
    if (!secret) return 'secretAccessKey';
  }
  return undefined;
}

/** Throws `deploy.run.store` that names the first storage key that the config lacks. */
function checkStorageKeys(storage: Record<string, unknown>): void {
  const key = missingStorageKey(storage);
  if (key === undefined) return;
  throw storeError('s3', `${CONFIG_PATH}.${key} is not set. Set it in the deploy config section before the run.`, { context: { key: `${CONFIG_PATH}.${key}` } });
}

/** Refuses a storage driver that cannot create an object only when it is absent: the lock needs it. */
function checked(objects: RunObjects): RunObjects {
  if (objects.supports('conditionalPut')) return objects;
  throw storeError('s3', `the storage driver ${objects.name} lacks the capability conditionalPut, which the lock needs`, { context: { storage: objects.name } });
}

async function textOf(stream: Readable | null): Promise<string | null> {
  if (stream === null) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

/** The object keys of the store, and the storage calls that turn a storage failure into `deploy.run.store`. */
class S3Bucket {
  private loaded: Promise<RunObjects> | undefined;

  constructor(
    readonly prefix: string,
    private readonly load: () => Promise<RunObjects>,
  ) {}

  env(environment: string): string {
    return `${this.prefix}/${storeName('environment', environment)}/`;
  }

  lock(environment: string): string {
    return `${this.env(environment)}lock.json`;
  }

  run(environment: string, run: string): string {
    return `${this.env(environment)}runs/${storeName('run', run)}/`;
  }

  final(environment: string, run: string): string {
    return `${this.env(environment)}log/${storeName('run', run)}.json`;
  }

  /** Runs `work` on the storage driver. A failure that is not a `deploy.*` error becomes `deploy.run.store`. */
  async use<T>(what: string, context: Record<string, unknown>, work: (objects: RunObjects) => Promise<T>): Promise<T> {
    this.loaded ??= this.load().then(checked);
    const objects = await this.loaded;
    try {
      return await work(objects);
    } catch (e) {
      if (e instanceof LaunchwrightError && e.code.startsWith('deploy.')) throw e;
      throw storeError('s3', `cannot ${what}: ${messageOf(e)}`, { cause: e, context });
    }
  }

  text(key: string): Promise<string | null> {
    return this.use(`read ${key}`, { key }, async (o) => textOf(await o.get(key)));
  }

  async keys(prefix: string): Promise<string[]> {
    return this.use(`list ${prefix}`, { prefix }, async (o) => {
      const found: string[] = [];
      for await (const item of o.list(prefix)) found.push(item.key);
      return found.sort();
    });
  }

  /** The run ids that hold an object under `runs/` of the environment, newest first. */
  async runIds(environment: string): Promise<string[]> {
    const folder = `${this.env(environment)}runs/`;
    const ids = (await this.keys(folder)).map((key) => key.slice(folder.length).split('/')[0] ?? '');
    return [...new Set(ids)].filter((id) => id !== '').sort((a, b) => b.localeCompare(a));
  }
}

/** The holder in the text of lock object `key`. Throws `deploy.run.lock-read` for another text. */
function holderOf(text: string, key: string): LockHolder {
  const unreadable = (cause?: unknown): LaunchwrightError =>
    new LaunchwrightError('deploy.run.lock-read', `the lock ${key} holds no run, host, commit and start time. Delete the object.`, { ...(cause === undefined ? {} : { cause }), context: { key } });
  let h: Record<string, unknown>;
  try {
    h = JSON.parse(text) as Record<string, unknown>;
  } catch (cause) {
    throw unreadable(cause);
  }
  if ([h.run, h.host, h.commit, h.startedAt].every((v) => typeof v === 'string')) return h as unknown as LockHolder;
  throw unreadable();
}

/** One run per environment, held by `<env>/lock.json`, which a put with `ifAbsent` creates. */
class S3RunLock implements RunLock {
  constructor(private readonly bucket: S3Bucket) {}

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    const key = this.bucket.lock(environment);
    // Two tries: the holder can release between the refused put and the read of its lock.
    for (let attempt = 0; attempt < 2; attempt++) {
      const taken = await this.bucket.use(`take the lock ${key}`, { environment, key }, (o) =>
        o.put(key, JSON.stringify(holder), { contentType: 'application/json', ifAbsent: true }).then(
          () => true,
          (e: unknown) => {
            if (e instanceof LaunchwrightError && e.code === 'storage.exists') return false;
            throw e;
          },
        ),
      );
      if (taken) return;
      const text = await this.bucket.text(key);
      if (text !== null) throw lockedError(environment, holderOf(text, key));
    }
    throw storeError('s3', `the lock ${key} changed hands twice while this run read it`, { context: { environment, key } });
  }

  async release(environment: string, run: string): Promise<void> {
    const key = this.bucket.lock(environment);
    const text = await this.bucket.text(key);
    if (text === null || holderOf(text, key).run !== run) return;
    await this.bucket.use(`delete the lock ${key}`, { environment, key }, (o) => o.delete(key));
  }

  async break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null> {
    const key = this.bucket.lock(environment);
    const text = await this.bucket.text(key);
    if (text === null) return null;
    const held = holderOf(text, key);
    refuseYoungLock(environment, held, olderThanMs, now);
    await this.bucket.use(`delete the lock ${key}`, { environment, key }, (o) => o.delete(key));
    return held;
  }
}

/**
 * The final records in `<env>/log/<run>.json`, one object per run, which `prune` keeps. `append`
 * also writes the final `runs/<run>/run.json`.
 */
class S3RunLog implements RunLog {
  constructor(
    private readonly bucket: S3Bucket,
    private readonly writeRecord: (environment: string, record: RunRecord) => Promise<void>,
  ) {}

  async append(environment: string, record: RunRecord): Promise<void> {
    const key = this.bucket.final(environment, record.run);
    try {
      await this.bucket.use(`write ${key}`, { environment, run: record.run }, (o) => o.put(key, `${JSON.stringify(record)}\n`, { contentType: 'application/json' }));
      await this.writeRecord(environment, record);
    } catch (e) {
      if (e instanceof LaunchwrightError && e.code === 'deploy.run.store-name') throw e;
      throw new LaunchwrightError('deploy.run.log', `cannot append run ${record.run} to ${key}: ${messageOf(e)}`, { cause: e, context: { environment, key, run: record.run } });
    }
  }

  async read(environment: string): Promise<RunRecord[]> {
    const records: RunRecord[] = [];
    for (const key of await this.bucket.keys(`${this.bucket.env(environment)}log/`)) {
      const text = await this.bucket.text(key);
      if (text !== null) records.push(parseRecord(text, key));
    }
    return records;
  }
}

/**
 * A run store in a bucket: `<prefix>/<env>/lock.json`, `<prefix>/<env>/runs/<run>/` with
 * `run.json` and `logs/<step>.log`, and the final records in `<prefix>/<env>/log/`. The storage
 * driver needs the capability `conditionalPut`. Without `deps.storage`, the store checks the
 * bucket and the credential pair of the config when it is built, and loads the `s3` driver of
 * `@launchwrighthq/storage` with those keys on its first call.
 */
export class S3RunStore extends BaseDriver implements RunStore {
  readonly lock: RunLock;
  readonly log: RunLog;
  private readonly bucket: S3Bucket;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(cfg: Record<string, unknown>, deps: { storage?: RunObjects } = {}) {
    super('s3', RUN_STORE_SPEC_VERSION, ['shared']);
    const { prefix, ...storage } = s3RunStoreConfig.parse(cfg);
    if (deps.storage === undefined) checkStorageKeys(storage);
    const given = deps.storage === undefined ? undefined : checked(deps.storage);
    this.bucket = new S3Bucket(prefix, given === undefined ? () => storageOf(storage) : async () => given);
    this.lock = new S3RunLock(this.bucket);
    this.log = new S3RunLog(this.bucket, (environment, record) => this.write(environment, record));
  }

  /** None: the bucket and its credentials come from the config section, not from the run keys. */
  requires(): string[] {
    return [];
  }

  async write(environment: string, record: RunRecord): Promise<void> {
    const key = `${this.bucket.run(environment, record.run)}run.json`;
    await this.serial(key, () => this.bucket.use(`write ${key}`, { environment, run: record.run }, (o) => o.put(key, `${JSON.stringify(record, null, 2)}\n`, { contentType: 'application/json' })));
  }

  async writeLog(environment: string, run: string, step: string, text: string): Promise<void> {
    const key = `${this.bucket.run(environment, run)}logs/${storeName('step', step)}.log`;
    await this.serial(key, () => this.bucket.use(`write ${key}`, { environment, run, step }, (o) => o.put(key, text, { contentType: 'text/plain; charset=utf-8' })));
  }

  async runs(environment: string, limit: number): Promise<RunRecord[]> {
    const live: RunRecord[] = [];
    for (const run of (await this.bucket.runIds(environment)).slice(0, Math.max(0, limit))) {
      const key = `${this.bucket.run(environment, run)}run.json`;
      const text = await this.bucket.text(key);
      if (text !== null) live.push(parseRecord(text, key));
    }
    return newestRuns(live, await this.log.read(environment), limit);
  }

  async stepLog(environment: string, run: string, step: string): Promise<string | null> {
    return this.bucket.text(`${this.bucket.run(environment, run)}logs/${storeName('step', step)}.log`);
  }

  async environments(): Promise<string[]> {
    const root = `${this.bucket.prefix}/`;
    const names = new Set<string>();
    for (const key of await this.bucket.keys(root)) {
      const [env, kind] = key.slice(root.length).split('/');
      if (env !== undefined && (kind === 'log' || kind === 'runs')) names.add(env);
    }
    return [...names].sort();
  }

  async prune(environment: string, keep: number): Promise<string[]> {
    const old = (await this.bucket.runIds(environment)).slice(Math.max(0, keep));
    for (const run of old) {
      const folder = this.bucket.run(environment, run);
      await this.bucket.use(`delete ${folder}`, { environment, run }, (o) => o.deletePrefix(folder));
    }
    return old;
  }

  /** Runs the writes of one object in call order. */
  private serial(key: string, work: () => Promise<void>): Promise<void> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(work);
    // The queue only orders the calls. The caller of each call gets its own result or error.
    this.queues.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }
}
