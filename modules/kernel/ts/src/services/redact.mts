// The word rule of a secret key and the redacted deep copy. A browser bundle imports this file
// through `@launchwrighthq/kernel/redact`, so it imports nothing.
// `fixtures/secret-keys.cases.json` of the kernel holds the cases that TS and Python pass.

/** The value that replaces a redacted value. */
export const REDACTED = '[redacted]';

const SEPARATORS = /[_\-.\s]+/;
const WORD = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+/g;

/**
 * The words of a key: split on `_`, `-`, `.`, white space and camelCase boundaries. `x-api-key`
 * gives `x`, `api`, `key`; `refreshTOKEN` gives `refresh`, `TOKEN`; `APIKey` gives `API`, `Key`.
 * Python twin: `key_words`.
 */
export function keyWords(key: string): string[] {
  return key.split(SEPARATORS).flatMap((part) => part.match(WORD) ?? []);
}

/** Options of `keyMatcher` and `redactMatcher`. */
export interface KeyMatcherOptions {
  /** Whole keys (any case), such as `sort_key`, that never match. */
  allow?: readonly string[];
  /** The last word of a term also matches with `s`, so `token` hides `inputTokens`. Default true. */
  plural?: boolean;
}

/**
 * A test that is true for a key when the words of one term are words of the key in a row. Each
 * comparison ignores case. With `SECRET_WORDS` it gives the rule of `SECRET_KEY_PATTERN`:
 * `monkey` and `tokenizer` are one word each, so they are not secret. A key of `opts.allow` never
 * matches. Python twin: `key_matcher`.
 */
export function keyMatcher(terms: readonly string[], opts: KeyMatcherOptions = {}): (key: string) => boolean {
  const patterns = terms.map((t) => keyWords(t).map((w) => w.toLowerCase())).filter((p) => p.length > 0);
  const allowed = new Set((opts.allow ?? []).map((k) => k.toLowerCase()));
  const plural = opts.plural ?? true;
  const same = (word: string | undefined, part: string, last: boolean): boolean => word === part || (plural && last && word === `${part}s`);
  return (key) => {
    if (allowed.has(key.toLowerCase())) return false;
    const words = keyWords(key).map((w) => w.toLowerCase());
    return patterns.some((p) => words.some((_, i) => p.every((part, j) => same(words[i + j], part, j === p.length - 1))));
  };
}

/**
 * The URL parameters that hold a secret although no secret word is in the name. A name counts as a
 * whole, so `code` hides `code` and keeps `country_code`. Python twin: `SECRET_PARAMS`.
 * `fixtures/secret-params.cases.json` of the kernel holds the same list.
 */
export const SECRET_PARAMS: readonly string[] = [
  'code', 'key', 'sig', 'hash', 'pin', 'otp', 'jwt', 'pass', 'assertion', 'ticket', 'oobCode', 'accessCode', 'otpCode',
  'codeVerifier', 'verificationCode', 'initData', 'tgWebAppData', 'SAMLResponse',
];

const plainName = (name: string): string => name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
const secretParams: ReadonlySet<string> = new Set(SECRET_PARAMS.map(plainName));

/** True for a name of `SECRET_PARAMS` in any case, with or without separators: `oob_code` is `oobCode`. Python twin: `secret_param`. */
export function secretParam(name: string): boolean {
  return secretParams.has(plainName(name));
}

function plainOf(value: object): Record<string, unknown> {
  if (!(value instanceof Error)) return value as Record<string, unknown>;
  return { ...value, name: value.name, message: value.message, stack: value.stack, ...(value.cause !== undefined ? { cause: value.cause } : {}) };
}

function clean(value: unknown, isSecret: (key: string) => boolean, seen: WeakSet<object>): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => clean(v, isSecret, seen));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(plainOf(value))) out[k] = isSecret(k) ? REDACTED : clean(v, isSecret, seen);
    return out;
  } finally {
    // `seen` holds the current path only, so an object that appears twice side by side is kept.
    seen.delete(value);
  }
}

/**
 * A deep copy of `value` with the value of each key that `isSecret` matches replaced by
 * `[redacted]`. An Error becomes a plain object with `name`, `message`, `stack` and `cause`. A Date
 * becomes an ISO 8601 string, a bigint a decimal string, and an object inside itself `[circular]`.
 */
export function redactValue<T>(value: T, isSecret: (key: string) => boolean): T {
  return clean(value, isSecret, new WeakSet()) as T;
}
