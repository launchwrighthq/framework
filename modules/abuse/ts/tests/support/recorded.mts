// Recorded HTTP fixtures of the captcha verifiers. A recorded fetch answers from the fixture and
// never opens a socket. It refuses a request to any other URL than the recorded one.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface CaptchaFixture {
  config: Record<string, unknown>;
  url: string;
  /** The response name for each form `response` token. */
  tokens: Record<string, string>;
  responses: Record<string, { status: number; body: unknown }>;
}

export function loadFixture(driver: 'turnstile' | 'hcaptcha'): CaptchaFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'captcha', `${driver}.json`), 'utf8')) as CaptchaFixture;
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  form: Record<string, string>;
}

/**
 * A fetch that answers with the response of the posted token. `answer` replaces that choice: a
 * response name, or `'offline'`, which rejects like a network failure. `calls` keeps every request.
 */
export function recordedFetch(fx: CaptchaFixture, answer?: string): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.toString() !== fx.url) throw new Error(`no recorded answer for ${url.toString()}`);
    const form = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    calls.push({ url: url.toString(), method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers).entries()), form });
    if (answer === 'offline') throw new TypeError('fetch failed');
    const name = answer ?? fx.tokens[form.response ?? ''] ?? 'invalidToken';
    const r = fx.responses[name];
    if (!r) throw new Error(`fixture has no response "${name}"`);
    const isJson = typeof r.body === 'object' && r.body !== null;
    return new Response(isJson ? JSON.stringify(r.body) : String(r.body), { status: r.status, headers: { 'content-type': isJson ? 'application/json' : 'text/html' } });
  };
  return { fetch: f as typeof fetch, calls };
}
