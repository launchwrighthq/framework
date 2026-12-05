// The stable bucket of a key, and the weighted pick that flag rollouts and A/B groups share.
import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * 0 to `size - 1` from the first 4 bytes of SHA-256(`key`) (UTF-8) as an unsigned big-endian
 * integer, mod `size`. The same key gives the same bucket in every process and release. Throws
 * `config.bucket.size` for a size that is not a positive integer.
 */
export function hashBucket(key: string, size: number): number {
  if (!Number.isInteger(size) || size < 1) {
    throw new LaunchwrightError('config.bucket.size', `The bucket count ${size} is not a positive integer.`, { context: { size } });
  }
  return createHash('sha256').update(key, 'utf8').digest().readUInt32BE(0) % size;
}

/**
 * The item that `key` falls on when the items split the buckets by weight: bucket
 * `hashBucket(key, sum of weights)` lands in one item's share, in list order. A negative weight
 * counts as 0. When every weight is 0, the first item wins. Weights are integers: a sum that is
 * not an integer throws `config.bucket.size`. Throws `config.bucket.empty` for an empty list.
 */
export function pickWeighted<T extends { readonly weight: number }>(items: readonly T[], key: string): T {
  const first = items[0];
  if (first === undefined) throw new LaunchwrightError('config.bucket.empty', 'pickWeighted needs at least one item.');
  const total = items.reduce((sum, item) => sum + Math.max(0, item.weight), 0);
  if (total === 0) return first;
  let bucket = hashBucket(key, total);
  for (const item of items) {
    bucket -= Math.max(0, item.weight);
    if (bucket < 0) return item;
  }
  return items[items.length - 1] as T;
}
