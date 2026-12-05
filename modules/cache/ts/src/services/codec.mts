import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

/** Encodes a cache value as JSON. Throws `cache.invalid` for a value that JSON cannot hold. */
export function encode(value: unknown): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (cause) {
    throw new LaunchwrightError('cache.invalid', `The cache cannot store this value: ${messageOf(cause)}`, { cause });
  }
  if (text === undefined) {
    throw new LaunchwrightError('cache.invalid', `The cache cannot store a value of type ${typeof value}.`);
  }
  return text;
}

/** Decodes a stored JSON value. Throws `cache.decode` for text that is not JSON. */
export function decode<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new LaunchwrightError('cache.decode', `A cached value is not JSON: ${messageOf(cause)}`, { cause });
  }
}

/** Throws `cache.invalid` unless `ttlMs` is undefined or a positive integer. */
export function checkTtl(ttlMs: number | undefined): void {
  if (ttlMs !== undefined && !(Number.isSafeInteger(ttlMs) && ttlMs > 0)) {
    throw new LaunchwrightError('cache.invalid', `ttlMs must be a positive integer, not ${String(ttlMs)}.`);
  }
}

/** Throws `cache.invalid` unless `by` is a safe integer. */
export function checkBy(by: number): void {
  if (!Number.isSafeInteger(by)) {
    throw new LaunchwrightError('cache.invalid', `incr needs an integer step, not ${String(by)}.`);
  }
}

/** The integer in a stored value. Throws `cache.command` when the value is not an integer. */
export function integerOf(text: string): number {
  const n = decode<unknown>(text);
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
    throw new LaunchwrightError('cache.command', 'incr found a value that is not an integer.');
  }
  return n;
}
