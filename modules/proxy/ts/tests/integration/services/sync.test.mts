// `proxy.sync` on the test Postgres: two Webshare plans on one key, dropped exits, an empty list, bans.
import { testDb } from '@launchwrighthq/db/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { proxyAssignments, proxyBans, proxyExits, proxyTables } from '../../../src/schema.mts';
import { WebshareProxyProvider } from '../../../src/index.mts';
import { logSink, makePool, sealedBox, standingClock } from '../../support/pool.mts';
import { fixture, recorded } from '../../support/recorded.mts';

const P = fixture('routes', 'webshare-plans.json');
const t = await testDb({ driver: 'pg', tables: proxyTables });

function setup() {
  const r = recorded(P.routes);
  const sink = logSink();
  const clock = standingClock('2026-11-16T12:00:00.000Z');
  const box = sealedBox();
  const pool = makePool(t.db, { profiles: P.profiles, tasks: { monitor: 'webshare_dc|webshare_re', providers: 'webshare_dc' } }, { clock, box, log: sink.log });
  pool.profiles.extend('webshare', (cfg, { profile }) => new WebshareProxyProvider(cfg, { profile, fetch: r.fetch }));
  return { pool, r, sink, clock, box };
}

async function rows() {
  return t.db
    .select({ id: proxyExits.id, profile: proxyExits.profile, plan: proxyExits.plan, valid: proxyExits.valid, revision: proxyExits.revision })
    .from(proxyExits)
    .orderBy(asc(proxyExits.id));
}

describe('ProxyPool.sync', () => {
  it('lists two plans of one key into two sets of rows by profile', async () => {
    const { pool, r } = setup();
    const results = await pool.sync();
    expect(results.map((x) => [x.profile, x.outcome, x.added])).toEqual([
      ['webshare_dc', 'listed', 3],
      ['webshare_re', 'listed', 3],
    ]);
    expect(r.calls.map((c) => new URL(c.url).searchParams.get('plan_id'))).toEqual([P.profiles.webshare_dc.planId, P.profiles.webshare_re.planId]);
    const dc = P.profiles.webshare_dc.planId;
    const re = P.profiles.webshare_re.planId;
    expect((await rows()).map((x) => [x.id, x.plan, x.valid, x.revision])).toEqual([
      ['webshare_dc:3101', dc, true, 1],
      ['webshare_dc:3102', dc, true, 1],
      ['webshare_dc:9001', dc, true, 1],
      ['webshare_re:4101', re, true, 1],
      ['webshare_re:4102', re, true, 1],
      ['webshare_re:9001', re, true, 1],
    ]);
  });

  it('seals each secret with the AAD of its row, so a moved value does not open', async () => {
    const { pool } = setup();
    await pool.sync();
    const raw = (await t.db.execute(sql`select id, secret from ${proxyExits} order by id`)).rows as Array<{ id: string; secret: string }>;
    const listed = P.routes[0].body.results as Array<{ password: string }>;
    for (const row of raw) expect(row.secret.startsWith('v1.') && listed.every((x) => !row.secret.includes(x.password))).toBe(true);
    const a = await pool.assign('h', 'providers', { country: 'DE' });
    expect(a?.exit.password).toBe(listed[1]?.password);
    await t.db.execute(sql`update ${proxyExits} set secret = (select secret from ${proxyExits} where id = 'webshare_dc:3101') where id = 'webshare_dc:3102'`);
    await expect(pool.assign('h', 'providers', { country: 'DE' })).rejects.toMatchObject({ code: 'proxy.exit.sealed' });
  });

  it('marks a dropped exit invalid and releases its holders as exit_invalid', async () => {
    const { pool, r } = setup();
    await pool.sync();
    expect((await pool.assign('h', 'providers', { country: 'DE' }))?.exitId).toBe('webshare_dc:3102');
    r.override('GET', P.dropped.url, P.dropped);
    const [result] = await pool.sync('webshare_dc');
    expect(result).toMatchObject({ outcome: 'listed', invalidated: 1, released: 1 });
    expect((await rows()).find((x) => x.id === 'webshare_dc:3102')?.valid).toBe(false);
    const history = await t.db.select({ reason: proxyAssignments.releaseReason }).from(proxyAssignments).where(eq(proxyAssignments.holder, 'h'));
    expect(history.map((x) => x.reason)).toEqual(['exit_invalid']);
  });

  it('changes no row for an empty list and logs one error that names the profile', async () => {
    const { pool, r, sink } = setup();
    await pool.sync();
    const before = await rows();
    r.override('GET', P.empty.url, P.empty);
    const [result] = await pool.sync('webshare_dc');
    expect(result?.outcome).toBe('empty');
    expect(await rows()).toEqual(before);
    const errors = sink.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.msg === 'proxy.sync.empty');
    expect(errors.map((l) => [l.level, l.profile])).toEqual([['error', 'webshare_dc']]);
  });

  it('keeps a ban through a sync that lists the exit again', async () => {
    const { pool } = setup();
    await pool.sync();
    await pool.ban('webshare_dc:3101', 'providers', { reason: 'refused by the service' });
    await pool.sync();
    const bans = await t.db.select({ exit: proxyBans.exitId }).from(proxyBans).where(and(eq(proxyBans.task, 'providers')));
    expect(bans.map((b) => b.exit)).toEqual(['webshare_dc:3101']);
    expect((await pool.assign('h', 'providers', { country: 'US' }))?.exitId).toBe('webshare_dc:9001');
  });

  it('adds 1 to revision when the listed password of an exit changes', async () => {
    const { pool, r } = setup();
    await pool.sync();
    const first = P.routes[0];
    const results = first.body.results.map((x: Record<string, unknown>, i: number) => (i === 0 ? { ...x, password: 'dc-pass-new' } : x));
    r.override('GET', first.url, { status: 200, body: { ...first.body, results } });
    await pool.sync('webshare_dc');
    expect((await rows()).filter((x) => x.profile === 'webshare_dc').map((x) => [x.id, x.revision])).toEqual([
      ['webshare_dc:3101', 2],
      ['webshare_dc:3102', 1],
      ['webshare_dc:9001', 1],
    ]);
  });

  it('opens only the breaker of the profile whose list the provider refuses', async () => {
    const { pool, r } = setup();
    r.override('GET', P.refused.url, P.refused);
    const results = await pool.sync();
    expect(results.map((x) => [x.profile, x.outcome])).toEqual([
      ['webshare_dc', 'listed'],
      ['webshare_re', 'failed'],
    ]);
    expect({ dc: await pool.breaker.state('webshare_dc'), re: await pool.breaker.state('webshare_re') }).toEqual({ dc: 'closed', re: 'open' });
  });
});
