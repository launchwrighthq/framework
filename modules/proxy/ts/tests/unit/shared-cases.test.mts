import { FakeCacheDriver, GuardedCacheDriver } from '@launchwrighthq/cache';
import { jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import {
  CacheBreakerStore,
  CircuitBreaker,
  classifyProbe,
  NON_GLOBAL_IPV4,
  pickDialIpv4,
  type ProbeFetch,
  probeThrough,
  ProxyEndpoint,
  redactUrl,
  scrub,
} from '../../src/index.mts';
import { type Answer, CASES, respond } from '../support/recorded.mts';

describe('cases.json: proxy URLs', () => {
  for (const c of CASES.endpoints) {
    it(`${c.fields.scheme} ${c.fields.host}`, () => {
      const p = new ProxyEndpoint(c.fields);
      expect(p.url()).toBe(c.url);
      expect(p.redactedUrl()).toBe(c.redacted);
      expect(new URL(p.url()).username).toBe(encodeURIComponent(c.fields.username ?? ''));
    });
  }
  for (const c of CASES.redact) {
    it(`redactUrl: ${c.in}`, () => expect(redactUrl(c.in)).toBe(c.out));
  }
  for (const c of CASES.scrub) {
    it(`scrub: ${c.in}`, () => expect(scrub(c.in, c.secrets)).toBe(c.out));
  }
});

describe('cases.json: probe classification', () => {
  for (const c of CASES.classify) {
    it(`${c.name}`, () => {
      const result = classifyProbe(c.observation, { refused: c.refused }, c.expectedExit);
      expect({ ok: result.ok, fault: result.fault, exitIp: result.exitIp }).toEqual({ fault: undefined, exitIp: undefined, ...c.expect });
    });
  }
});

type ProbeAnswer = Answer | { error: string };

/** A probe fetch that gives the answers in order, and counts the calls. */
function answering(answers: ProbeAnswer[]): { fetch: ProbeFetch; calls: () => number } {
  let calls = 0;
  const fetch: ProbeFetch = async () => {
    const a = answers[calls++]!;
    if ('error' in a) throw new TypeError('fetch failed', { cause: new Error(a.error) });
    return respond(a);
  };
  return { fetch, calls: () => calls };
}

const PROBED = new ProxyEndpoint(CASES.endpoints[0].fields);

describe('cases.json: probe through one or more origins', () => {
  for (const c of CASES.probe) {
    it(`${c.name}`, async () => {
      const origins = answering(c.answers);
      const result = await probeThrough(PROBED, {
        fetch: origins.fetch,
        url: c.answers.map((_: unknown, i: number) => `https://origin${i}.example/`),
        timeoutMs: 1000,
        rules: { refused: 'SESSION', ...(c.tokens !== undefined ? { tokens: c.tokens } : {}) },
        ipv4: c.ipv4 === true,
        ...(c.expectedExit !== undefined ? { expectedExit: c.expectedExit } : {}),
      });
      expect(result).toEqual(c.expect);
      expect(origins.calls()).toBe(c.calls ?? c.answers.length);
    });
  }
});

describe('cases.json: the IPv4 dial address of a gateway', () => {
  it('skips the non-global ranges of the shared cases', () => {
    expect([...NON_GLOBAL_IPV4]).toEqual(CASES.dialIpv4.nonGlobal);
  });
  for (const c of CASES.dialIpv4.picks) {
    it(`${c.name}`, () => expect(pickDialIpv4(c.answers) ?? null).toBe(c.expect));
  }
});

describe('CacheBreakerStore', () => {
  it('reads a cache outage as a closed provider', async () => {
    const cache = new FakeCacheDriver();
    const guarded = new GuardedCacheDriver(cache, { log: jsonLogger({ write: () => undefined }) });
    const breaker = new CircuitBreaker(1000, () => 0, new CacheBreakerStore(guarded));
    await breaker.report('a', 'PROVIDER');
    expect(await breaker.state('a')).toBe('open');
    cache.down = true;
    expect(await breaker.acquire('a')).toBe('pass');
  });
});
