// Deep redaction of secret keys in logs, errors and API output. The word rule is the kernel's.
import { redactMatcher, SECRET_WORDS } from '@launchwrighthq/kernel';

/** The text that replaces a secret value. The kernel logger uses the same text. */
export const REDACTED = '[redacted]';

/** Options of `redact`. */
export interface RedactOptions {
  /**
   * Keys (any case) that the word rule never redacts, such as `sort_key`. They add to config
   * `secrets.redact.allow`. A key of `keys` stays secret.
   */
  allow?: readonly string[];
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * A copy of `value` in which each secret object key holds `[redacted]`. A key is secret when one
 * of its words (`keyWords`) matches `SECRET_KEY_PATTERN` or a word of `secrets.redact.words`, or
 * when it equals one of `keys`. `monkey` is one word, so it is not secret. A key of `opts.allow`
 * or of `secrets.redact.allow` is exempt from the word rule.
 * Each comparison ignores case. It walks plain objects, arrays, Maps and Errors at any depth. A
 * cycle becomes `[circular]`. Other values (Date, Buffer, class instances) stay as they are. The
 * input does not change.
 */
export function redact<T>(value: T, keys: readonly string[] = [], opts: RedactOptions = {}): T {
  const extra = new Set(keys.map((k) => k.toLowerCase()));
  const hasSecretWord = redactMatcher(SECRET_WORDS, { allow: opts.allow ?? [] });
  const isSecret = (k: string): boolean => extra.has(k.toLowerCase()) || hasSecretWord(k);
  const seen = new WeakSet<object>();

  const walk = (v: unknown): unknown => {
    if (typeof v !== 'object' || v === null) return v;
    if (seen.has(v)) return '[circular]';
    if (Array.isArray(v)) {
      seen.add(v);
      const out = v.map(walk);
      seen.delete(v);
      return out;
    }
    if (v instanceof Map) {
      seen.add(v);
      const out = new Map([...v].map(([k, x]) => [k, typeof k === 'string' && isSecret(k) ? REDACTED : walk(x)]));
      seen.delete(v);
      return out;
    }
    const source: Record<string, unknown> | undefined =
      v instanceof Error
        ? { ...v, name: v.name, message: v.message, ...(v.cause !== undefined ? { cause: v.cause } : {}) }
        : isPlainObject(v)
          ? v
          : undefined;
    if (source === undefined) return v;
    seen.add(v);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(source)) out[k] = isSecret(k) ? REDACTED : walk(x);
    seen.delete(v);
    return out;
  };

  return walk(value) as T;
}
