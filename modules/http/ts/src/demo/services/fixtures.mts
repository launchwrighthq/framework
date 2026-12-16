// The recorded API answers of a demo build: one fixture per method, path and query. The recorder
// writes each fixture to `fixtureFileName(...)` in one folder, and `loadFixtures` reads the folder
// back from a record of modules, such as the result of `import.meta.glob`.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** One recorded answer. `query` has no leading `?`; `normalizeQuery` gives its stable form. */
export interface DemoFixture {
  method: string;
  path: string;
  query: string;
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

/** The query text with its pairs sorted by key, then by value, and no leading `?`. */
export function normalizeQuery(query: string): string {
  const params = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  const pairs = [...params.entries()].sort(([ak, av], [bk, bv]) => (ak === bk ? order(av, bv) : order(ak, bk)));
  return new URLSearchParams(pairs).toString();
}

/** The text that `maskQuery` puts in place of a date or a date-time value. */
export const QUERY_DATE_MARK = '<date>';

/** A date (`YYYY-MM-DD`) or a whole ISO 8601 date-time, with or without a zone. */
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * The sorted query with each date or date-time value replaced by `QUERY_DATE_MARK`. A browser puts
 * the time of the visit in such a value, so two visits of one page differ only there.
 */
export function maskQuery(query: string): string {
  const params = new URLSearchParams(normalizeQuery(query));
  return new URLSearchParams([...params].map(([k, v]): [string, string] => [k, DATE_VALUE.test(v) ? QUERY_DATE_MARK : v])).toString();
}

function order(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** FNV-1a, 32 bit, as eight hex digits. It names a file; it is not a signature. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The file name of a fixture: the method and the path segments joined by `__`, then `q-<hash>` of
 * `maskQuery(query)` when it has one, so a date in the query does not change the name. A segment
 * with a character outside `[A-Za-z0-9._-]` gets `-` for it, and the name then also gets
 * `p-<hash>` of the path, so two paths never share a name.
 */
export function fixtureFileName(method: string, path: string, query: string): string {
  const segments = path.split('/').filter((s) => s !== '');
  const safe = segments.map((s) => s.replace(/[^A-Za-z0-9._-]+/g, '-'));
  const parts = [method.toUpperCase(), ...(safe.length > 0 ? safe : ['root'])];
  if (safe.some((s, i) => s !== segments[i])) parts.push(`p-${shortHash(path)}`);
  const masked = maskQuery(query);
  if (masked !== '') parts.push(`q-${shortHash(masked)}`);
  return `${parts.join('__')}.json`;
}

function fixtureError(key: string, problem: string): LaunchwrightError {
  return new LaunchwrightError('http.demo.fixture', `Demo fixture ${key} ${problem}. Record the fixtures again.`, { context: { key } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Checks the shape of one fixture. `key` names it in the error. */
export function checkFixture(key: string, value: unknown): DemoFixture {
  if (!isRecord(value)) throw fixtureError(key, 'is not an object');
  const { method, path, query, status, headers } = value;
  if (typeof method !== 'string' || method === '') throw fixtureError(key, 'has no method');
  if (typeof path !== 'string' || !path.startsWith('/')) throw fixtureError(key, 'has no path that starts with /');
  if (typeof query !== 'string') throw fixtureError(key, 'has no query text');
  if (typeof status !== 'number' || !Number.isInteger(status)) throw fixtureError(key, 'has no integer status');
  if (!('body' in value)) throw fixtureError(key, 'has no body');
  if (headers !== undefined && (!isRecord(headers) || Object.values(headers).some((h) => typeof h !== 'string'))) {
    throw fixtureError(key, 'has headers that are not strings');
  }
  return value as unknown as DemoFixture;
}

/**
 * The fixtures of a record of modules, in key order. A value is a fixture, an array of fixtures (one
 * bundled JSON file), or a module whose `default` is one of the two. Pass
 * `import.meta.glob('./fixtures/*.json', { eager: true })`.
 */
export function loadFixtures(modules: Record<string, unknown>): DemoFixture[] {
  const out: DemoFixture[] = [];
  for (const key of Object.keys(modules).sort()) {
    const raw = modules[key];
    const value = isRecord(raw) && 'default' in raw && !('method' in raw) ? raw.default : raw;
    if (Array.isArray(value)) value.forEach((item, i) => out.push(checkFixture(`${key}[${i}]`, item)));
    else out.push(checkFixture(key, value));
  }
  return out;
}
