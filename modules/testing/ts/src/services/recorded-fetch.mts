import { isDeepStrictEqual } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fixturePath } from './current-test.mts';
import { type HttpExchange, readRecordingSync } from './http-record.mts';

interface Seen {
  method: string;
  url: string;
  body: string;
}

function sameBody(recorded: string | object | undefined, text: string): boolean {
  if (recorded === undefined) return true;
  if (typeof recorded === 'string') return recorded === text;
  if (text === '') return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    // A request body that is not JSON cannot equal a recorded JSON body: no match.
    if (err instanceof SyntaxError) return false;
    throw err;
  }
  return isDeepStrictEqual(parsed, recorded);
}

function matches(e: HttpExchange, seen: Seen): boolean {
  return e.request.method.toUpperCase() === seen.method && e.request.url === seen.url && sameBody(e.request.body, seen.body);
}

/** Edit distance of two strings, for the closest recorded request in an error. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
}

function line(method: string, url: string): string {
  return `${method.toUpperCase()} ${url}`;
}

/**
 * A `fetch` that answers from a recorded HTTP file. Each request takes the first
 * unused exchange with the same method, URL and body, so equal requests get the answers in
 * order. An unmatched request rejects with the method, the URL and the closest recorded request.
 * A relative path is read from the module root of the test file.
 */
export function recordedFetch(file: string | URL): typeof fetch & { remaining(): number } {
  const path = fixturePath(file);
  const exchanges = readRecordingSync(path).exchanges;
  const used = new Set<number>();

  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const seen: Seen = { method: request.method.toUpperCase(), url: request.url, body: await request.text() };
    const index = exchanges.findIndex((e, i) => !used.has(i) && matches(e, seen));
    const found = exchanges[index];
    if (!found) {
      const asked = line(seen.method, seen.url);
      const pool = exchanges.filter((_, i) => !used.has(i));
      const closest = (pool.length > 0 ? pool : exchanges)
        .map((e) => line(e.request.method, e.request.url))
        .sort((a, b) => distance(asked, a) - distance(asked, b))[0];
      throw new LaunchwrightError(
        'testing.http',
        `No recorded exchange in ${path} matches ${asked}. Closest recorded request: ${closest ?? 'none (the file has no exchanges)'}.`,
        { context: { path, method: seen.method, url: seen.url } },
      );
    }
    used.add(index);
    const { status, headers, body } = found.response;
    const text = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  };

  return Object.assign(answer as typeof fetch, { remaining: () => exchanges.length - used.size });
}
