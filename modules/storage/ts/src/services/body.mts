import { Readable } from 'node:stream';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StorageBody } from '../drivers/storage/contract.mts';

/** Reads a whole stream into one buffer. */
export async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** The bytes of a body. A stream is read to its end. */
export async function toBytes(body: StorageBody): Promise<Buffer> {
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof Readable) return readAll(body);
  throw new LaunchwrightError('storage.body.invalid', 'A body is a Uint8Array, a string or a Readable stream');
}

/** A body as a stream. */
export function toReadable(body: StorageBody): Readable {
  if (body instanceof Readable) return body;
  if (typeof body === 'string') return Readable.from([Buffer.from(body, 'utf8')]);
  if (body instanceof Uint8Array) return Readable.from([Buffer.from(body)]);
  throw new LaunchwrightError('storage.body.invalid', 'A body is a Uint8Array, a string or a Readable stream');
}

/** Reads an object body to a string, or returns null for a missing object. */
export async function readText(stream: Readable | null): Promise<string | null> {
  return stream === null ? null : (await readAll(stream)).toString('utf8');
}

/** The error `storage.not_found` for a missing key. */
export function notFound(key: string, driver: string): LaunchwrightError {
  return new LaunchwrightError('storage.not_found', `No object "${key}" in storage driver "${driver}"`, {
    context: { key, driver },
  });
}

/** The error `storage.exists` for a put with `ifAbsent` of a key that an object already has. */
export function alreadyExists(key: string, driver: string): LaunchwrightError {
  return new LaunchwrightError('storage.exists', `An object "${key}" already exists in storage driver "${driver}"`, {
    context: { key, driver },
  });
}

/** The error `storage.capability.missing` for a driver that lacks a capability. */
export function missingCapability(driver: string, capability: string): LaunchwrightError {
  return new LaunchwrightError(
    'storage.capability.missing',
    `Storage driver "${driver}" lacks the capability "${capability}"`,
    { context: { driver, capability } },
  );
}
