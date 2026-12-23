// The continuation of a join: small JSON data that the start of a handoff or a link gives, and that
// the claim, the confirm and the poll answer. The server never reads it.
import { z } from '@launchwrighthq/kernel';

export type Continuation = Record<string, unknown>;

/** The largest JSON form of a continuation, in bytes. */
export const MAX_CONTINUATION_BYTES = 1024;

/** True when Postgres `jsonb` takes every string of `value`: no NUL and no half of a surrogate pair. */
function storable(value: unknown): boolean {
  if (typeof value === 'string') return !value.includes('\0') && !/\p{Surrogate}/u.test(value);
  if (typeof value !== 'object' || value === null) return true;
  return Object.entries(value).every(([key, item]) => storable(key) && storable(item));
}

export const continuationInput = z
  .record(z.string(), z.unknown())
  .refine(storable, 'holds a character that JSON storage refuses')
  .refine((v) => Buffer.byteLength(JSON.stringify(v), 'utf8') <= MAX_CONTINUATION_BYTES, `is over ${MAX_CONTINUATION_BYTES} bytes`);

/** The `continuation` field of an answer, or no field. */
export function continuationBody(value: Continuation | null | undefined): { continuation?: Continuation } {
  return value == null ? {} : { continuation: value };
}
