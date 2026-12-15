// The transfers of a set: a bounded pool, a streaming upload, and a download to `<file>.part` that
// is renamed into place only after its hash checks.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StorageDriver } from '@launchwrighthq/storage';
import { PART_SUFFIX } from './discover.mts';
import { type Digest, Hasher } from './hash.mts';
import type { StoreHandle } from './stores.mts';

/** At most this many transfers run at once. */
export const MAX_TRANSFERS = 8;

/** One item whose work threw. The run goes on with the other items. */
export interface Failure<T> {
  item: T;
  error: unknown;
}

/** Runs `work` on each item, `limit` at a time. Returns every failure; none stops the others. */
export async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<Array<Failure<T>>> {
  const failures: Array<Failure<T>> = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      try {
        await work(item);
      } catch (error) {
        failures.push({ item, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return failures;
}

/**
 * Uploads a body under `key` with its SHA-256 as user metadata. A store that keeps no user metadata
 * gets none, and lists the SHA-256 itself. A file streams, so a large one goes up in parts.
 */
export async function uploadBody(store: StoreHandle, key: string, body: { file: string } | { text: string }, sha256: string): Promise<void> {
  const data = 'file' in body ? createReadStream(body.file) : Buffer.from(body.text, 'utf8');
  const metadata = store.listsSha256 ? {} : { metadata: { sha256 } };
  try {
    await store.driver.put(key, data, { contentType: 'application/octet-stream', ...metadata });
  } catch (cause) {
    throw new LaunchwrightError('assets.upload', `cannot upload ${key}`, { cause, context: { key } });
  }
}

/** The body of `key`. A missing object throws `assets.blob.missing`. */
export async function openObject(driver: StorageDriver, key: string): Promise<Readable> {
  const body = await driver.get(key);
  if (body === null) throw new LaunchwrightError('assets.blob.missing', `the store has no object ${key}`, { context: { key } });
  return body;
}

async function streamTo(body: Readable, part: string): Promise<Digest> {
  const hasher = new Hasher();
  await pipeline(
    body,
    async function* hash(source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        hasher.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(part),
  );
  return hasher.result();
}

/**
 * Writes the object `key` to `target`: first to `<target>.part`, then a rename. With `sha256`, a
 * download with other bytes throws `assets.hash` and leaves `target` as it was. A failure removes
 * the part file.
 */
export async function downloadTo(driver: StorageDriver, key: string, target: string, sha256?: string): Promise<Digest> {
  const part = `${target}${PART_SUFFIX}`;
  try {
    const body = await openObject(driver, key);
    await mkdir(dirname(target), { recursive: true });
    const got = await streamTo(body, part);
    if (sha256 !== undefined && got.sha256 !== sha256) {
      throw new LaunchwrightError('assets.hash', `${key} has the sha256 ${got.sha256}, not ${sha256}`, { context: { key, expected: sha256, got: got.sha256 } });
    }
    await rename(part, target);
    return got;
  } catch (cause) {
    await rm(part, { force: true });
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('assets.download', `cannot download ${key} to ${target}`, { cause, context: { key, target } });
  }
}
