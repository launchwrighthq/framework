import { FakeCacheDriver, GuardedCacheDriver } from '@launchwrighthq/cache';
import { jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { abuseConfig, decide, defineMismatchSignal, defineRiskSignal, DisposableDomains, RiskService, subnetOf } from '../../../src/index.mts';

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function setup(risk: Record<string, unknown> = {}) {
  const clock = fakeClock('2026-11-11T10:15:00Z');
  const cache = new FakeCacheDriver({ now: () => clock.now() });
  const cfg = abuseConfig.parse({ risk });
  const svc = new RiskService({ cache, disposable: new DisposableDomains(), clock }, cfg.risk);
  return { svc, cache, clock };
}

const signup = (over: Record<string, unknown> = {}) => ({ ip: '203.0.113.7', email: 'ann.lee@example.org', userAgent: BROWSER, ...over });

describe('RiskService.score', () => {
  it('gives 0 and allow for a plain sign-up', async () => {
    const { svc } = setup();
    expect(await svc.score(signup())).toEqual({ score: 0, reasons: [], decision: 'allow', points: {} });
  });

  it('scores a disposable domain, a bot agent and a missing agent', async () => {
    const { svc } = setup();
    expect(await svc.score(signup({ email: 'x@inbox.mailinator.com' }))).toMatchObject({ score: 50, reasons: ['disposable_email'], decision: 'review' });
    expect(await svc.score(signup({ ip: '198.51.100.1', userAgent: 'python-requests/2.32.3' }))).toMatchObject({ score: 40, reasons: ['user_agent_bot'] });
    expect(await svc.score(signup({ ip: '198.51.100.2', userAgent: undefined }))).toMatchObject({ score: 25, reasons: ['user_agent_missing'] });
    const all = await svc.score({ ip: '192.0.2.1', email: 'a123@mailinator.com', userAgent: 'curl/8.5.0', country: 'T1' });
    expect(all).toMatchObject({ score: 100, decision: 'block', reasons: ['disposable_email', 'user_agent_bot', 'tor_exit', 'email_digits'] });
    expect(all.points).toEqual({ disposable_email: 50, user_agent_bot: 40, tor_exit: 20, email_digits: 10 });
  });

  it('counts sign-ups per address, /24 and domain in the hour', async () => {
    const { svc, clock } = setup({ ipPerHour: 2, subnetPerHour: 3, domainPerHour: 4 });
    const reasons: string[][] = [];
    for (let i = 0; i < 5; i += 1) {
      reasons.push((await svc.score(signup({ ip: i < 3 ? '203.0.113.7' : `203.0.113.${10 + i}`, email: `u${i}x@corp.example` }))).reasons);
    }
    expect(reasons).toEqual([[], [], ['ip_velocity'], ['subnet_velocity'], ['subnet_velocity', 'domain_velocity']]);
    // The next hour starts new windows.
    await clock.advance(3_600_000);
    expect((await svc.score(signup({ email: 'later@corp.example' }))).reasons).toEqual([]);
  });

  it('never counts a common mail provider for domain_velocity', async () => {
    const { svc, cache } = setup({ domainPerHour: 1 });
    for (let i = 0; i < 3; i += 1) await svc.score(signup({ ip: `192.0.2.${i}`, email: `p${i}a@gmail.com` }));
    expect(cache.calls.some((c) => c.key.includes(':domain:gmail.com'))).toBe(false);
  });

  it('record: false reads the counters without a count', async () => {
    const { svc } = setup({ ipPerHour: 1 });
    await svc.score(signup());
    expect((await svc.score(signup(), { record: false })).reasons).toEqual(['ip_velocity']);
    expect((await svc.score(signup(), { record: false })).reasons).toEqual(['ip_velocity']);
    const fresh = setup({ ipPerHour: 1 });
    expect((await fresh.svc.score(signup(), { record: false })).reasons).toEqual([]);
    expect((await fresh.svc.score(signup(), { record: false })).reasons).toEqual([]);
  });

  it('gives no velocity points when the cache is down', async () => {
    const fake = new FakeCacheDriver();
    const cache = new GuardedCacheDriver(fake, { log: jsonLogger({ write: () => undefined }) });
    const cfg = abuseConfig.parse({ risk: { ipPerHour: 1 } });
    const svc = new RiskService({ cache, disposable: new DisposableDomains() }, cfg.risk);
    fake.down = true;
    for (let i = 0; i < 3; i += 1) expect((await svc.score(signup())).score).toBe(0);
  });

  it('runs project signals, with fractions, mismatch hooks, weight overrides and replacement', async () => {
    const { svc } = setup({ weights: { email_digits: 0, phone_voip: 30 } });
    svc.use(defineRiskSignal({ id: 'phone_voip', weight: 10, check: (ctx) => ctx.input.signals?.voip === true }));
    svc.use(defineRiskSignal({ id: 'half', weight: 40, check: async () => 0.5 }));
    svc.use(defineMismatchSignal({ id: 'lang_mismatch', weight: 12, left: (ctx) => ctx.input.country, right: (ctx) => ctx.input.signals?.langCountry as string | undefined }));
    const r = await svc.score(signup({ email: 'bob999@example.org', country: 'de', signals: { voip: true, langCountry: 'BR', claimedCountry: 'DE' } }));
    expect(r.points).toEqual({ phone_voip: 30, half: 20, lang_mismatch: 12 });
    expect(r.score).toBe(62);
    svc.use(defineRiskSignal({ id: 'half', weight: 40, check: () => false }));
    svc.remove('phone_voip');
    expect((await svc.score(signup({ ip: '192.0.2.200', country: 'DE', signals: { claimedCountry: 'FR' } }))).points).toEqual({ country_mismatch: 15 });
    expect(svc.signals().map((s) => [s.id, s.weight])).toContainEqual(['email_digits', 0]);
  });

  it('wraps a failing signal and refuses an email without @', async () => {
    const { svc } = setup();
    svc.use(defineRiskSignal({ id: 'broken', weight: 5, check: () => { throw new Error('lookup down'); } }));
    await expect(svc.score(signup())).rejects.toMatchObject({ code: 'abuse.risk.signal', context: { signal: 'broken' } });
    await expect(svc.score(signup({ email: 'nope' }))).rejects.toMatchObject({ code: 'abuse.risk.input' });
  });

  it('refuses a bad signal id or weight', () => {
    expect(() => defineRiskSignal({ id: 'Bad-Id', weight: 1, check: () => true })).toThrow(expect.objectContaining({ code: 'abuse.risk.signal' }));
    expect(() => defineRiskSignal({ id: 'ok', weight: 101, check: () => true })).toThrow(expect.objectContaining({ code: 'abuse.risk.signal' }));
  });
});

describe('thresholds and subnets', () => {
  it('decide uses the review and block thresholds', () => {
    const t = { allow: 0, review: 30, block: 70 };
    expect([0, 29, 30, 69, 70, 100].map((s) => decide(s, t))).toEqual(['allow', 'allow', 'review', 'review', 'block', 'block']);
    expect(decide(100, { allow: 0, review: 50, block: 101 })).toBe('review');
  });

  it('config refuses review over block and an allow other than 0', () => {
    expect(abuseConfig.safeParse({ risk: { thresholds: { review: 80, block: 70 } } }).success).toBe(false);
    expect(abuseConfig.safeParse({ risk: { thresholds: { allow: 10 } } }).success).toBe(false);
  });

  it('subnetOf gives the /24 or the /64, also for a mapped address', () => {
    expect(subnetOf('203.0.113.77')).toBe('203.0.113.0/24');
    expect(subnetOf('::ffff:203.0.113.77')).toBe('203.0.113.0/24');
    expect(subnetOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(subnetOf('not an ip')).toBeNull();
  });
});
