import type { Readable } from 'node:stream';
import type { Driver } from '@launchwrighthq/kernel';

/** The version of the StorageDriver interface. A breaking change bumps it. */
export const STORAGE_SPEC_VERSION = '1';

/**
 * The smallest part that S3 accepts in a multipart upload: 5 MiB. Only the last part may be
 * smaller. S3 refuses a smaller part at CompleteMultipartUpload with `EntityTooSmall`.
 */
export const MIN_PART_SIZE = 5 * 1024 * 1024;

/**
 * Optional abilities of a storage driver.
 * - `presign`: `presign()` gives a URL that a client uses without credentials.
 * - `multipart`: `put()` sends a large stream in parts.
 * - `copyServerSide`: `copy()` does not move the bytes through this process.
 * - `stream`: `getStream()` gives the body as it arrives and never holds the whole object.
 * - `conditionalPut`: `put()` with `ifAbsent` writes only when no object has the key, in one step
 *   that two writers cannot both pass.
 */
export type StorageCapability = 'presign' | 'multipart' | 'copyServerSide' | 'stream' | 'conditionalPut';

/** An object body. A string is written as UTF-8. */
export type StorageBody = Uint8Array | string | Readable;

export interface PutOptions {
  contentType?: string;
  cacheControl?: string;
  /** User metadata. Names are lower case. */
  metadata?: Record<string, string>;
  /** Escape hatch: `{ <driver>: { ... } }`. The named driver merges its entry into the request. */
  providerOptions?: Record<string, Record<string, unknown>>;
  /**
   * Writes only when no object has the key, and throws `storage.exists` when one has. Needs the
   * capability `conditionalPut`. A driver without it throws `storage.capability.missing`.
   */
  ifAbsent?: boolean;
}

export interface CopyOptions {
  /**
   * The user metadata of the target. Absent: the target keeps the metadata of the source. The
   * cache control comes from the source in both cases.
   */
  metadata?: Record<string, string>;
  /** The content type of the target. Absent: the target keeps the content type of the source. */
  contentType?: string;
  /**
   * Default true: a store that computes checksums (`s3`) computes a SHA-256 of the target. A copy
   * in parts (`s3` above 5 GiB) gets one SHA-256 per part (`COMPOSITE`), not one of the whole
   * object. False sends no checksum request, for a store that refuses one. Other drivers ignore it.
   */
  checksum?: boolean;
}

export interface ObjectInfo {
  key: string;
  size: number;
  contentType?: string;
  etag?: string;
  lastModified?: Date;
  metadata?: Record<string, string>;
}

export interface PresignOptions {
  method: 'GET' | 'PUT';
  /** The life of the URL in seconds, 1 to 604800. */
  expiresIn: number;
  /** PUT only: the content type that the upload must send. A driver that can sign it does so. */
  contentType?: string;
}

/** An object store. Keys follow the `key` rule of `contracts/storage-keys.schema.json`. */
export interface StorageDriver extends Driver {
  put(key: string, body: StorageBody, opts?: PutOptions): Promise<void>;
  /** The object body as a stream, or null when the key does not exist. */
  get(key: string): Promise<Readable | null>;
  /**
   * The object body as a stream that reads from the file or the connection as the caller reads, or
   * null when the key does not exist. A driver with the capability `stream` has it.
   */
  getStream?(key: string): Promise<Readable | null>;
  /** The object facts, or null when the key does not exist. */
  head(key: string): Promise<ObjectInfo | null>;
  /** Deletes one object. A missing key is not an error. */
  delete(key: string): Promise<void>;
  /** Deletes every object whose key starts with `prefix`. Returns the number of deleted objects. */
  deletePrefix(prefix: string): Promise<number>;
  /** Copies one object. Throws `storage.not_found` when `from` does not exist. */
  copy(from: string, to: string, opts?: CopyOptions): Promise<void>;
  /** Every object whose key starts with `prefix`. The order is not fixed. */
  list(prefix: string): AsyncIterable<ObjectInfo>;
  /** A URL for one request without credentials. Needs the capability `presign`. */
  presign(key: string, opts: PresignOptions): Promise<string>;
}
