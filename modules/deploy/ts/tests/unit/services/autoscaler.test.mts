import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { Autoscaler, type AutoscalerOptions, deployConfig, FakeServerProvider, FileScaleHold, poolEntry, type ServerSpec } from '../../../src/index.mts';
import { FakeRecordSet, FixedLoadSignal } from '../../../src/testing/index.mts';

const pool = (extra: Record<string, unknown> = {}) =>
  poolEntry.parse({
    provider: 'fake',
    locations: ['fsn1', 'nbg1'],
    image: 'ubuntu-24.04',
    min: 1,
    max: 6,
    currency: 'EUR',
    maxPerHour: 0.03,
    types: { cx22: { vcpu: 2, perHour: 0.01 }, cx32: { vcpu: 4, perHour: 0.02 } },
    ...extra,
  });

function world(desired: number, extra: Record<string, unknown> = {}, provider = new FakeServerProvider()) {
  const signal = new FixedLoadSignal({ burst: desired });
  const scaler = new Autoscaler({ project: 'app', pools: { burst: pool(extra) }, provider: () => provider, signal });
  return { scaler, provider, signal };
}

/** A clock that a test moves by hand. sleep() returns at once and keeps the wait. */
function handClock(start: string) {
  const c = {
    at: Date.parse(start),
    slept: [] as number[],
    now: () => c.at,
    date: () => new Date(c.at),
    sleep: async (ms: number) => void c.slept.push(ms),
  };
  return c;
}

/** A world with a hand clock at 10:30 on the day the fake provider dates its servers, and a hold in a temp folder. */
function timed(desired: number, extra: Record<string, unknown> = {}, opts: Partial<AutoscalerOptions> = {}, provider = new FakeServerProvider()) {
  const clock = handClock('2026-11-11T10:30:00Z');
  const signal = new FixedLoadSignal({ burst: desired });
  const hold = new FileScaleHold(mkdtempSync(join(tmpdir(), 'lw-hold-')), clock.now);
  const scaler = new Autoscaler({ project: 'app', pools: { burst: pool({ min: 0, ...extra }) }, provider: () => provider, signal, clock, hold, ...opts });
  return { clock, scaler, provider, signal, hold };
}

describe('autoscaler', () => {
  it('rents the difference with the pool labels, the first type and the first location', async () => {
    const { scaler, provider } = world(2);
    const r = await scaler.tick('burst');
    expect(r).toMatchObject({ pool: 'burst', before: 0, desired: 2, spendPerHour: 0.02, cap: 0.03, currency: 'EUR' });
    expect(r.created.map((s) => s.name)).toEqual(['app-burst-1', 'app-burst-2']);
    expect(provider.created[0]).toEqual({ name: 'app-burst-1', type: 'cx22', location: 'fsn1', image: 'ubuntu-24.04', labels: { 'lw-project': 'app', 'lw-pool': 'burst' } });
  });

  it('at its currency-per-hour cap the autoscaler rents nothing more', async () => {
    const { scaler, provider, signal } = world(3);
    await scaler.tick('burst');
    expect(provider.created).toHaveLength(3);
    signal.counts.burst = 6;
    const r = await scaler.tick('burst');
    expect(r.created).toEqual([]);
    expect(provider.created).toHaveLength(3);
    expect(r.spendPerHour).toBe(0.03);
    expect(r.reason).toBe('at the cap: spend 0.03 EUR/h, the cheapest type would pass 0.03 EUR/h; 3 not rented');
  });

  it('stops renting at the member that would pass the cap, and says how many it rented', async () => {
    const { scaler, provider } = world(5, { maxPerHour: 0.025 });
    const r = await scaler.tick('burst');
    expect(provider.created.map((s) => s.type)).toEqual(['cx22', 'cx22']);
    expect(r.spendPerHour).toBe(0.02);
    expect(r.reason).toMatch(/^rented 2, then at the cap/);
  });

  it('prices a member of an unknown type at the dearest type of the pool', async () => {
    const provider = new FakeServerProvider();
    await provider.create({ name: 'app-burst-1', type: 'cx99', location: 'fsn1', image: 'x', labels: { 'lw-project': 'app', 'lw-pool': 'burst' } });
    const { scaler } = world(3, {}, provider);
    const r = await scaler.tick('burst');
    expect(r.created).toHaveLength(1);
    expect(r.spendPerHour).toBe(0.03);
  });

  it('clamps the signal to min and max, and releases the newest members first', async () => {
    const { scaler, provider, signal } = world(9);
    signal.counts.burst = 3;
    await scaler.tick('burst');
    signal.counts.burst = 0;
    const r = await scaler.tick('burst');
    expect(r.desired).toBe(1);
    expect(r.released.map((s) => s.name)).toEqual(['app-burst-3', 'app-burst-2']);
    expect([...provider.servers.values()].map((s) => s.name)).toEqual(['app-burst-1']);
    signal.counts.burst = 100;
    const up = await scaler.tick('burst');
    expect(up.desired).toBe(6);
    expect(up.created).toHaveLength(2);
  });

  it('moves to the next location when the provider refuses one', async () => {
    const provider = new FakeServerProvider();
    const create = provider.create.bind(provider);
    provider.create = async (spec: ServerSpec) => {
      if (spec.location === 'fsn1') throw new LaunchwrightError('deploy.server.refused', 'fake: no capacity', { context: {} });
      return create(spec);
    };
    const { scaler } = world(1, {}, provider);
    expect((await scaler.tick('burst')).created[0]?.location).toBe('nbg1');
  });

  it('releases a member only in the last minutes of its billing step, the step that ends soonest first', async () => {
    const { clock, scaler, provider, signal } = timed(3, { billingStepMinutes: 60 });
    await scaler.tick('burst');
    signal.counts.burst = 1;
    clock.at = Date.parse('2026-11-11T10:30:00Z');
    const early = await scaler.tick('burst');
    expect(early.released).toEqual([]);
    expect(early.reason).toBe('released none; 2 wait for the last 10 min of their billing step');
    clock.at = Date.parse('2026-11-11T10:55:00Z');
    const due = await scaler.tick('burst');
    expect(due.released.map((s) => s.name)).toEqual(['app-burst-1', 'app-burst-2']);
    expect([...provider.servers.values()].map((s) => s.name)).toEqual(['app-burst-3']);
  });

  it('removes the record, waits for resolvers, drains, then destroys a released member', async () => {
    const records = new FakeRecordSet();
    const steps: string[] = [];
    const { clock, scaler, provider, signal } = timed(2, {}, { dns: { burst: records }, dnsSettleMs: 30_000, drain: async (m) => void steps.push(`drain ${m.name}`) });
    await scaler.tick('burst');
    const synced = await scaler.tick('burst');
    expect(synced.dns).toEqual({ added: ['192.0.2.1', '192.0.2.2'], removed: [] });
    signal.counts.burst = 1;
    const destroy = provider.destroy.bind(provider);
    provider.destroy = async (id) => {
      steps.push(`destroy ${id} after ${records.log.at(-1)} and ${clock.slept.join(',')} ms`);
      return destroy(id);
    };
    await scaler.tick('burst');
    expect(steps).toEqual(['drain app-burst-2', 'destroy 2 after remove 192.0.2.2 and 30000 ms']);
    expect(await records.addresses()).toEqual(['192.0.2.1']);
  });

  it('keeps every record while a running member has no address', async () => {
    const records = new FakeRecordSet();
    await records.add('198.51.100.9');
    const provider = new FakeServerProvider();
    const member = await provider.create({ name: 'app-burst-1', type: 'cx22', location: 'fsn1', image: 'x', labels: { 'lw-project': 'app', 'lw-pool': 'burst' } });
    (provider.servers.get(member.id) as { ipv4: string | null }).ipv4 = null;
    const { scaler } = timed(1, {}, { dns: { burst: records } }, provider);
    const r = await scaler.tick('burst');
    expect(r.dns).toEqual({ added: [], removed: [], note: 'app-burst-1 has no address: no record of origin.example.com is removed' });
  });

  it('releases nothing while a deploy holds the pool, and scales out as usual', async () => {
    const { clock, scaler, provider, signal, hold } = timed(3, { maxPerHour: 0.1 });
    await scaler.tick('burst');
    await hold.hold(['burst'], 45);
    signal.counts.burst = 1;
    const r = await scaler.tick('burst');
    expect(r.released).toEqual([]);
    expect(r.reason).toBe('deploy hold until 2026-11-11T11:15:00.000Z: would release 2');
    signal.counts.burst = 4;
    expect((await scaler.tick('burst')).created).toHaveLength(1);
    clock.at += 46 * 60_000;
    signal.counts.burst = 1;
    expect((await scaler.tick('burst')).released).toHaveLength(3);
    expect(provider.servers.size).toBe(1);
  });

  it('caps a hold at config deploy.holdMaxMinutes', async () => {
    const cfg = deployConfig.parse({ holdMaxMinutes: 10 });
    const hold = new FileScaleHold(mkdtempSync(join(tmpdir(), 'lw-hold-')), () => 0, cfg.holdMaxMinutes);
    await expect(hold.hold(['burst'], 11)).rejects.toMatchObject({ code: 'deploy.hold.minutes' });
    await hold.hold(['burst'], 10);
    expect(await hold.until('burst')).toBe(600_000);
  });

  it('refuses a pool without a cap, and a monthly provider', async () => {
    await expect(world(1, { maxPerHour: undefined }).scaler.tick('burst')).rejects.toMatchObject({ code: 'deploy.autoscaler.cap', context: { key: 'pools.burst.maxPerHour' } });
    await expect(world(1, {}, new FakeServerProvider({ billing: 'monthly' })).scaler.tick('burst')).rejects.toMatchObject({ code: 'deploy.autoscaler.monthly' });
  });
});
