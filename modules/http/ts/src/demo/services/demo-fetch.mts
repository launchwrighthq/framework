// A `fetch` that answers from recorded fixtures in the browser, for a static demo build. Reads come
// from the fixtures and from the lists in memory. A write answers with its recorded answer and
// changes the lists in memory only, so a new `demoFetch` (a reload) starts from the fixtures again.
import { systemClock } from '@launchwrighthq/kernel/clock';
import { type DemoAnswer, buildCollections, readFromMemory } from './collections.mts';
import { type DemoFixture } from './fixtures.mts';
import { type DemoRequest, findExact, findWrite, indexFixtures, splitUrl } from './match.mts';
import { applyWrite } from './mutate.mts';

/** Why `demoFetch` had no recorded answer: a read with no fixture, or a write with no recorded answer. */
export interface DemoMiss extends DemoRequest {
  reason: 'no-fixture' | 'unknown-write';
}

export interface DemoFetchOptions {
  /** A prefix that comes off the front of each request URL before the match, such as an API origin. */
  baseUrl?: string;
  /** Gets each miss. Default: `console.warn` with the method and the path. */
  onMiss?: (miss: DemoMiss) => void;
  /** The time of a created or changed row. Default: the system clock. */
  now?: () => Date;
}

/** Headers of the recording that do not describe the demo answer. */
const DROPPED = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'set-cookie', 'content-type']);

function respond(answer: DemoAnswer, opts: { head: boolean; headers?: Record<string, string> }): Response {
  const headers = new Headers();
  for (const [k, v] of Object.entries(opts.headers ?? {})) if (!DROPPED.has(k.toLowerCase())) headers.set(k, v);
  headers.set('content-type', 'application/json');
  const empty = opts.head || answer.status === 204 || answer.status === 304 || answer.body === undefined;
  return new Response(empty ? null : JSON.stringify(answer.body), { status: answer.status, headers });
}

function replay(fixture: DemoFixture, head: boolean): Response {
  return respond({ status: fixture.status, body: fixture.body }, { head, ...(fixture.headers ? { headers: fixture.headers } : {}) });
}

function bodyOf(raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (raw instanceof URLSearchParams) return Object.fromEntries(raw);
  if (raw instanceof FormData) return Object.fromEntries([...raw.entries()].filter(([, v]) => typeof v === 'string'));
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  return text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
}

async function readRequest(input: string | URL | Request, init: RequestInit | undefined, baseUrl: string | undefined): Promise<DemoRequest & { body: unknown }> {
  const request = input instanceof Request ? input : undefined;
  const url = request?.url ?? (input instanceof URL ? input.href : String(input));
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  const raw = init?.body !== undefined ? init.body : request !== undefined && request.body !== null ? await request.clone().text() : undefined;
  return { method, ...splitUrl(url, baseUrl), body: bodyOf(raw) };
}

function warnMiss(miss: DemoMiss): void {
  const what = miss.reason === 'no-fixture' ? 'no recorded answer; the answer is 404' : 'no recorded write answer; the answer is 501';
  console.warn(`demoFetch: ${miss.method} ${miss.path}${miss.query ? `?${miss.query}` : ''} has ${what}`);
}

/**
 * A `fetch` over `fixtures`. A GET or HEAD gets its exact fixture, else a list answer of the same path
 * filtered, sorted and paged in memory, else 404. A write gets its recorded answer with the posted
 * fields overlaid and changes the list in memory of its path, else 501: the example cannot save it.
 */
export function demoFetch(fixtures: readonly DemoFixture[], options: DemoFetchOptions = {}): typeof fetch {
  const own = structuredClone([...fixtures]);
  const index = indexFixtures(own);
  const writes = own.filter((f) => f.method.toUpperCase() !== 'GET' && f.method.toUpperCase() !== 'HEAD');
  const collections = buildCollections(own);
  const now = options.now ?? (() => systemClock.date());
  const miss = options.onMiss ?? warnMiss;

  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = await readRequest(input, init, options.baseUrl);
    const head = req.method === 'HEAD';
    if (req.method === 'GET' || head) {
      const memory = readFromMemory(collections, index, req);
      if (memory !== undefined) return respond(memory, { head });
      const exact = findExact(index, req);
      if (exact !== undefined) return replay(exact, head);
      miss({ method: req.method, path: req.path, query: req.query, reason: 'no-fixture' });
      return respond({ status: 404, body: { error: { code: 'http.demo.no_fixture', message: `No recorded answer for ${req.method} ${req.path}` } } }, { head });
    }
    const recorded = findWrite(index, writes, req);
    if (recorded !== undefined) return respond(applyWrite(collections, req, req.body, recorded, now()), { head: false, ...(recorded.headers ? { headers: recorded.headers } : {}) });
    miss({ method: req.method, path: req.path, query: req.query, reason: 'unknown-write' });
    const message = `This example has no recorded answer for ${req.method} ${req.path}, so it cannot save this change.`;
    return respond({ status: 501, body: { error: { code: 'http.demo.no_recording', message } } }, { head: false });
  };
  return answer as typeof fetch;
}
