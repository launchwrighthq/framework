import { createHmac } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';

/**
 * Canonical JSON: object keys in code point order, no spaces, `undefined` object members left out.
 * Two equal values give the same text, whatever the key order of the source.
 * A value that JSON cannot hold (a function, a symbol, a bigint, a number that is not finite) throws.
 */
export function canonicalJson(value: unknown): string {
  return write(value, []);
}

function write(value: unknown, path: string[]): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw notJson(path, 'a number that is not finite');
      return JSON.stringify(value);
    case 'object': {
      if (value instanceof Date) return JSON.stringify(value.toISOString());
      if (Array.isArray(value)) return `[${value.map((v, i) => (v === undefined ? 'null' : write(v, [...path, String(i)]))).join(',')}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${write(v, [...path, k])}`).join(',')}}`;
    }
    default:
      throw notJson(path, `a ${typeof value}`);
  }
}

function notJson(path: string[], what: string): LaunchwrightError {
  const at = path.length === 0 ? 'the value' : `props.${path.join('.')}`;
  return new LaunchwrightError('renderer.props.json', `${at} is ${what}, which JSON cannot hold`, { context: { path: path.join('.') } });
}

/** The hex HMAC-SHA256 of a text. */
export function hmacSha256(key: string, text: string): string {
  return createHmac('sha256', key).update(text).digest('hex');
}

/** A 64-character lower-case hex hash, as `sha256` and `hmacSha256` give. */
export const HASH_PATTERN = /^[0-9a-f]{64}$/;

/** The facts that select one rendered image. */
export interface ImageKeyParts {
  template: string;
  version: string;
  props: unknown;
  locale: string;
  format: string;
}

/** The cache key of one image: sha256 of the canonical JSON of template id, version, props, locale and format. */
export function imageHash(p: ImageKeyParts): string {
  return sha256(canonicalJson([p.template, p.version, p.props, p.locale, p.format]));
}
