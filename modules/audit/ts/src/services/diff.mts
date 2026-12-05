// The stored diff of an audit row. The Python side (`services/diff.py`) gives the same result.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redact, type RedactOptions } from '@launchwrighthq/secrets';

/** A JSON value. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * `value` as JSON, the same as `JSON.stringify` gives it: a Date is its ISO text and a key
 * with `undefined` drops. A bigint is its decimal text. `undefined` is null.
 * Throws `audit.value.json` for a value that is not JSON, for example a cycle.
 */
export function toJson(value: unknown): Json {
  if (value === undefined) return null;
  try {
    const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    return text === undefined ? null : (JSON.parse(text) as Json);
  } catch (cause) {
    throw new LaunchwrightError('audit.value.json', 'An audit value cannot be stored as JSON.', { cause });
  }
}

function isObject(v: Json): v is { [key: string]: Json } {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep equality of two JSON values. Key order does not count. */
export function jsonEqual(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => jsonEqual(x, b[i] as Json));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && jsonEqual(a[k] as Json, b[k] as Json));
}

/**
 * The changed keys of `before` and `after`. When both are objects, each side keeps only the
 * top-level keys whose value differs: a removed key is only in `before`, a new key only in
 * `after`. Otherwise (a create, a delete, or a value that is not an object) each side stays whole.
 */
export function changedKeys(before: Json, after: Json): { before: Json; after: Json } {
  if (!isObject(before) || !isObject(after)) return { before, after };
  const b: { [key: string]: Json } = {};
  const a: { [key: string]: Json } = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const has = { before: key in before, after: key in after };
    if (has.before && has.after && jsonEqual(before[key] as Json, after[key] as Json)) continue;
    if (has.before) b[key] = before[key] as Json;
    if (has.after) a[key] = after[key] as Json;
  }
  return { before: b, after: a };
}

/**
 * What an audit row stores: the changed keys of before and after, then redaction. The diff
 * comes first, so a changed secret shows as a change with the value `[redacted]`. `opts.allow`
 * lists the keys that the word rule of `redact` does not redact.
 */
export function storedDiff(before: unknown, after: unknown, keys: readonly string[], opts: RedactOptions = {}): { before: Json; after: Json } {
  const diff = changedKeys(toJson(before), toJson(after));
  return { before: redact(diff.before, keys, opts), after: redact(diff.after, keys, opts) };
}
