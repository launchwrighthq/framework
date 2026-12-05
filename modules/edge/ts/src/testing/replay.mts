// Replays recorded provider HTTP exchanges in place of `fetch`. No test calls a live provider.
//
// A fixture file holds the exchanges of each contract case, in call order:
//
//   { "source": "where the shapes come from",
//     "cases": { "<case name>": [ { "request": {...}, "response": {...} } ] } }
//
// The n-th call must match the n-th exchange: method, URL, the headers that the exchange names, and
// the body (`body` as JSON, `bodyText` as text, `bodyContains` as substrings of the text). A call
// with no exchange left, or a test that leaves an exchange unused, fails.
import { existsSync, readFileSync } from 'node:fs';
import { expect, onTestFinished } from 'vitest';

export interface RecordedRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  bodyText?: string;
  bodyContains?: string[];
}

export interface RecordedResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
  bodyText?: string;
}

export interface RecordedExchange {
  request: RecordedRequest;
  response: RecordedResponse;
}

export interface ReplayFile {
  source: string;
  cases: Record<string, RecordedExchange[]>;
}

export interface ReplayCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  bodyText: string;
}

export interface Replay {
  fetch: typeof fetch;
  calls: ReplayCall[];
  /** Fails when an exchange was not used. */
  assertDone(): void;
}

async function bodyText(body: unknown): Promise<string> {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  return new Response(body as RequestInit['body']).text();
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v === null || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
  );
}

/** A `fetch` that answers from `exchanges`, in order. */
export function replayFetch(exchanges: readonly RecordedExchange[], label = 'replay'): Replay {
  const calls: ReplayCall[] = [];
  const fetchFn = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const req = input instanceof Request ? input : undefined;
    const url = req ? req.url : String(input);
    const method = (init.method ?? req?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? req?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const text = init.body !== undefined ? await bodyText(init.body) : req ? await req.text() : '';
    calls.push({ method, url, headers, bodyText: text });
    const n = calls.length - 1;
    const ex = exchanges[n];
    const where = `${label}: call ${n + 1} (${method} ${url})`;
    if (ex === undefined) throw new Error(`${where} has no recorded exchange; ${exchanges.length} were recorded`);
    const want = ex.request;
    if (want.method.toUpperCase() !== method || want.url !== url) {
      throw new Error(`${where} does not match the recorded request ${want.method} ${want.url}`);
    }
    for (const [k, v] of Object.entries(want.headers ?? {})) {
      if (headers[k.toLowerCase()] !== v) throw new Error(`${where}: header ${k} is ${JSON.stringify(headers[k.toLowerCase()])}, recorded ${JSON.stringify(v)}`);
    }
    if (want.body !== undefined) {
      let got: unknown;
      try {
        got = JSON.parse(text);
      } catch (err) {
        throw new Error(`${where}: the body is not JSON: ${text.slice(0, 200)}`, { cause: err });
      }
      if (!sameJson(got, want.body)) throw new Error(`${where}: body ${JSON.stringify(got)} does not match the recorded ${JSON.stringify(want.body)}`);
    }
    if (want.bodyText !== undefined && want.bodyText !== text) throw new Error(`${where}: body ${JSON.stringify(text)} does not match ${JSON.stringify(want.bodyText)}`);
    for (const part of want.bodyContains ?? []) {
      if (!text.includes(part)) throw new Error(`${where}: the body does not contain ${JSON.stringify(part)}`);
    }
    const res = ex.response;
    const resHeaders = new Headers(res.headers);
    let payload: string | null = null;
    if (res.bodyText !== undefined) payload = res.bodyText;
    else if (res.body !== undefined) {
      payload = JSON.stringify(res.body);
      if (!resHeaders.has('content-type')) resHeaders.set('content-type', 'application/json');
    }
    return new Response(res.status === 204 || res.status === 304 ? null : payload, { status: res.status, headers: resHeaders });
  };
  return {
    fetch: fetchFn as typeof fetch,
    calls,
    assertDone() {
      if (calls.length !== exchanges.length) {
        throw new Error(`${label}: ${exchanges.length} exchanges were recorded, ${calls.length} were used`);
      }
    },
  };
}

/** Reads a fixture file. A missing file has no exchanges, so a driver that makes a call fails. */
export function readReplayFile(path: string): ReplayFile {
  if (!existsSync(path)) return { source: `no file ${path}`, cases: {} };
  return JSON.parse(readFileSync(path, 'utf8')) as ReplayFile;
}

/** The name of the running test without its describe blocks. */
export function currentCaseName(): string {
  const full = expect.getState().currentTestName ?? '';
  const parts = full.split(' > ');
  return parts[parts.length - 1] ?? full;
}

/**
 * A `make` for `runContract`: each case gets a driver whose fetch replays the exchanges that the
 * fixture file records for that case name (none when the file has no entry). The test fails when
 * an exchange is left unused.
 */
export function replayMake<D>(fixture: string | ReplayFile, build: (fetchFn: typeof fetch) => D): () => D {
  const file = typeof fixture === 'string' ? readReplayFile(fixture) : fixture;
  return () => {
    const name = currentCaseName();
    const replay = replayFetch(file.cases[name] ?? [], name);
    onTestFinished(() => replay.assertDone());
    return build(replay.fetch);
  };
}
