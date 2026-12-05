// `ProxyPool` faults, probes, sessions and secrets on the test Postgres.
import { testDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { proxyCommand } from '../../../src/commands/proxy.command.mts';
import { type FakeProxyProvider, ProxyFault, WebshareProxyProvider } from '../../../src/index.mts';
import { proxyAssignments, proxyBans, proxyExits, proxyTables } from '../../../src/schema.mts';
import { eventLog, insertExit, logSink, makePool, sealedBox, standingClock } from '../../support/pool.mts';
import { fixture, GATEWAY, recorded } from '../../support/recorded.mts';

const t = await testDb({ driver: 'pg', tables: proxyTables });
const NOW = '2026-11-16T12:00:00.000Z';

function setup(config: Record<string, unknown>) {
  const clock = standingClock(NOW);
  const box = sealedBox();
  const sink = logSink();
  const bus = eventLog();
  return { pool: makePool(t.db, config, { clock, box, log: sink.log, events: bus.events }), clock, box, sink, seen: bus.seen };
}

async function history(holder: string): Promise<Array<string | null>> {
  const rows = await t.db.select({ reason: proxyAssignments.releaseReason }).from(proxyAssignments).where(eq(proxyAssignments.holder, holder)).orderBy(asc(proxyAssignments.id));
  return rows.map((r) => r.reason);
}

describe('ProxyPool.report', () => {
  it('bans the exit for the task on a SESSION report and keeps it for another task', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { providers: 'dc', monitor: 'dc' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    await insertExit(t.db, box, { profile: 'dc', id: 'b', country: 'US', ip: '203.0.113.1' }, clock.date());
    const first = await pool.assign('h', 'providers');
    expect(first?.exitId).toBe('dc:a');
    await pool.report(first!, 'SESSION', { reason: 'the service refused the address' });
    expect(await history('h')).toEqual(['banned']);
    expect((await pool.assign('h', 'providers'))?.exitId).toBe('dc:b');
    expect((await pool.assign('x', 'monitor'))?.exitId).toBe('dc:a');
  });

  it('opens only the breaker of the profile on a PROVIDER report and keeps its live holder', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' }, re: { driver: 'fake' } }, tasks: { t: 'dc|re' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    await insertExit(t.db, box, { profile: 're', id: 'b', country: 'US', ip: '203.0.113.1' }, clock.date());
    const held = await pool.assign('h', 't');
    await pool.report(held!, 'PROVIDER', { reason: 'account refused' });
    expect({ dc: await pool.breaker.state('dc'), re: await pool.breaker.state('re') }).toEqual({ dc: 'open', re: 'closed' });
    expect((await pool.assign('h', 't'))?.exitId).toBe('dc:a');
    expect((await pool.assign('h2', 't'))?.exitId).toBe('re:b');
    await expect(pool.check(held!)).rejects.toMatchObject({ code: 'proxy.provider.open' });
  });

  it('cuts a ban reason to config proxy.reasonMax', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' }, reasonMax: 7 });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    await pool.ban('dc:a', 't', { reason: 'refused by the service' });
    expect(await t.db.select({ reason: proxyBans.reason }).from(proxyBans)).toEqual([{ reason: 'refused' }]);
  });

  it('throws proxy.unavailable with each profile of the chain and its reason', async () => {
    const { pool } = setup({ profiles: { dc: { driver: 'fake' }, re: { driver: 'fake' } }, tasks: { t: 'dc|re' }, defaultCountry: 'US' });
    await pool.breaker.report('re', 'PROVIDER');
    const err = await pool.assign('h', 't').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ProxyFault);
    expect((err as ProxyFault).context.attempts).toEqual([
      { profile: 're', outcome: 'blocked', reason: expect.any(String) },
      { profile: 'dc', outcome: 'empty', reason: 'no free exit in US or a near country' },
    ]);
  });
});

describe('ProxyPool.probe', () => {
  it('writes the exit address and the country that a passing probe saw', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    const seen = { ok: true, exitIp: '192.0.2.200', country: 'NL' };
    (pool.profiles.get('dc') as FakeProxyProvider).setProbe(undefined, seen);
    const a = await pool.assign('h', 't');
    expect(await pool.probe(a!)).toEqual(seen);
    const [row] = await t.db.select().from(proxyExits).where(eq(proxyExits.id, 'dc:a'));
    expect({ exitIp: row?.exitIp, country: row?.country, revision: row?.revision }).toEqual({ exitIp: seen.exitIp, country: seen.country, revision: 2 });
  });
});

describe('ProxyPool.assign on a gateway profile', () => {
  it('mints one session row per holder with the end of the session', async () => {
    const { pool, clock } = setup({ profiles: { ipr: { driver: 'iproyal', ...GATEWAY.iproyal, sessionTtlMinutes: 30 } }, tasks: { t: 'ipr' } });
    const one = await pool.assign('h1', 't', { country: 'de' });
    const two = await pool.assign('h2', 't', { country: 'de' });
    const end = clock.now() + 30 * 60_000 - 10_000;
    expect([one, two].map((a) => [a?.profile, a?.exit.country, a?.expiresAt?.getTime()])).toEqual([
      ['ipr', 'DE', end],
      ['ipr', 'DE', end],
    ]);
    expect(one?.exitId).not.toBe(two?.exitId);
    const rows = await t.db.select({ id: proxyExits.id, driver: proxyExits.driver, expiresAt: proxyExits.expiresAt }).from(proxyExits);
    expect(rows.map((r) => [r.id, r.driver, r.expiresAt?.getTime()]).sort()).toEqual([one?.exitId, two?.exitId].sort().map((id) => [id, 'iproyal', end]));
  });
});

describe('ProxyPool secrets', () => {
  it('keeps every password and API key out of log lines, errors and status lines', async () => {
    const P = fixture('routes', 'webshare-plans.json');
    const r = recorded(P.routes);
    r.override('GET', P.refused.url, P.refused);
    const { pool, sink } = setup({ profiles: P.profiles, tasks: { t: 'webshare_dc' } });
    pool.profiles.extend('webshare', (cfg, { profile }) => new WebshareProxyProvider(cfg, { profile, fetch: r.fetch }));
    await pool.sync();
    const a = await pool.assign('h', 't', { country: 'US' });
    const password = a!.exit.password as string;
    await pool.report(a!, 'SESSION', { reason: `refused through ${a!.exit.url()} with ${password}` });
    const errors: unknown[] = [];
    for (const run of [() => pool.assign('h', 't', { country: 'US' }), () => pool.sync('webshare_re'), () => pool.assign('x', 'missing')]) {
      await run().catch((e: unknown) => void errors.push(e));
    }
    const out: string[] = [];
    await proxyCommand.run(['status'], { cwd: '.', out: (l) => out.push(l), err: (l) => out.push(l), open: async () => ({ pool, close: async () => undefined }) });
    const texts = [...sink.lines, ...out, ...errors.map((e) => JSON.stringify({ message: (e as Error).message, context: (e as ProxyFault).context }))];
    const secrets = [P.profiles.webshare_dc.apiKey, ...P.routes.flatMap((x: { body: { results: Array<{ password: string }> } }) => x.body.results.map((y) => y.password))];
    expect(texts.filter((text) => secrets.some((s: string) => text.includes(s)))).toEqual([]);
    expect(out.some((l) => /\d+\.\d+\.\d+\.\d+/.test(l))).toBe(false);
  });
});

describe('ProxyPool in the transaction of a caller', () => {
  it('leaves no assignment and no ban after the caller rolls back', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    const rollback = new LaunchwrightError('test.rollback', 'The caller rolls its transaction back.');
    const error = await t.db
      .transaction(async (tx) => {
        const held = await pool.assign('h', 't', { tx });
        await pool.report(held!, 'SESSION', { reason: 'refused', subject: 'acct-1', tx });
        await pool.assign('h2', 't', { tx });
        await pool.release('h2', 't', { tx });
        await pool.ban('dc:a', 't', { reason: 'refused', tx });
        throw rollback;
      })
      .catch((e: unknown) => e);
    expect(error).toBe(rollback);
    expect({ assignments: await t.db.select().from(proxyAssignments), bans: await t.db.select().from(proxyBans) }).toEqual({ assignments: [], bans: [] });
  });

  it('commits an assignment with the transaction of the caller', async () => {
    const { pool, box, clock } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    const held = await t.db.transaction((tx) => pool.assign('h', 't', { tx }));
    expect((await pool.live('h', 't'))?.id).toBe(held?.id);
  });
});

describe('ProxyPool events', () => {
  it('emits one event per assignment, release, ban and reported fault', async () => {
    const { pool, box, clock, seen } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    const one = await pool.assign('h', 't');
    await pool.assign('h', 't');
    await pool.release('h', 't');
    const two = await pool.assign('h2', 't');
    await pool.report(two!, 'PROVIDER', { reason: 'account refused' });
    await pool.report(two!, 'SESSION', { reason: 'refused' });
    const changed = (a: typeof one, holder: string, reason: string | null) => ({ assignmentId: a!.id, holder, task: 't', exitId: 'dc:a', reason });
    const fault = (scope: string) => ({ assignmentId: two!.id, task: 't', profile: 'dc', exitId: 'dc:a', scope });
    expect(seen).toEqual([
      ['proxy.assignment_created', changed(one, 'h', null)],
      ['proxy.assignment_released', changed(one, 'h', 'released')],
      ['proxy.assignment_created', changed(two, 'h2', null)],
      ['proxy.fault_reported', fault('PROVIDER')],
      ['proxy.exit_banned', { exitId: 'dc:a', task: 't', subject: null, released: 1 }],
      ['proxy.assignment_released', changed(two, 'h2', 'banned')],
      ['proxy.fault_reported', fault('SESSION')],
    ]);
  });

  it('emits the release of a dropped assignment when no exit replaces it', async () => {
    const { pool, box, clock, seen } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: { chain: 'dc', required: false } } });
    await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, clock.date());
    const held = await pool.assign('h', 't');
    await t.db.update(proxyExits).set({ valid: false }).where(eq(proxyExits.id, 'dc:a'));
    expect(await pool.assign('h', 't')).toBeNull();
    expect(seen.at(-1)).toEqual(['proxy.assignment_released', { assignmentId: held!.id, holder: 'h', task: 't', exitId: 'dc:a', reason: 'exit_invalid' }]);
  });

  it('emits no release when the holder has no live assignment', async () => {
    const { pool, seen } = setup({ profiles: { dc: { driver: 'fake' } }, tasks: { t: 'dc' } });
    expect(await pool.release('h', 't')).toBe(false);
    expect(seen).toEqual([]);
  });
});
