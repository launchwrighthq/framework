// The velocity counters through named policies of the `ratelimit` module (RATE_POLICIES of `http`).
import { FakeCacheDriver } from '@launchwrighthq/cache';
import type { RatePolicies, RateSubject } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { abuseConfig, DisposableDomains, RiskService } from '../../../src/index.mts';

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/** RATE_POLICIES with one fixed limit per name, counted per subject. It records each call. */
function policies(limits: Record<string, number>, calls: string[]): RatePolicies {
  const counts = new Map<string, number>();
  const answer = (name: string, subject: RateSubject, take: boolean) => {
    const key = `${name}|${JSON.stringify(subject)}`;
    const used = counts.get(key) ?? 0;
    const limit = limits[name] as number;
    const ok = used + 1 <= limit;
    if (ok && take) counts.set(key, used + 1);
    const now = take && ok ? used + 1 : used;
    return { ok, policy: name, limit, remaining: limit - now, resetAt: 0, retryAfterMs: ok ? 0 : 1_000 };
  };
  return {
    has: (name) => Object.hasOwn(limits, name),
    async take(name, subject) {
      calls.push(`take ${name} ${JSON.stringify(subject)}`);
      return answer(name, subject, true);
    },
    async peek(name, subject) {
      calls.push(`peek ${name}`);
      return answer(name, subject, false);
    },
    route: () => {
      throw new Error('not used');
    },
  };
}

function setup(limits: Record<string, number>, risk: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const cache = new FakeCacheDriver();
  const cfg = abuseConfig.parse({ risk });
  const bound = policies(limits, calls);
  const svc = new RiskService({ cache, disposable: new DisposableDomains(), policies: () => bound }, cfg.risk);
  return { svc, cache, calls };
}

const signup = (ip: string, email: string) => ({ ip, email, userAgent: BROWSER });

describe('abuse velocity counters with ratelimit policies', () => {
  it('fires ip_velocity when policy abuse.ip-velocity refuses, and keeps the cache for the rest', async () => {
    const { svc, calls } = setup({ 'abuse.ip-velocity': 2 }, { ipPerHour: 100, subnetPerHour: 100, domainPerHour: 100 });
    const reasons: string[][] = [];
    for (let i = 0; i < 3; i += 1) reasons.push((await svc.score(signup('203.0.113.7', `u${i}x@corp.example`))).reasons);
    expect(reasons).toEqual([[], [], ['ip_velocity']]);
    expect(calls).toEqual(Array.from({ length: 3 }, () => 'take abuse.ip-velocity {"ip":"203.0.113.7"}'));
  });

  it('keys the subnet and the domain policies by their own field', async () => {
    const { svc, calls } = setup({ 'abuse.subnet-velocity': 1, 'abuse.domain-velocity': 1 });
    expect((await svc.score(signup('203.0.113.7', 'a@corp.example'))).reasons).toEqual([]);
    expect((await svc.score(signup('203.0.113.8', 'b@corp.example'))).reasons).toEqual(['subnet_velocity', 'domain_velocity']);
    expect(calls).toContain('take abuse.subnet-velocity {"subnet":"203.0.113.0/24"}');
    expect(calls).toContain('take abuse.domain-velocity {"domain":"corp.example"}');
  });

  it('peeks without a take for record: false', async () => {
    const { svc, calls } = setup({ 'abuse.ip-velocity': 1 });
    expect((await svc.score(signup('203.0.113.7', 'a@corp.example'))).reasons).toEqual([]);
    expect((await svc.score(signup('203.0.113.7', 'a@corp.example'), { record: false })).reasons).toEqual(['ip_velocity']);
    expect(calls).toEqual(['take abuse.ip-velocity {"ip":"203.0.113.7"}', 'peek abuse.ip-velocity']);
  });

  it('keeps the hourly cache counters without a matching policy', async () => {
    const { svc, calls } = setup({ 'api.default': 1 }, { ipPerHour: 1 });
    const reasons: string[][] = [];
    for (let i = 0; i < 2; i += 1) reasons.push((await svc.score(signup('203.0.113.7', `u${i}x@corp.example`))).reasons);
    expect(reasons).toEqual([[], ['ip_velocity']]);
    expect(calls).toEqual([]);
  });
});
