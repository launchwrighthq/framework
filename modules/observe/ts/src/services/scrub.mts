// The value scrubber. `redact` replaces the value of a secret key. This file
// removes a secret that sits inside a string value: a URL password, a Telegram bot token, a
// bearer value. It imports nothing, so the server and `observe/browser` share it.

/** The text that replaces a scrubbed part of a string. */
export const SCRUBBED = '[redacted]';

/** The text that replaces the value of a secret URL parameter. It has no character that ends a value. */
export const SCRUBBED_PARAM = '[scrubbed]';

/**
 * The longest string that the scrubber keeps. A longer string is cut, and its last partial word
 * becomes `TRUNCATED`, so no half secret stays at the cut. Sentry also cuts long values.
 */
export const MAX_CHARS = 16_384;
export const TRUNCATED = '[truncated]';

/**
 * A word: the characters between spaces, quotes and angle brackets. URLs are found per word, so
 * each pattern runs in time linear in the text.
 */
const WORD = /[^\s"'<>]+/g;
const SCHEME_CHAR = /[A-Za-z0-9+.-]/;
const LETTER = /[A-Za-z]/;
/** The characters that may not come before the `/` of a bare path. */
const PATH_BEFORE = /[A-Za-z0-9_./-]/;
/** The longest scheme that the scrubber reads before `://`. */
const MAX_SCHEME = 32;
/** `Bearer <token>` in a header value or a message. */
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
/** A Telegram bot token, `<bot id>:<35 characters>`. In a Bot API URL it follows the letters `bot`. */
const BOT_TOKEN = /(?<!\d)\d{5,12}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g;
/**
 * The name of a URL parameter, up to its `=`. It starts after `?`, `&` or `#`, or at the start of a
 * query string with two parameters or more (`token=abc&page=2`). A delimiter of a URL inside a value
 * is percent-encoded once per level: `%3F`, then `%253F`. `level` holds a `25` per level after the first.
 */
const PARAM =
  /(?:[?&#](?:amp;)?|%(?:25)*(?:3F|26|23)|(?<![^\s"'<>])(?=[^\s"'<>?&#=]{1,256}=[^\s"<>&#]{0,2048}&[^\s"'<>?&#=]{1,256}=))(?<name>(?:(?!%(?:25)*(?:3F|26|23|3D))[^\s"'<>?&#=])+)(?:=|%(?<level>(?:25)*)3D)/gi;
/** The end of a value. `encodeURIComponent` keeps an apostrophe, so one ends a value only as a closing quote. */
const PARAM_END = /[\s"<>&#]|'(?=[,.;:)\]}]*(?:\s|$))|%(?<level>(?:25)*)(?:26|23)|$/g;
/** One percent-encoded character of a name, at any level. */
const ENCODED_CHAR = /%(?:25)*([0-9a-f]{2})/gi;
/** The bound values that a Drizzle query error appends to its message. They are row values. */
const QUERY_PARAMS = /\nparams: [\s\S]*$/;

/**
 * Keys whose values an error event drops: a Postgres driver error quotes row values in `detail`
 * and `where`, and a query error carries its bound values in `params` or `parameters`.
 */
export const DROPPED_KEYS: ReadonlySet<string> = new Set(['detail', 'where', 'parameters', 'params']);

/** The deepest level that `scrubValue` walks. A deeper value is kept as it is. */
const MAX_DEPTH = 12;

function cap(text: string): string {
  if (text.length <= MAX_CHARS) return text;
  const head = text.slice(0, MAX_CHARS);
  const end = Math.max(...[' ', '\t', '\n', '\r', '"', "'", '<', '>'].map((c) => head.lastIndexOf(c))) + 1;
  return head.slice(0, end) + TRUNCATED;
}

/** True when a scheme (a letter, then letters, digits, `+`, `.` or `-`) ends at `colon`. Only the last `MAX_SCHEME` characters count. */
function schemeAt(word: string, colon: number): boolean {
  let start = colon;
  while (start > 0 && colon - start < MAX_SCHEME && SCHEME_CHAR.test(word[start - 1] as string)) start -= 1;
  return LETTER.test(word.slice(start, colon));
}

/** The index after the first `://` of `word` that follows a scheme, or -1. */
function authority(word: string): number {
  let at = word.indexOf('://');
  while (at !== -1 && !schemeAt(word, at)) at = word.indexOf('://', at + 1);
  return at === -1 ? -1 : at + 3;
}

/**
 * Replaces the password of a URL. The user info ends at the last `@` of the word, so a password
 * that holds `@`, `/`, `?` or `#` is replaced in full.
 */
function urlPassword(word: string): string {
  const start = authority(word);
  const at = word.lastIndexOf('@');
  if (start === -1 || at < start) return word;
  const colon = word.indexOf(':', start);
  if (colon === -1 || colon > at) return word;
  return word.slice(0, colon + 1) + SCRUBBED + word.slice(at);
}

/**
 * Removes each URL password, bearer value and bot token from `text`, and the bound values of a
 * query error. A text longer than `MAX_CHARS` is cut first.
 */
export function scrubString(text: string): string {
  return cap(text).replace(QUERY_PARAMS, '').replace(WORD, urlPassword).replace(BEARER, `$1 ${SCRUBBED}`).replace(BOT_TOKEN, SCRUBBED);
}

/**
 * The index where the value that starts at `from` ends. `level` is the encoding level of its `=`, or
 * undefined for a plain `=`. A delimiter that is encoded deeper than the `=` is a part of the value.
 */
function valueEnd(text: string, from: number, level: string | undefined): number {
  PARAM_END.lastIndex = from;
  for (let m = PARAM_END.exec(text); m !== null; m = PARAM_END.exec(text)) {
    const own = m.groups?.level;
    if (own === undefined || (level !== undefined && own.length <= level.length)) return m.index;
  }
  return text.length;
}

/**
 * Replaces the value of each URL parameter of `text` whose name `isSecret` matches, in a query and
 * in a fragment. The rest of the URL stays. It also reads a percent-encoded URL inside a value.
 */
export function hideParamsIn(text: string, isSecret: (name: string) => boolean): string {
  let out = '';
  let pos = 0;
  for (const m of text.matchAll(PARAM)) {
    // A match inside a value that is hidden already.
    if (m.index < pos) continue;
    const { name, level } = m.groups as { name: string; level?: string };
    if (!isSecret(name.replace(ENCODED_CHAR, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))))) continue;
    const start = m.index + m[0].length;
    const end = valueEnd(text, start, level);
    if (end === start) continue;
    out += text.slice(pos, start) + SCRUBBED_PARAM;
    pos = end;
  }
  return out + text.slice(pos);
}

interface WalkOptions {
  dropKeys: boolean;
  cutUrls: boolean;
  secretParam: ((name: string) => boolean) | undefined;
}

function scrubText(text: string, opts: WalkOptions): string {
  const scrubbed = scrubString(text);
  if (opts.cutUrls) return cutUrlsIn(scrubbed);
  return opts.secretParam === undefined ? scrubbed : hideParamsIn(scrubbed, opts.secretParam);
}

function walk(value: unknown, depth: number, opts: WalkOptions): unknown {
  if (typeof value === 'string') return scrubText(value, opts);
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1, opts));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (opts.dropKeys && DROPPED_KEYS.has(k)) continue;
    out[k] = walk(v, depth + 1, opts);
  }
  return out;
}

/**
 * Returns a copy of a plain value (the output of `redact`) with every string scrubbed. With
 * `dropKeys`, the keys of `DROPPED_KEYS` are left out at every level. With `cutUrls`, every URL
 * inside every string also loses its query and fragment (`cutUrlsIn`). With `secretParam`, every
 * URL keeps them, and only the value of a parameter that it matches is hidden (`hideParamsIn`).
 */
export function scrubValue<T>(value: T, opts: { dropKeys?: boolean; cutUrls?: boolean; secretParam?: (name: string) => boolean } = {}): T {
  return walk(value, 0, { dropKeys: opts.dropKeys ?? false, cutUrls: opts.cutUrls ?? false, secretParam: opts.secretParam }) as T;
}

/** A URL without its query and fragment. A fragment can hold a signed launch payload or a sign-in token. */
export function cutUrl(url: string): string {
  return url.split(/[?#]/u)[0] ?? '';
}

/**
 * The index of the first URL part of `word`: a bare `/path` (a `/` after a space, a quote or
 * another non-path character) or the authority after a scheme and `://`. -1 when it holds neither.
 */
function urlStart(word: string): number {
  const auth = authority(word);
  for (let i = 0; i < word.length; i += 1) {
    if (word[i] === '/' && (i === 0 || !PATH_BEFORE.test(word[i - 1] as string))) return auth === -1 ? i : Math.min(i, auth);
  }
  return auth;
}

/** Cuts the word at the first `?` or `#` after its URL start. */
function cutWord(word: string): string {
  const start = urlStart(word);
  if (start === -1) return word;
  const found = [word.indexOf('?', start), word.indexOf('#', start)].filter((i) => i !== -1);
  return found.length > 0 ? word.slice(0, Math.min(...found)) : word;
}

/** Removes the query and the fragment of each absolute URL and each `/path` inside `text`. */
export function cutUrlsIn(text: string): string {
  return text.replace(WORD, cutWord);
}
