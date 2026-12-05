import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { Clock } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { createHttpClient, HTTP_CLIENT, retryAfterMs } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

/** A fake fetch that answers from a list and records each request. */
function script(answers: Array<Response | Error>): { fetch: (req: Request) => Promise<Response>; seen: Request[] } {
  const seen: Request[] = [];
  return {
    seen,
    fetch: async (req) => {
      seen.push(req);
      const next = answers.shift();
      if (next === undefined) throw new Error('no more answers');
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

/** A clock that only moves when the client sleeps. */
function clock(start = 0): Clock & { waits: number[] } {
  let t = start;
  const waits: number[] = [];
  return {
    waits,
    now: () => t,
    date: () => new Date(t),
    sleep: async (ms) => {
      waits.push(ms);
      t += ms;
    },
  };
}

describe('createHttpClient', () => {
  it('retries an idempotent method after 503 and a network error, with exponential backoff and full jitter', async () => {
    const s = script([new Response('busy', { status: 503 }), new TypeError('fetch failed'), new Response('ok')]);
    const c = clock();
    const client = createHttpClient({ fetch: s.fetch, clock: c, random: () => 0.5, baseDelayMs: 100 });
    const res = await client('https://api.example.com/items');
    expect(await res.text()).toBe('ok');
    expect(s.seen).toHaveLength(3);
    expect(c.waits).toEqual([50, 100]);
  });

  it('sends a PUT body again on each attempt', async () => {
    const s = script([new Response(null, { status: 502 }), new Response(null, { status: 204 })]);
    const c = clock();
    const client = createHttpClient({ fetch: s.fetch, clock: c });
    await client('https://api.example.com/items/1', { method: 'PUT', body: '{"a":1}' });
    expect(await Promise.all(s.seen.map((r) => r.text()))).toEqual(['{"a":1}', '{"a":1}']);
  });

  it('never retries POST or PATCH', async () => {
    for (const method of ['POST', 'PATCH']) {
      const s = script([new Response(null, { status: 503 }), new Response('ok')]);
      const client = createHttpClient({ fetch: s.fetch, clock: clock() });
      expect((await client('https://api.example.com/x', { method, body: 'x' })).status).toBe(503);
      expect(s.seen).toHaveLength(1);
    }
    const failing = script([new TypeError('fetch failed')]);
    await expect(createHttpClient({ fetch: failing.fetch })('https://api.example.com/x', { method: 'POST' })).rejects.toMatchObject({ code: 'http.client.failed' });
  });

  it('waits the Retry-After of a 429 in seconds or as an HTTP date', async () => {
    const date = new Date(Date.UTC(2026, 0, 1, 0, 0, 3)).toUTCString();
    const s = script([new Response(null, { status: 429, headers: { 'retry-after': '2' } }), new Response(null, { status: 503, headers: { 'retry-after': date } }), new Response('ok')]);
    const c = clock(Date.UTC(2026, 0, 1));
    const client = createHttpClient({ fetch: s.fetch, clock: c });
    expect((await client('https://api.example.com/x')).status).toBe(200);
    expect(c.waits).toEqual([2_000, 1_000]);
    expect(retryAfterMs('soon', 0)).toBeUndefined();
  });

  it('returns the last response when a wait passes the deadline, and stops after the retries', async () => {
    const c = clock();
    const late = script([new Response(null, { status: 503, headers: { 'retry-after': '60' } })]);
    const res = await createHttpClient({ fetch: late.fetch, clock: c, deadlineMs: 10_000 })('https://api.example.com/x');
    expect(res.status).toBe(503);
    expect(c.waits).toEqual([]);
    const always = script(Array.from({ length: 5 }, () => new Response(null, { status: 500 })));
    const out = await createHttpClient({ fetch: always.fetch, clock: c, retries: 2 })('https://api.example.com/x');
    expect(out.status).toBe(500);
    expect(always.seen).toHaveLength(3);
  });

  it('aborts an attempt at the total deadline with http.client.deadline', async () => {
    const hang = (req: Request): Promise<Response> =>
      new Promise((_resolve, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason as Error)));
    await expect(createHttpClient({ fetch: hang })('https://api.example.com/x', { deadlineMs: 30 })).rejects.toMatchObject({ code: 'http.client.deadline' });
  });

  it('ends the call at the deadline after a garbage collection while the attempt waits', async () => {
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;
    const hang = (req: Request): Promise<Response> => {
      const answer = new Promise<Response>((_resolve, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason as Error)));
      // The client waits on `answer` by now, so only the deadline timer holds the attempt.
      setImmediate(collect);
      return answer;
    };
    await expect(createHttpClient({ fetch: hang })('https://api.example.com/x', { deadlineMs: 100 })).rejects.toMatchObject({ code: 'http.client.deadline' });
  });

  it('does not retry 404, and gives the caller abort as it is', async () => {
    const s = script([new Response(null, { status: 404 })]);
    expect((await createHttpClient({ fetch: s.fetch })('https://api.example.com/x')).status).toBe(404);
    const caller = new AbortController();
    caller.abort(new Error('caller gave up'));
    const never = (req: Request): Promise<Response> => Promise.reject(req.signal.reason as Error);
    await expect(createHttpClient({ fetch: never })('https://api.example.com/x', { signal: caller.signal })).rejects.toThrow('caller gave up');
  });

  it('keeps the user name, the password, the query and the fragment out of every error message', async () => {
    const secret = /alice|s3cret|tok-123|frag/;
    const message = async (p: Promise<unknown>): Promise<string> => {
      const err = (await p.then(
        () => undefined,
        (e: unknown) => e,
      )) as Error & { cause?: unknown };
      expect(err).toBeInstanceOf(Error);
      return `${err.message} ${String(err.cause ?? '')}`;
    };
    const withCredentials = await message(createHttpClient()('https://alice:s3cret@api.example.com/v1/items?token=tok-123#frag'));
    expect(withCredentials).toContain('https://api.example.com/v1/items');
    expect(withCredentials).not.toMatch(secret);
    const failing = script([new TypeError('fetch failed')]);
    const failed = await message(createHttpClient({ fetch: failing.fetch, retries: 0 })('https://api.example.com/v1/items?token=tok-123#frag'));
    expect(failed).toContain('GET https://api.example.com/v1/items failed');
    expect(failed).not.toMatch(secret);
    const hang = (req: Request): Promise<Response> => new Promise((_resolve, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason as Error)));
    const late = await message(createHttpClient({ fetch: hang })('https://api.example.com/v1/items?token=tok-123', { deadlineMs: 20 }));
    expect(late).toContain('https://api.example.com/v1/items passed its deadline');
    expect(late).not.toMatch(secret);
  });

  it('is bound as HTTP_CLIENT from config http.client', async () => {
    const app = await bootApp({ http: { client: { retries: 0 } } });
    expect(typeof app.get(HTTP_CLIENT)).toBe('function');
    expect(app.config.section('http')).toMatchObject({ client: { retries: 0, baseDelayMs: 200, maxDelayMs: 5_000, deadlineMs: 30_000 } });
  });
});
