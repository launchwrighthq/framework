import type { Readable } from 'node:stream';
import { BaseDriver, systemClock } from '@launchwrighthq/kernel';
import { alreadyExists, notFound, toBytes, toReadable } from '../../services/body.mts';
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

interface FakeObject {
  bytes: Buffer;
  contentType?: string;
  metadata?: Record<string, string>;
  lastModified: Date;
}

/**
 * An in-memory store for tests. It has every capability.
 * `presign` gives `https://fake-storage.invalid/<key>?X-Fake-Method=<m>&X-Fake-Expires=<unix>`.
 */
export class FakeStorageDriver extends BaseDriver implements StorageDriver {
  readonly objects = new Map<string, FakeObject>();
  private readonly clock: () => Date;

  constructor(_cfg: Record<string, unknown> = {}, deps: { clock?: () => Date } = {}) {
    super('fake', STORAGE_SPEC_VERSION, ['presign', 'multipart', 'copyServerSide', 'conditionalPut']);
    this.clock = deps.clock ?? (() => systemClock.date());
  }

  async put(key: string, body: StorageBody, opts: PutOptions = {}): Promise<void> {
    assertKey(key);
    const bytes = await toBytes(body);
    if (opts.ifAbsent === true && this.objects.has(key)) throw alreadyExists(key, this.name);
    this.objects.set(key, {
      bytes,
      ...(opts.contentType !== undefined ? { contentType: opts.contentType } : {}),
      ...(opts.metadata !== undefined ? { metadata: { ...opts.metadata } } : {}),
      lastModified: this.clock(),
    });
  }

  async get(key: string): Promise<Readable | null> {
    const o = this.objects.get(assertKey(key));
    return o ? toReadable(Buffer.from(o.bytes)) : null;
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const o = this.objects.get(assertKey(key));
    return o ? this.info(key, o) : null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(assertKey(key));
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertPrefix(prefix, true);
    let n = 0;
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        n += 1;
      }
    }
    return n;
  }

  async copy(from: string, to: string, opts: CopyOptions = {}): Promise<void> {
    const o = this.objects.get(assertKey(from));
    assertKey(to);
    if (!o) throw notFound(from, this.name);
    const metadata = opts.metadata !== undefined ? { metadata: { ...opts.metadata } } : {};
    const contentType = opts.contentType !== undefined ? { contentType: opts.contentType } : {};
    this.objects.set(to, { ...o, ...metadata, ...contentType, bytes: Buffer.from(o.bytes), lastModified: this.clock() });
  }

  async *list(prefix: string): AsyncIterable<ObjectInfo> {
    assertPrefix(prefix);
    for (const [key, o] of [...this.objects.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (key.startsWith(prefix)) yield this.info(key, o);
    }
  }

  async presign(key: string, opts: PresignOptions): Promise<string> {
    assertKey(key);
    assertExpiresIn(opts.expiresIn);
    const expires = Math.floor(this.clock().getTime() / 1000) + opts.expiresIn;
    const url = new URL(`https://fake-storage.invalid/${key}`);
    if (opts.method === 'PUT' && opts.contentType !== undefined) url.searchParams.set('X-Fake-Content-Type', opts.contentType);
    url.searchParams.set('X-Fake-Expires', String(expires));
    url.searchParams.set('X-Fake-Method', opts.method);
    return url.toString();
  }

  private info(key: string, o: FakeObject): ObjectInfo {
    return {
      key,
      size: o.bytes.byteLength,
      lastModified: o.lastModified,
      ...(o.contentType !== undefined ? { contentType: o.contentType } : {}),
      ...(o.metadata !== undefined ? { metadata: { ...o.metadata } } : {}),
    };
  }
}
