// Recorded HTTP fixtures of the pixel drivers. A recorded fetch answers from the fixture and never
// opens a socket. It refuses a request to any other URL path than the recorded one.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface PixelFixture {
  config: Record<string, unknown>;
  request: { method: string; url: string; headers: Record<string, string>; body: unknown };
  responses: Record<string, { status: number; body: unknown }>;
}

export function loadFixture(driver: 'meta-capi' | 'google' | 'tiktok'): PixelFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'pixel', `${driver}.json`), 'utf8')) as PixelFixture;
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * A fetch that answers with `responses[answer]` of the fixture. `answer` can be `'offline'`, which
 * rejects like a network failure. `calls` keeps every request.
 */
export function recordedFetch(fx: PixelFixture, answer: string | (() => string) = 'ok'): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const recorded = new URL(fx.request.url);
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.origin !== recorded.origin || url.pathname !== recorded.pathname) {
      throw new Error(`no recorded answer for ${url.origin}${url.pathname}`);
    }
    calls.push({
      url: url.toString(),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body ?? ''),
    });
    const name = typeof answer === 'function' ? answer() : answer;
    if (name === 'offline') throw new TypeError('fetch failed');
    const r = fx.responses[name];
    if (!r) throw new Error(`fixture has no response "${name}"`);
    const body = r.body === null ? null : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(body, { status: r.status, headers: typeof r.body === 'object' && r.body !== null ? { 'content-type': 'application/json' } : {} });
  };
  return { fetch: f as typeof fetch, calls };
}
