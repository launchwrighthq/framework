import { createHmac, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, link, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BaseDriver, LaunchwrightError, safeEqual, systemClock, z } from '@launchwrighthq/kernel';
import { alreadyExists, missingCapability, notFound, toReadable } from '../../services/body.mts';
import { assertExpiresIn, assertKey, assertPrefix } from '../../services/keys.mts';
import {
  STORAGE_SPEC_VERSION,
  type CopyOptions,
  type ObjectInfo,
  type PresignOptions,
  type PutOptions,
  type StorageBody,
  type StorageDriver,
} from './contract.mts';

/** Config of the `local` driver. */
export const localConfig = z
  .strictObject({
    /** The folder that holds the objects. */
    root: z.string().min(1).default('.lw/storage'),
    /** The URL where the `http` module serves the folder, for example `http://localhost:3000/_storage`. */
    baseUrl: z.url().optional(),
    /** The HMAC key of presigned URLs. At least 32 characters. */
    signingKey: z.string().min(32).optional(),
    /** Python only: the chunk size of `get_stream` when the caller gives none. Default 1048576. */
    streamChunkBytes: z.number().int().positive().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.baseUrl !== undefined && c.signingKey === undefined) {
      ctx.addIssue({ code: 'custom', path: ['signingKey'], message: 'baseUrl needs a signingKey for presigned URLs' });
    }
    if (c.signingKey !== undefined && c.baseUrl === undefined) {
      ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: 'signingKey needs a baseUrl for presigned URLs' });
    }
  });
export type LocalConfig = z.infer<typeof localConfig>;

/** Folders under the root that hold no objects. A key that starts with one throws `storage.key.invalid`. */
const META_DIR = '.lw-meta';
const TMP_DIR = '.lw-tmp';
const RESERVED = new Set([META_DIR, TMP_DIR]);

/** `assertKey`, and refuses a key in a folder of the driver. */
function assertObjectKey(key: string): string {
  assertKey(key);
  const first = key.split('/', 1)[0] ?? '';
  if (RESERVED.has(first)) {
    throw new LaunchwrightError('storage.key.invalid', `"${key}" is in the folder ${first} of the local driver`, { context: { key } });
  }
  return key;
}

/** The query parameters of a local presigned URL. */
export const LOCAL_PARAMS = {
  contentType: 'X-Lw-Content-Type',
  expires: 'X-Lw-Expires',
  method: 'X-Lw-Method',
  signature: 'X-Lw-Signature',
} as const;

interface LocalMeta {
  contentType?: string;
  cacheControl?: string;
  metadata?: Record<string, string>;
}

/** What a valid local presigned URL allows. */
export interface LocalGrant {
  key: string;
  method: 'GET' | 'PUT';
  expiresAt: Date;
  /** PUT: the content type that the upload must send. */
  contentType?: string;
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

/** Tries of a write whose folder a delete by prefix of another caller removes at the same time. */
const FOLDER_ATTEMPTS = 5;

/** Makes the folder of `file` and runs `write`. Runs both again when the folder went away between them. */
async function inFolder(file: string, write: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await mkdir(dirname(file), { recursive: true });
      await write();
      return;
    } catch (cause) {
      if (!isMissing(cause) || attempt >= FOLDER_ATTEMPTS) throw cause;
    }
  }
}

function ioError(op: string, key: string, cause: unknown): LaunchwrightError {
  return new LaunchwrightError('storage.local.io', `Local storage cannot ${op} "${key}"`, { cause, context: { key } });
}

/** The HMAC-SHA256 of one grant, in hex. The Python driver signs the same string. */
export function localSignature(secret: string, method: string, key: string, expires: number, contentType = ''): string {
  return createHmac('sha256', secret).update(`${method}\n${key}\n${expires}\n${contentType}`).digest('hex');
}

/** Builds a local presigned URL. The query parameters are in name order. */
export function localPresignedUrl(
  baseUrl: string,
  secret: string,
  key: string,
  method: 'GET' | 'PUT',
  expires: number,
  contentType?: string,
): string {
  const params: Array<[string, string]> = [];
  if (contentType !== undefined) params.push([LOCAL_PARAMS.contentType, contentType]);
  params.push([LOCAL_PARAMS.expires, String(expires)]);
  params.push([LOCAL_PARAMS.method, method]);
  params.push([LOCAL_PARAMS.signature, localSignature(secret, method, key, expires, contentType)]);
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `${baseUrl.replace(/\/+$/, '')}/${key}?${query}`;
}

/**
 * Checks a local presigned URL for the object `key`. The `http` module calls it before it serves
 * or accepts the object. Returns the grant, or null when the URL is for another key, has expired,
 * has another method than `opts.method`, or has a bad signature.
 */
export function verifyLocalSignature(
  url: string | URL,
  key: string,
  opts: { secret: string; method?: 'GET' | 'PUT'; now?: Date },
): LocalGrant | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new LaunchwrightError('storage.local.url', 'The presigned URL cannot be parsed', { cause });
  }
  const q = parsed.searchParams;
  const method = q.get(LOCAL_PARAMS.method);
  const expiresText = q.get(LOCAL_PARAMS.expires);
  const signature = q.get(LOCAL_PARAMS.signature);
  const contentType = q.get(LOCAL_PARAMS.contentType) ?? undefined;
  if (method !== 'GET' && method !== 'PUT') return null;
  if (opts.method !== undefined && opts.method !== method) return null;
  if (expiresText === null || !/^[0-9]{1,12}$/.test(expiresText) || signature === null) return null;
  if (!parsed.pathname.endsWith(`/${key}`)) return null;
  const expires = Number(expiresText);
  const now = Math.floor((opts.now ?? systemClock.date()).getTime() / 1000);
  if (now > expires) return null;
  if (!safeEqual(signature, localSignature(opts.secret, method, key, expires, contentType))) return null;
  return { key, method, expiresAt: new Date(expires * 1000), ...(contentType !== undefined ? { contentType } : {}) };
}

/**
 * Objects as files under a root folder. Metadata sits in `<root>/.lw-meta/<key>.json`.
 * With `baseUrl` and `signingKey`, `presign` gives HMAC-signed URLs that the `http` module serves.
 */
export class LocalStorageDriver extends BaseDriver implements StorageDriver {
  readonly config: LocalConfig;
  private readonly root: string;
  private readonly clock: () => Date;

  constructor(cfg: Record<string, unknown>, deps: { clock?: () => Date } = {}) {
    const config = localConfig.parse(cfg);
    const caps = ['copyServerSide', 'stream', 'conditionalPut', ...(config.baseUrl !== undefined ? ['presign'] : [])];
    super('local', STORAGE_SPEC_VERSION, caps);
    this.config = config;
    this.root = resolve(config.root);
    this.clock = deps.clock ?? (() => systemClock.date());
  }

  /** The file of a key. */
  path(key: string): string {
    return join(this.root, ...assertObjectKey(key).split('/'));
  }

  private metaPath(key: string): string {
    return `${join(this.root, META_DIR, ...key.split('/'))}.json`;
  }

  async put(key: string, body: StorageBody, opts: PutOptions = {}): Promise<void> {
    const file = this.path(key);
    const tmp = join(this.root, TMP_DIR, randomUUID());
    try {
      await mkdir(dirname(tmp), { recursive: true });
      await pipeline(toReadable(body), createWriteStream(tmp));
      await this.place(tmp, file, key, opts.ifAbsent === true);
      const meta: LocalMeta = {
        ...(opts.contentType !== undefined ? { contentType: opts.contentType } : {}),
        ...(opts.cacheControl !== undefined ? { cacheControl: opts.cacheControl } : {}),
        ...(opts.metadata !== undefined ? { metadata: opts.metadata } : {}),
      };
      await this.writeMeta(key, meta);
    } catch (cause) {
      await rm(tmp, { force: true });
      if (cause instanceof LaunchwrightError) throw cause;
      throw ioError('write', key, cause);
    }
  }

  /**
   * Moves the written temp file to the file of the key. With `ifAbsent`, `link` creates the file
   * only when no file has its name, so two writers never both pass.
   */
  private async place(tmp: string, file: string, key: string, ifAbsent: boolean): Promise<void> {
    if (!ifAbsent) {
      await inFolder(file, () => rename(tmp, file));
      return;
    }
    try {
      await inFolder(file, () => link(tmp, file));
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST') throw alreadyExists(key, this.name);
      throw cause;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async get(key: string): Promise<Readable | null> {
    const file = this.path(key);
    try {
      const info = await stat(file);
      if (!info.isFile()) return null;
    } catch (cause) {
      if (isMissing(cause)) return null;
      throw ioError('read', key, cause);
    }
    return createReadStream(file);
  }

  /** The file as a read stream: `get` already reads the file as the caller reads. */
  async getStream(key: string): Promise<Readable | null> {
    return this.get(key);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const file = this.path(key);
    try {
      const info = await stat(file, { bigint: true });
      if (!info.isFile()) return null;
      const meta = await this.readMeta(key);
      return {
        key,
        size: Number(info.size),
        etag: `${info.mtimeNs.toString(16)}-${info.size.toString(16)}`,
        lastModified: info.mtime,
        ...(meta.contentType !== undefined ? { contentType: meta.contentType } : {}),
        ...(meta.metadata !== undefined ? { metadata: meta.metadata } : {}),
      };
    } catch (cause) {
      if (isMissing(cause)) return null;
      throw ioError('read', key, cause);
    }
  }

  async delete(key: string): Promise<void> {
    const file = this.path(key);
    try {
      await rm(file, { force: true });
      await rm(this.metaPath(key), { force: true });
    } catch (cause) {
      throw ioError('delete', key, cause);
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertPrefix(prefix, true);
    const keys: string[] = [];
    for await (const item of this.list(prefix)) keys.push(item.key);
    for (const key of keys) await this.delete(key);
    await this.prune(keys.flatMap((key) => [this.path(key), this.metaPath(key)]));
    return keys.length;
  }

  /** Removes the folders of `files` that are empty, and their parents, up to the root. */
  private async prune(files: string[]): Promise<void> {
    for (const start of new Set(files.map((file) => dirname(file)))) {
      for (let dir = start; dir !== this.root; dir = dirname(dir)) {
        try {
          await rmdir(dir);
        } catch (cause) {
          if (isMissing(cause)) continue;
          if (['ENOTEMPTY', 'EEXIST'].includes((cause as NodeJS.ErrnoException).code ?? '')) break;
          throw ioError('remove the folder', dir, cause);
        }
      }
    }
  }

  async copy(from: string, to: string, opts: CopyOptions = {}): Promise<void> {
    const source = this.path(from);
    const target = this.path(to);
    const tmp = join(this.root, TMP_DIR, randomUUID());
    try {
      const meta = await this.readMeta(from);
      await mkdir(dirname(tmp), { recursive: true });
      await copyFile(source, tmp);
      await this.place(tmp, target, to, false);
      await this.writeMeta(to, {
        ...meta,
        ...(opts.metadata !== undefined ? { metadata: { ...opts.metadata } } : {}),
        ...(opts.contentType !== undefined ? { contentType: opts.contentType } : {}),
      });
    } catch (cause) {
      await rm(tmp, { force: true });
      if (isMissing(cause)) throw notFound(from, this.name);
      throw ioError('copy', from, cause);
    }
  }

  async *list(prefix: string): AsyncIterable<ObjectInfo> {
    assertPrefix(prefix);
    const cut = prefix.lastIndexOf('/') + 1;
    const start = prefix.slice(0, cut);
    if (RESERVED.has(start.split('/', 1)[0] ?? '')) return;
    yield* this.walk(start === '' ? this.root : join(this.root, ...start.slice(0, -1).split('/')), start, prefix);
  }

  private async *walk(dir: string, keyDir: string, prefix: string): AsyncIterable<ObjectInfo> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (cause) {
      if (isMissing(cause)) return;
      throw ioError('list', keyDir, cause);
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (keyDir === '' && RESERVED.has(entry.name)) continue;
      const key = `${keyDir}${entry.name}`;
      if (entry.isDirectory()) {
        if (`${key}/`.startsWith(prefix) || prefix.startsWith(`${key}/`)) yield* this.walk(join(dir, entry.name), `${key}/`, prefix);
      } else if (entry.isFile() && key.startsWith(prefix)) {
        const info = await this.head(key);
        if (info) yield info;
      }
    }
  }

  async presign(key: string, opts: PresignOptions): Promise<string> {
    assertObjectKey(key);
    assertExpiresIn(opts.expiresIn);
    const { baseUrl, signingKey } = this.config;
    if (baseUrl === undefined || signingKey === undefined) throw missingCapability(this.name, 'presign');
    const expires = Math.floor(this.clock().getTime() / 1000) + opts.expiresIn;
    const contentType = opts.method === 'PUT' ? opts.contentType : undefined;
    return localPresignedUrl(baseUrl, signingKey, key, opts.method, expires, contentType);
  }

  /** Checks a URL that `presign` of this driver made. See `verifyLocalSignature`. */
  verify(url: string | URL, key: string, opts: { method?: 'GET' | 'PUT'; now?: Date } = {}): LocalGrant | null {
    if (this.config.signingKey === undefined) throw missingCapability(this.name, 'presign');
    return verifyLocalSignature(url, key, { ...opts, secret: this.config.signingKey });
  }

  private async readMeta(key: string): Promise<LocalMeta> {
    try {
      return JSON.parse(await readFile(this.metaPath(key), 'utf8')) as LocalMeta;
    } catch (cause) {
      if (isMissing(cause)) return {};
      throw ioError('read the metadata of', key, cause);
    }
  }

  private async writeMeta(key: string, meta: LocalMeta): Promise<void> {
    const file = this.metaPath(key);
    if (Object.keys(meta).length === 0) {
      await rm(file, { force: true });
      return;
    }
    const tmp = join(this.root, TMP_DIR, randomUUID());
    try {
      await mkdir(dirname(tmp), { recursive: true });
      await writeFile(tmp, JSON.stringify(meta));
      await inFolder(file, () => rename(tmp, file));
    } finally {
      await rm(tmp, { force: true });
    }
  }
}
