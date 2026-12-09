// A `fetch` that answers from recorded fixture files and records each request. No test calls a
// live provider.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeClock } from '@launchwrighthq/testing';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures');

/** The test clock: 2026-11-11T12:00:00Z. */
export const NOW = new Date('2026-11-11T12:00:00Z');
export const now = (): Date => NOW;
/** A clock that stands at `NOW`, for the drivers. */
export const clock = fakeClock(NOW.toISOString());

export interface Exchange {
  method: string;
  /** The full URL, or a pattern of it. */
  url: string | RegExp;
  /** A fixture path under `fixtures/` of the module. */
  file?: string;
  body?: unknown;
  status?: number;
  /** Headers of the answer, besides `content-type`. */
  headers?: Record<string, string>;
}

export interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** A fixture file as parsed JSON. */
export function fixture(file: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, file), 'utf8'));
}

/** The raw bytes of a fixture file, as a provider sends them. */
export function rawFixture(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, file)));
}

/**
 * A `fetch` that answers each request with the first exchange whose method and URL match. A request
 * without a match fails the test with its method and URL.
 */
export function recordedFetch(exchanges: Exchange[]): { fetch: (input: string, init?: RequestInit) => Promise<Response>; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  return {
    calls,
    async fetch(input, init = {}) {
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = Object.fromEntries(new Headers(init.headers).entries());
      calls.push({ method, url: input, headers, body: typeof init.body === 'string' ? init.body : undefined });
      const match = exchanges.find((e) => e.method === method && (typeof e.url === 'string' ? e.url === input : e.url.test(input)));
      if (!match) throw new Error(`no recorded exchange for ${method} ${input}`);
      const body = match.file !== undefined ? fixture(match.file) : match.body;
      return new Response(JSON.stringify(body ?? {}), { status: match.status ?? 200, headers: { 'content-type': 'application/json', ...match.headers } });
    },
  };
}

/** The form fields of a recorded Stripe request body. */
export function formOf(call: RecordedCall | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(call?.body ?? ''));
}

/** The JSON of a recorded request body. */
export function jsonOf(call: RecordedCall | undefined): any {
  return JSON.parse(call?.body ?? '{}');
}
