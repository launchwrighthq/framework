import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SafeFetch, SafeFetchInit } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { abuseCommand, DEFAULT_LIST_URL } from '../../../src/index.mts';

const UPSTREAM = ['# upstream comment', 'zz.example', 'AA.example', 'mm.example', 'aa.example', ''].join('\n');

function served(status = 200, body = UPSTREAM): { fetch: SafeFetch; urls: string[]; inits: Array<SafeFetchInit | undefined> } {
  const urls: string[] = [];
  const inits: Array<SafeFetchInit | undefined> = [];
  return {
    urls,
    inits,
    fetch: async (url, init) => {
      urls.push(String(url));
      inits.push(init);
      return new Response(body, { status });
    },
  };
}

async function run(args: string[], fetch?: SafeFetch, config?: Record<string, unknown>) {
  const cwd = mkdtempSync(join(tmpdir(), 'lw-abuse-cmd-'));
  const out: string[] = [];
  const err: string[] = [];
  const code = await abuseCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), ...(fetch ? { fetch } : {}), ...(config ? { config } : {}) });
  return { code, out, err, cwd };
}

describe('lw abuse disposable update', () => {
  it('downloads --from and writes --out sorted and deduped', async () => {
    const s = served();
    const r = await run(['disposable', 'update', '--from', 'https://lists.example/list.conf', '--out', 'data/list.txt', '--min', '3'], s.fetch);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    const file = join(r.cwd, 'data', 'list.txt');
    expect(r.out).toEqual([`wrote ${file}: 3 domains from https://lists.example/list.conf`]);
    expect(readFileSync(file, 'utf8').split('\n').slice(3)).toEqual(['aa.example', 'mm.example', 'zz.example', '']);
    expect(s.urls).toEqual(['https://lists.example/list.conf']);
    const eq = await run(['disposable', 'update', '--from=https://lists.example/list.conf', '--out=list.txt', '--min=3'], s.fetch);
    expect(eq.code).toBe(0);
  });

  it('downloads the public list without --from', async () => {
    const s = served();
    await run(['disposable', 'update', '--out', 'list.txt', '--min', '1'], s.fetch);
    expect(s.urls).toEqual([DEFAULT_LIST_URL]);
  });

  it('gives the download a deadline of 60 seconds', async () => {
    const s = served();
    await run(['disposable', 'update', '--out', 'list.txt', '--min', '1'], s.fetch);
    expect(s.inits.map((i) => i?.timeoutMs)).toEqual([60_000]);
  });

  it('takes the deadline from config key abuse.disposable.downloadTimeoutMs', async () => {
    const s = served();
    await run(['disposable', 'update', '--out', 'list.txt', '--min', '1'], s.fetch, { abuse: { disposable: { downloadTimeoutMs: 5_000 } } });
    expect(s.inits.map((i) => i?.timeoutMs)).toEqual([5_000]);
  });

  it('exits 1 for an HTTP error and for a short list, and writes nothing', async () => {
    const bad = await run(['disposable', 'update', '--from', 'https://lists.example/x', '--out', 'list.txt'], served(404).fetch);
    expect(bad.code).toBe(1);
    expect(bad.err).toEqual(['lw abuse: https://lists.example/x answered HTTP 404']);
    const short = await run(['disposable', 'update', '--from', 'https://lists.example/x', '--out', 'list.txt'], served().fetch);
    expect(short.code).toBe(1);
    expect(short.err[0]).toMatch(/has 3 domains, under 1000/);
  });

  it('downloads through safeFetch by default, which refuses a private address', async () => {
    const r = await run(['disposable', 'update', '--from', 'https://127.0.0.1/list', '--out', 'list.txt']);
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/safeFetch refused/);
  });

  it('prints the usage and exits 2 for a bad call', async () => {
    for (const args of [[], ['disposable'], ['disposable', 'fetch'], ['disposable', 'update', '--nope'], ['disposable', 'update', '--from'], ['disposable', 'update', '--from', 'http://x.example/l'], ['disposable', 'update', '--min', '0']]) {
      const r = await run(args, served().fetch);
      expect({ args, code: r.code }).toEqual({ args, code: 2 });
      expect(r.err[0]).toMatch(/^lw abuse: /);
      expect(r.err[1]).toMatch(/^usage: lw abuse disposable update/);
    }
  });
});
