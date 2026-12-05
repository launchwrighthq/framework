import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { isRedirect } from '@launchwrighthq/kernel/fetch';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { missingCapability, notFound } from '../../services/body.mts';
import { assertKey, assertPrefix } from '../../services/keys.mts';
import { DEFAULT_STORAGE_TIMEOUT_MS } from '../../services/s3-config.mts';
import {
  STORAGE_SPEC_VERSION,
  type CopyOptions,
  type ObjectInfo,
  type PresignOptions,
  type PutOptions,
  type StorageBody,
  type StorageDriver,
} from './contract.mts';

/** Config of the `bunny` driver (Bunny Storage REST API). */
export const bunnyConfig = z.strictObject({
  /** The storage zone name. */
  zone: z.string().min(1),
  /** The storage zone password. It goes only into the `AccessKey` header. */
  accessKey: z.string().min(1),
  /** The primary region: `de` (Falkenstein, the default), `uk`, `se`, `ny`, `la`, `sg`, `syd`, `br`, `jh`. */
  region: z.string().regex(/^[a-z]{2,4}$/).default('de'),
  /** Replaces the region host, for example for a proxy. */
  endpoint: z.url().optional(),
  /** Milliseconds until the response headers. A request without them fails with `storage.bunny.request`. */
  timeoutMs: z.number().int().positive().default(DEFAULT_STORAGE_TIMEOUT_MS),
});
export type BunnyConfig = z.infer<typeof bunnyConfig>;

/** One entry of a Bunny Storage directory listing. */
export interface BunnyEntry {
  Path: string;
  ObjectName: string;
  Length: number;
  LastChanged: string;
  IsDirectory: boolean;
  ContentType?: string;
  Checksum?: string | null;
}

/** The API host of a region: `storage.bunnycdn.com` for `de`, else `<region>.storage.bunnycdn.com`. */
export function bunnyHost(region: string): string {
  return region === 'de' ? 'storage.bunnycdn.com' : `${region}.storage.bunnycdn.com`;
}

/**
 * Bunny Storage over its REST API: `https://<region>.storage.bunnycdn.com/<zone>/<path>` with the
 * `AccessKey` header. Bunny has no presign and no server-side copy, so `copy` reads the object
 * and writes it again through this process.
 */
export class BunnyStorageDriver extends BaseDriver implements StorageDriver {
  readonly config: BunnyConfig;
  private readonly base: string;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('bunny', STORAGE_SPEC_VERSION, []);
    this.config = bunnyConfig.parse(cfg);
    const host = this.config.endpoint?.replace(/\/+$/, '') ?? `https://${bunnyHost(this.config.region)}`;
    this.base = `${host}/${encodeURIComponent(this.config.zone)}`;
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  /**
   * Sends one request. No response headers within `timeoutMs` throws `storage.bunny.request`. The
   * body of a response streams with no such limit. A 3xx throws `storage.bunny.redirect`: it is
   * never followed, so the key stays with Bunny.
   */
  private async request(method: string, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('AccessKey', this.config.accessKey);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error(`no response within ${this.config.timeoutMs} ms`)), this.config.timeoutMs);
    let res: Response;
    try {
      res = await this.fetch(`${this.base}/${path}`, { ...init, method, headers, redirect: 'manual', signal: abort.signal });
    } catch (cause) {
      throw new LaunchwrightError('storage.bunny.request', `Bunny Storage ${method} /${path} failed: no response`, {
        cause,
        context: { method, path, timeoutMs: this.config.timeoutMs },
      });
    } finally {
      clearTimeout(timer);
    }
    if (isRedirect(res)) {
      await res.body?.cancel();
      throw new LaunchwrightError('storage.bunny.redirect', `Bunny Storage ${method} /${path} answered a redirect ${res.status}, which is not followed`, {
        context: { method, path, status: res.status },
      });
    }
    return res;
  }

  private unsupported(key: string): LaunchwrightError {
    return new LaunchwrightError('storage.option.unsupported', 'Bunny Storage keeps no metadata and no cache control per object', {
      context: { driver: this.name, key },
    });
  }

  private static async fail(res: Response, method: string, path: string): Promise<never> {
    const text = await res.text();
    throw new LaunchwrightError('storage.bunny.request', `Bunny Storage ${method} /${path} returned ${res.status}`, {
      context: { method, path, status: res.status, body: text.slice(0, 200) },
    });
  }

  async put(key: string, body: StorageBody, opts: PutOptions = {}): Promise<void> {
    assertKey(key);
    if (opts.metadata !== undefined || opts.cacheControl !== undefined) throw this.unsupported(key);
    const headers: Record<string, string> = {
      'Content-Type': opts.contentType ?? 'application/octet-stream',
      ...((opts.providerOptions?.bunny as Record<string, string> | undefined) ?? {}),
    };
    let init: RequestInit & { duplex?: 'half' };
    if (body instanceof Readable) {
      init = { body: Readable.toWeb(body) as unknown as ReadableStream, duplex: 'half', headers };
    } else {
      const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
      headers.Checksum = sha256(bytes).toUpperCase();
      init = { body: bytes, headers };
    }
    const res = await this.request('PUT', key, init);
    if (!res.ok) await BunnyStorageDriver.fail(res, 'PUT', key);
    await res.body?.cancel();
  }

  async get(key: string): Promise<Readable | null> {
    assertKey(key);
    const res = await this.request('GET', key);
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) await BunnyStorageDriver.fail(res, 'GET', key);
    if (res.body === null) return Readable.from([]);
    return Readable.fromWeb(res.body as unknown as WebReadableStream);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    assertKey(key);
    const cut = key.lastIndexOf('/') + 1;
    const name = key.slice(cut);
    for (const entry of await this.listDir(key.slice(0, cut))) {
      if (!entry.IsDirectory && entry.ObjectName === name) return this.info(entry);
    }
    return null;
  }

  async delete(key: string): Promise<void> {
    assertKey(key);
    const res = await this.request('DELETE', key);
    if (res.status === 404) {
      await res.body?.cancel();
      return;
    }
    if (!res.ok) await BunnyStorageDriver.fail(res, 'DELETE', key);
    await res.body?.cancel();
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertPrefix(prefix, true);
    const keys: string[] = [];
    for await (const item of this.list(prefix)) keys.push(item.key);
    for (const key of keys) await this.delete(key);
    return keys.length;
  }

  /**
   * Reads the object and writes it again: Bunny has no server-side copy (`copyServerSide` is
   * false). `opts.metadata` throws `storage.option.unsupported`, and `opts.checksum` changes nothing.
   * The target gets `opts.contentType`, else the content type of the source.
   */
  async copy(from: string, to: string, opts: CopyOptions = {}): Promise<void> {
    assertKey(to);
    if (opts.metadata !== undefined) throw this.unsupported(to);
    const info = await this.head(from);
    const stream = info ? await this.get(from) : null;
    if (!info || !stream) throw notFound(from, this.name);
    const contentType = opts.contentType ?? info.contentType;
    await this.put(to, stream, contentType ? { contentType } : {});
  }

  async *list(prefix: string): AsyncIterable<ObjectInfo> {
    assertPrefix(prefix);
    yield* this.walk(prefix.slice(0, prefix.lastIndexOf('/') + 1), prefix);
  }

  private async *walk(dir: string, prefix: string): AsyncIterable<ObjectInfo> {
    for (const entry of await this.listDir(dir)) {
      const key = `${dir}${entry.ObjectName}`;
      if (entry.IsDirectory) {
        if (`${key}/`.startsWith(prefix) || prefix.startsWith(`${key}/`)) yield* this.walk(`${key}/`, prefix);
      } else if (key.startsWith(prefix)) {
        yield this.info(entry);
      }
    }
  }

  /** The entries of one directory (`dir` is empty or ends with `/`). A missing directory is empty. */
  private async listDir(dir: string): Promise<BunnyEntry[]> {
    const res = await this.request('GET', dir, { headers: { Accept: 'application/json' } });
    if (res.status === 404) {
      await res.body?.cancel();
      return [];
    }
    if (!res.ok) await BunnyStorageDriver.fail(res, 'GET', dir);
    const entries = (await res.json()) as BunnyEntry[];
    return entries.sort((a, b) => (a.ObjectName < b.ObjectName ? -1 : 1));
  }

  private info(entry: BunnyEntry): ObjectInfo {
    const zonePrefix = `/${this.config.zone}/`;
    const dir = entry.Path.startsWith(zonePrefix) ? entry.Path.slice(zonePrefix.length) : entry.Path.replace(/^\//, '');
    return {
      key: `${dir}${entry.ObjectName}`,
      size: entry.Length,
      lastModified: new Date(`${entry.LastChanged.replace(/Z?$/, 'Z')}`),
      ...(entry.ContentType ? { contentType: entry.ContentType } : {}),
      ...(entry.Checksum ? { etag: entry.Checksum } : {}),
    };
  }

  async presign(key: string, _opts: PresignOptions): Promise<string> {
    assertKey(key);
    throw missingCapability(this.name, 'presign');
  }
}
