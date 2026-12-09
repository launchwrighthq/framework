// The deploy probe against a fake host: the good answers and each problem it reports.
import { describe, expect, it } from 'vitest';
import { edgeConfig, probeSite } from '../../../src/index.mts';

type Answer = { status: number; type?: string; location?: string } | Error;

const HTML = 'text/html; charset=utf-8';
const GOOD: Record<string, Answer> = {
  '/': { status: 200, type: HTML },
  '/lw-probe-route': { status: 200, type: HTML },
  '/assets/lw-probe-missing.js': { status: 404, type: 'text/plain' },
};

/** A fetch that answers each path from `answers` and records each URL and its redirect mode. */
function host(answers: Record<string, Answer>): { fetch: typeof fetch; calls: Array<{ url: string; redirect?: RequestRedirect | undefined }> } {
  const calls: Array<{ url: string; redirect?: RequestRedirect | undefined }> = [];
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, redirect: init?.redirect });
    const answer = answers[new URL(url).pathname];
    if (answer === undefined) throw new Error(`no answer for ${url}`);
    if (answer instanceof Error) throw answer;
    const headers = new Headers();
    if (answer.type !== undefined) headers.set('content-type', answer.type);
    if (answer.location !== undefined) headers.set('location', answer.location);
    return new Response(answer.status === 204 || (answer.status >= 300 && answer.status < 400) ? null : 'body', { status: answer.status, headers });
  };
  return { fetch: fake as typeof fetch, calls };
}

describe('probeSite', () => {
  it('ends each request after config key edge.assets.probeTimeoutMs', async () => {
    const { probeTimeoutMs } = edgeConfig.parse({ assets: { probeTimeoutMs: 20 } }).assets;
    const stuck = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)))) as typeof fetch;
    const out = await probeSite('https://app.example.test/', { fetch: stuck, timeoutMs: probeTimeoutMs });
    expect(out.ok).toBe(false);
    expect(out.checks.map((c) => c.problem?.startsWith('request failed'))).toEqual([true, true, true]);
  });

  it('passes a good host with three manual-redirect GET requests', async () => {
    const h = host(GOOD);
    const out = await probeSite('https://app.example.test/', { fetch: h.fetch });
    expect(h.calls).toEqual([
      { url: 'https://app.example.test/', redirect: 'manual' },
      { url: 'https://app.example.test/lw-probe-route', redirect: 'manual' },
      { url: 'https://app.example.test/assets/lw-probe-missing.js', redirect: 'manual' },
    ]);
    expect(out).toEqual({
      url: 'https://app.example.test/',
      ok: true,
      checks: [
        { path: '/', status: 200, contentType: HTML, ok: true },
        { path: '/lw-probe-route', status: 200, contentType: HTML, ok: true },
        { path: '/assets/lw-probe-missing.js', status: 404, contentType: 'text/plain', ok: true },
      ],
    });
  });

  it('probes the missing asset under the given prefix', async () => {
    const h = host({ ...GOOD, '/static/lw-probe-missing.js': { status: 404 } });
    const out = await probeSite('https://app.example.test', { prefix: '/static/', fetch: h.fetch });
    expect(h.calls.map((c) => c.url)[2]).toBe('https://app.example.test/static/lw-probe-missing.js');
    expect(out.ok).toBe(true);
  });

  it('fails a route redirect with redirect loop risk and the location', async () => {
    const h = host({ ...GOOD, '/lw-probe-route': { status: 307, location: '/' } });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.ok).toBe(false);
    expect(out.checks[1]).toEqual({ path: '/lw-probe-route', status: 307, contentType: '', location: '/', ok: false, problem: 'redirect loop risk' });
  });

  it('fails a root answer that is not the shell', async () => {
    const h = host({ ...GOOD, '/': { status: 200, type: 'application/json' } });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.ok).toBe(false);
    expect(out.checks[0]).toEqual({ path: '/', status: 200, contentType: 'application/json', ok: false, problem: 'not the shell' });
  });

  it('fails a route that answers 404 as not the shell', async () => {
    const h = host({ ...GOOD, '/lw-probe-route': { status: 404, type: HTML } });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.checks[1]?.problem).toBe('not the shell');
  });

  it('fails a shell answer for a missing asset', async () => {
    const h = host({ ...GOOD, '/assets/lw-probe-missing.js': { status: 200, type: HTML } });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.ok).toBe(false);
    expect(out.checks[2]).toEqual({ path: '/assets/lw-probe-missing.js', status: 200, contentType: HTML, ok: false, problem: 'shell served for a missing asset' });
  });

  it('fails a missing asset that answers other than 404', async () => {
    const h = host({ ...GOOD, '/assets/lw-probe-missing.js': { status: 302, location: '/' } });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.checks[2]).toEqual({ path: '/assets/lw-probe-missing.js', status: 302, contentType: '', location: '/', ok: false, problem: 'missing asset not 404' });
  });

  it('records a fetch error as a failed check and probes the other paths', async () => {
    const h = host({ ...GOOD, '/': new Error('connect ECONNREFUSED') });
    const out = await probeSite('https://app.example.test', { fetch: h.fetch });
    expect(out.ok).toBe(false);
    expect(out.checks[0]).toEqual({ path: '/', status: 0, contentType: '', ok: false, problem: 'request failed: connect ECONNREFUSED' });
    expect(out.checks.slice(1).every((c) => c.ok)).toBe(true);
  });
});
