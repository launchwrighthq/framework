// The signed URL token, the state diff, the desired state parser and the HTTP replay.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkSignedUrl, diffState, parseDesiredStack, signUrl } from '../../../src/index.mts';
import { replayFetch } from '../../../src/testing/index.mts';

const KEY = 'test-signing-key-0123456789abcdef0123';

describe('the signed URL token', () => {
  it('is base64url HMAC-SHA256 over the path, a newline and the expiry', async () => {
    const url = await signUrl('https://cdn.example.test/v/1/index.m3u8?q=1', KEY, 4_102_444_800);
    const expected = createHmac('sha256', KEY).update('/v/1/index.m3u8\n4102444800').digest('base64url');
    expect(url).toBe(`https://cdn.example.test/v/1/index.m3u8?q=1&lw_exp=4102444800&lw_sig=${expected}`);
  });

  it('checks the path, the expiry and the signature', async () => {
    const url = await signUrl('https://cdn.example.test/a.mp4', KEY, 2_000);
    expect(await checkSignedUrl(url, KEY, 1_999)).toEqual({ ok: true, expiresAt: 2_000 });
    expect(await checkSignedUrl(url, KEY, 2_001)).toEqual({ ok: false, reason: 'expired' });
    expect(await checkSignedUrl(url.replace('a.mp4', 'b.mp4'), KEY, 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(await checkSignedUrl(url.replace('lw_exp=2000', 'lw_exp=9000'), KEY, 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(await checkSignedUrl(url, 'another-key-0123456789abcdef0123456', 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(await checkSignedUrl('https://cdn.example.test/a.mp4', KEY)).toEqual({ ok: false, reason: 'missing' });
    expect(await checkSignedUrl('https://cdn.example.test/a.mp4?lw_exp=-1&lw_sig=x', KEY)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('replaces an old token and refuses a bad expiry', async () => {
    const once = await signUrl('https://cdn.example.test/a.mp4', KEY, 2_000);
    const twice = await signUrl(once, KEY, 3_000);
    expect(new URL(twice).searchParams.getAll('lw_sig')).toHaveLength(1);
    expect(new URL(twice).searchParams.get('lw_exp')).toBe('3000');
    await expect(signUrl('https://cdn.example.test/a', KEY, 1.5)).rejects.toMatchObject({ code: 'edge.signed_url.expires' });
  });
});

describe('diffState', () => {
  it('gives creates and updates in key order, compares values by content, and never deletes', () => {
    const desired = { 'b 1': { x: 1, y: [1, 2] }, 'a 1': 'present', 'c 1': true };
    const current = { 'b 1': { y: [1, 2], x: 1 }, 'c 1': false, 'z stray': 'present' };
    expect(diffState(desired, current)).toEqual([
      { key: 'a 1', action: 'create', to: 'present' },
      { key: 'c 1', action: 'update', from: false, to: true },
    ]);
  });
});

describe('parseDesiredStack', () => {
  it('parses each capability with its schema defaults and options, in spec order', () => {
    const stack = parseDesiredStack(
      'production',
      'p.toml',
      `[purge]\nprovider = "cloudflare"\n\n[dns]\nprovider = "bunny"\noptions = { dnsZoneId = 7 }\nrecords = [ { type = "A", name = "www.example.com", content = "203.0.113.10" } ]\n`,
    );
    expect(stack.entries).toEqual([
      { capability: 'purge', provider: 'cloudflare', settings: {}, options: {} },
      { capability: 'dns', provider: 'bunny', settings: { records: [{ type: 'A', name: 'www.example.com', content: '203.0.113.10', ttl: 300 }] }, options: { dnsZoneId: 7 } },
    ]);
  });

  it('names the file and the key of each error', () => {
    const cases: Array<[string, string]> = [
      ['[cache]\nprovider = "x"\n', 'p.toml: cache is not an edge capability'],
      ['[kv]\nnamespace = "x"\n', 'p.toml: kv.provider is missing'],
      ['[kv]\nprovider = "cloudflare"\nnamespace = "x"\nttl = 5\n', 'p.toml: kv '],
      ['[cdn]\nprovider = "bunny"\nhost = "not a host"\norigin = "o.example.com"\n', 'p.toml: cdn.host must be a hostname'],
      ['[waf]\nprovider = "cloudflare"\nrules = [ { description = "x", action = "block" } ]\n', 'p.toml: waf.rules.0 a rule needs paths, countries or ips'],
      ['not toml = = 1', 'p.toml: (file) is not valid TOML'],
    ];
    for (const [text, message] of cases) {
      expect(() => parseDesiredStack('p', 'p.toml', text)).toThrow(message);
    }
  });
});

describe('replayFetch', () => {
  const exchange = {
    request: { method: 'POST', url: 'https://api.example.test/x', headers: { authorization: 'Bearer t' }, body: { a: 1, b: [1] } },
    response: { status: 201, body: { ok: true } },
  };

  it('answers a call that matches the recorded request', async () => {
    const r = replayFetch([exchange]);
    const res = await r.fetch('https://api.example.test/x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: '{"b":[1],"a":1}' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    r.assertDone();
  });

  it('fails a call with another URL, header or body, an extra call and an unused exchange', async () => {
    await expect(replayFetch([exchange]).fetch('https://api.example.test/y', { method: 'POST' })).rejects.toThrow('does not match the recorded request');
    await expect(replayFetch([exchange]).fetch('https://api.example.test/x', { method: 'POST', headers: { authorization: 'Bearer u' }, body: '{}' })).rejects.toThrow(
      'header authorization',
    );
    await expect(replayFetch([exchange]).fetch('https://api.example.test/x', { method: 'POST', headers: { authorization: 'Bearer t' }, body: '{"a":2,"b":[1]}' })).rejects.toThrow(
      'does not match the recorded',
    );
    await expect(replayFetch([]).fetch('https://api.example.test/x')).rejects.toThrow('has no recorded exchange');
    expect(() => replayFetch([exchange]).assertDone()).toThrow('1 exchanges were recorded, 0 were used');
  });
});
