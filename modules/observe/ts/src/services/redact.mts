// The browser bundle imports this file, so it imports only the browser-safe `kernel/redact`.
// `index.mts` passes the kernel lists of `secrets.redact` to `followRedactLists`.
import { keyMatcher, REDACTED, redactValue, secretParam } from '@launchwrighthq/kernel/redact';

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

export { REDACTED } from '@launchwrighthq/kernel/redact';

/**
 * Returns a test for secret keys. A key is secret when the words of one term are words of the
 * key in a row. So `apiToken`, `client_secret`, `x-api-key` and `Authorization` match, and
 * `inputTokens` and `cacheKey` do not: observe matches no plural, unlike the kernel logger. A key
 * of `allow` (whole key, any case) never matches.
 */
export function secretKeyTest(terms: readonly string[] = REDACT_TERMS, allow: readonly string[] = []): (key: string) => boolean {
  return keyMatcher(terms, { allow, plural: false });
}

let baseTerms: readonly string[] = REDACT_TERMS;

/**
 * Sets the terms that the default rule takes in place of `REDACT_TERMS`. `observeProvider` passes
 * the value of `OBSERVE_REDACT_WORDS` at boot, and its shutdown passes `REDACT_TERMS` back.
 */
export function useRedactTerms(terms: readonly string[]): void {
  baseTerms = terms;
}

let projectTest: { from: ProjectRedactLists; terms: readonly string[]; test: (key: string) => boolean } | undefined;

/** The terms of `useRedactTerms` plus `secrets.redact.words`, without the keys of `secrets.redact.allow`. */
function isSecretDefault(key: string): boolean {
  const lists = projectLists();
  if (projectTest?.from !== lists || projectTest.terms !== baseTerms) {
    projectTest = { from: lists, terms: baseTerms, test: secretKeyTest([...baseTerms, ...lists.words], lists.allow) };
  }
  return projectTest.test(key);
}

/**
 * True for a URL parameter whose value an error event hides: a secret key of the default rule, or
 * a name of `SECRET_PARAMS` of the kernel that `secrets.redact.allow` does not hold.
 */
export function isSecretParam(name: string): boolean {
  if (isSecretDefault(name)) return true;
  return secretParam(name) && !projectLists().allow.some((a) => a.toLowerCase() === name.toLowerCase());
}

/**
 * Returns a deep copy of `value` with the value of each secret key replaced by `[redacted]`.
 * An Error becomes a plain object with `name`, `message`, `stack` and `cause`. A Date becomes
 * an ISO 8601 string, a bigint a decimal string, and a repeated object `[circular]`. Without
 * `terms`, the rule takes `REDACT_TERMS` and the project lists of `secrets.redact`.
 */
export function redact<T>(value: T, terms?: readonly string[]): T {
  return redactValue(value, terms ? secretKeyTest(terms) : isSecretDefault);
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
