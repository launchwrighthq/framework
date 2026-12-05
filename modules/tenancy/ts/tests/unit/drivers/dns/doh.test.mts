import { createApp, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { DnsManager, DOH_URL, DohDnsLookup, TENANCY_FETCH, unquoteTxt } from '../../../../src/index.mts';
import { dohStub } from '../../../support/doh-stub.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

describe('DohDnsLookup', () => {
  it('asks the Cloudflare JSON endpoint for TXT with the dns-json accept header', async () => {
    const stub = dohStub();
    await new DohDnsLookup({}, { fetch: stub.fetch }).txt('_LW-Verify.One.Example.Test.');
    expect(stub.requests).toEqual([{ url: `${DOH_URL}?name=_lw-verify.one.example.test&type=TXT`, accept: 'application/dns-json' }]);
  });

  it('takes the fetch of TENANCY_FETCH through the DnsManager', async () => {
    const app = createApp({ providers: [], config: {} });
    const stub = dohStub();
    app.instance(TENANCY_FETCH, stub.fetch);
    const d = new DnsManager({ default: 'doh', drivers: { doh: { url: 'https://dns.example.test/resolve' } } }, app).driver();
    expect(await d.txt('_lw-verify.one.example.test')).toEqual(['lw-verify=token-one']);
    expect(stub.requests[0]?.url).toBe('https://dns.example.test/resolve?name=_lw-verify.one.example.test&type=TXT');
  });

  it('fails with tenancy.dns.lookup on an HTTP error, a body that is not DNS JSON, and a network error', async () => {
    const answers: Array<() => Promise<Response>> = [
      async () => new Response('busy', { status: 503 }),
      async () => new Response('<html>', { status: 200 }),
      async () => Response.json({ Answer: [] }),
    ];
    for (const answer of answers) {
      const err = await failure(new DohDnsLookup({}, { fetch: answer as typeof fetch }).txt('x.example.test'));
      expect(err.code).toBe('tenancy.dns.lookup');
      expect(err.context).toMatchObject({ name: 'x.example.test', driver: 'doh' });
    }
    const cause = new TypeError('fetch failed');
    const err = await failure(
      new DohDnsLookup({}, { fetch: (async () => Promise.reject(cause)) as typeof fetch }).txt('x.example.test'),
    );
    expect(err.code).toBe('tenancy.dns.lookup');
    expect(err.cause).toBe(cause);
  });

  it('refuses a config with a bad url or timeout', () => {
    expect(() => new DohDnsLookup({ url: 'not a url' })).toThrow();
    expect(() => new DohDnsLookup({ timeoutMs: 0 })).toThrow();
  });
});

describe('unquoteTxt', () => {
  it('joins quoted strings and keeps escaped quotes', () => {
    expect(unquoteTxt('"a=1; " "b=2"')).toBe('a=1; b=2');
    expect(unquoteTxt('"say \\"hi\\""')).toBe('say "hi"');
    expect(unquoteTxt('plain')).toBe('plain');
  });
});
