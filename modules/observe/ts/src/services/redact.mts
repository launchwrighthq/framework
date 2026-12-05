// The browser bundle imports this file, so it imports no kernel code. `index.mts` passes the
// kernel lists of `secrets.redact` to `followRedactLists`.

/** The project lists of `secrets.redact`: the shape of `RedactLists` of the kernel. */
export interface ProjectRedactLists {
  readonly words: readonly string[];
  readonly allow: readonly string[];
}

const NO_LISTS: ProjectRedactLists = { words: [], allow: [] };
let projectLists: () => ProjectRedactLists = () => NO_LISTS;

/** Makes the default rule read the project lists from `source` at each call. */
export function followRedactLists(source: () => ProjectRedactLists): void {
  projectLists = source;
}

/** Key words that observe redacts before a driver sends a record. */
export const REDACT_TERMS: readonly string[] = [
  'password', 'passwd', 'pwd', 'secret', 'token', 'authorization', 'auth', 'bearer', 'cookie',
  'credential', 'credentials', 'session', 'signature', 'dsn', 'apikey', 'api key', 'private key',
  'access key', 'secret key', 'client key',
];

/** The value that replaces a redacted value. */
export const REDACTED = '[redacted]';

/** Splits `apiToken`, `client_secret` or `X-Auth-Token` into lower-case words. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Returns a test for secret keys. A key is secret when the words of one term are words of the
 * key in a row. So `apiToken`, `client_secret`, `x-api-key` and `Authorization` match, and
 * `inputTokens` and `cacheKey` do not. A key of `allow` (whole key, any case) never matches.
 * The kernel logger (`keyMatcher`) also matches the last word of a term with `s`, so it hides
 * `inputTokens`, and it has other terms.
 */
export function secretKeyTest(terms: readonly string[] = REDACT_TERMS, allow: readonly string[] = []): (key: string) => boolean {
  const patterns = terms.map(words).filter((p) => p.length > 0);
  const allowed = new Set(allow.map((k) => k.toLowerCase()));
  return (key) => {
    if (allowed.has(key.toLowerCase())) return false;
    const ws = words(key);
    // A term such as `api key` matches `apiKey`, `api_key` and `X-Api-Key`.
    return patterns.some((p) => ws.some((_, i) => p.every((part, j) => ws[i + j] === part)));
  };
}

let projectTest: { from: ProjectRedactLists; test: (key: string) => boolean } | undefined;

/** `REDACT_TERMS` plus `secrets.redact.words`, without the keys of `secrets.redact.allow`. */
function isSecretDefault(key: string): boolean {
  const lists = projectLists();
  if (projectTest?.from !== lists) projectTest = { from: lists, test: secretKeyTest([...REDACT_TERMS, ...lists.words], lists.allow) };
  return projectTest.test(key);
}

function clean(value: unknown, isSecret: (key: string) => boolean, seen: WeakSet<object>): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    return copy(value, isSecret, seen);
  } finally {
    // `seen` holds the current path only, so an object that appears twice side by side is kept.
    seen.delete(value);
  }
}

function copy(value: object, isSecret: (key: string) => boolean, seen: WeakSet<object>): unknown {
  if (Array.isArray(value)) return value.map((v) => clean(v, isSecret, seen));
  const source: Record<string, unknown> =
    value instanceof Error
      ? {
          ...value,
          name: value.name,
          message: value.message,
          stack: value.stack,
          ...(value.cause !== undefined ? { cause: value.cause } : {}),
        }
      : (value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(source)) {
    out[k] = isSecret(k) ? REDACTED : clean(v, isSecret, seen);
  }
  return out;
}

/**
 * Returns a deep copy of `value` with the value of each secret key replaced by `[redacted]`.
 * An Error becomes a plain object with `name`, `message`, `stack` and `cause`. A Date becomes
 * an ISO 8601 string, a bigint a decimal string, and a repeated object `[circular]`. Without
 * `terms`, the rule takes `REDACT_TERMS` and the project lists of `secrets.redact`.
 */
export function redact<T>(value: T, terms?: readonly string[]): T {
  return clean(value, terms ? secretKeyTest(terms) : isSecretDefault, new WeakSet()) as T;
}

// `key=value` or `key: value` in text. The key starts a word and may stand in quotes. The value is
// a quoted string, or a run of characters up to a space, a quote, `,`, `;` or `&`, with an
// optional `Bearer` or `Basic` scheme. A match holds the key and the separator only, so the value
// of a plain key is searched again. The Python twin uses the same pattern.
const PAIR =
  /(?<![A-Za-z0-9_.-])(?<q>["']?)(?<key>[A-Za-z][A-Za-z0-9_.-]*)\k<q>(?<sep>\s*[:=]\s*)(?=(?<value>"[^"]*"|'[^']*'|(?:(?:[Bb]earer|[Bb]asic)\s+)?[^\s"',;&]+))/g;

/**
 * Returns `text` with the value of each `key=value` or `key: value` pair replaced by `[redacted]`
 * when the key is secret by the rule of `secretKeyTest`. A quoted value keeps its quotes. Without
 * `terms`, the rule takes `REDACT_TERMS` and the project lists of `secrets.redact`.
 */
export function redactText(text: string, terms?: readonly string[]): string {
  const isSecret = terms ? secretKeyTest(terms) : isSecretDefault;
  const re = new RegExp(PAIR);
  let out = '';
  let pos = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const { key: name, value } = m.groups as { key: string; value: string };
    const end = m.index + m[0].length;
    out += text.slice(pos, end);
    pos = end;
    if (isSecret(name)) {
      const quote = value.startsWith('"') || value.startsWith("'") ? value.charAt(0) : '';
      out += `${quote}${REDACTED}${quote}`;
      pos += value.length;
    }
    re.lastIndex = pos;
  }
  return out + text.slice(pos);
}
