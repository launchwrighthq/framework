import { devices, users, visitors } from '@launchwrighthq/auth/schema';
import { CacheManager, MemoryCacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { links, type PartnerRow } from '../../../src/schema.mts';
import type { ContentNowProvider } from '../../../src/services/content-now.mts';
import { REALTIME_MINUTES, REALTIME_TTL_MS, type RealtimePresence, RealtimeService } from '../../../src/services/realtime.mts';
import { partnersRegistry } from '../../../src/services/registries.mts';
import { ACTOR, campaignServices, insertClaim, insertLink, insertPartner } from '../../support/campaigns.mts';
import { tables } from '../../support/integrations.mts';

const NOW = '2026-12-14T10:00:30.000Z';
const MINUTE_MS = 60_000;

/** Presence held in memory: the online actors with their meta, and the actor ids per slot start. */
class MemoryPresence implements RealtimePresence {
  reads = 0;
  actors: Array<{ actorId: string; meta: Record<string, unknown> }> = [];
  rosters: Array<{ start: Date; actorIds: string[] }> = [];
  online(): Promise<Array<{ actorId: string; meta: Record<string, unknown> }>> {
    this.reads += 1;
    return Promise.resolve(this.actors);
  }
  slots(_tenantId: string, since: Date): Promise<Array<{ start: Date; actorIds: string[] }>> {
    return Promise.resolve(this.rosters.filter((s) => s.start >= new Date(since.getTime() - MINUTE_MS)));
  }
}

let db: Db;
let clock: FakeClock;
let presence: MemoryPresence;
let content: NamedRegistry<ContentNowProvider>;
let service: RealtimeService;
let partner: PartnerRow;

beforeEach(async () => {
  db = await snapshotDb({ tables: [...tables, users, visitors, devices] });
  clock = fakeClock(NOW);
  presence = new MemoryPresence();
  content = partnersRegistry<ContentNowProvider>('content_now');
  const cache = new CacheManager({ default: 'memory', drivers: { memory: {} } }, createContainer()).extend('memory', (cfg) => new MemoryCacheDriver(cfg, () => clock.now()));
  service = new RealtimeService(db, { presence: () => presence, cache, contentNow: content, clock });
  partner = await insertPartner(db);
});

const minuteAgo = (n: number): Date => new Date(Date.parse(NOW) - (Date.parse(NOW) % MINUTE_MS) - n * MINUTE_MS);

describe('RealtimeService', () => {
  it('counts only the users of the partner online now and in each minute', async () => {
    const link = await insertLink(db, partner);
    const ann = await insertClaim(db, partner, { linkId: link, day: '2026-12-10' });
    const bob = await insertClaim(db, partner, { linkId: link, day: '2026-12-11' });
    const rejected = await insertClaim(db, partner, { linkId: link, day: '2026-12-11', state: 'rejected' });
    const other = await insertPartner(db);
    const stranger = await insertClaim(db, other, { linkId: await insertLink(db, other), day: '2026-12-11' });
    presence.actors = [ann, rejected, stranger].map((actorId) => ({ actorId, meta: {} }));
    presence.rosters = [
      { start: minuteAgo(10), actorIds: [ann, bob, stranger] },
      { start: minuteAgo(0), actorIds: [ann, rejected] },
    ];
    const view = await service.figures(partner, null);
    expect(view.now).toBe(1);
    expect(view.last30).toBe(2);
    expect(view.minutes).toHaveLength(REALTIME_MINUTES);
    expect(view.minutes.at(-1)).toEqual({ at: minuteAgo(0).toISOString(), users: 1 });
    expect(view.minutes.at(-11)).toEqual({ at: minuteAgo(10).toISOString(), users: 2 });
    expect(view.minutes.filter((m) => m.users > 0)).toHaveLength(2);
  });

  it('groups the users online now by country, link kind, channel, link and campaign', async () => {
    const direct = await insertLink(db, partner, 1);
    const bot = await insertLink(db, partner, 2);
    await db.update(links).set({ kind: 'bot', name: 'Show bot' }).where(eq(links.id, bot));
    const ann = await insertClaim(db, partner, { linkId: direct, day: '2026-12-12' });
    const bob = await insertClaim(db, partner, { linkId: bot, day: '2026-12-12' });
    const cat = await insertClaim(db, partner, { linkId: direct, day: '2026-12-12' });
    await db.update(claims).set({ params: { utm_source: 'YouTube' } }).where(eq(claims.inviteeId, ann));
    const campaign = campaignServices(db, clock).campaigns;
    const run = await campaign.create(partner, { name: 'Winter push', linkIds: [bot], startsOn: '2026-12-10', endsOn: null, currency: 'USD', split: 'even', amountMinor: 0n }, ACTOR);
    presence.actors = [
      { actorId: ann, meta: { country: 'us' } },
      { actorId: bob, meta: { country: 'DE' } },
      { actorId: cat, meta: {} },
    ];
    const view = await service.figures(partner, null);
    expect(view.countries).toEqual([
      { country: 'DE', users: 1 },
      { country: 'US', users: 1 },
      { country: null, users: 1 },
    ]);
    expect(view.sources.kind).toEqual([
      { key: 'direct', label: 'Direct', users: 2 },
      { key: 'bot', label: 'Bot', users: 1 },
    ]);
    expect(view.sources.channel).toEqual([
      { key: '', label: 'No channel', users: 2 },
      { key: 'youtube', label: 'youtube', users: 1 },
    ]);
    expect(view.sources.link.map((r) => [r.key, r.users])).toEqual([
      [direct, 2],
      [bot, 1],
    ]);
    expect(view.sources.campaign).toEqual([
      { key: '', label: 'No campaign', users: 2 },
      { key: run.id, label: 'Winter push', users: 1 },
    ]);
  });

  it('narrows every figure to the users of the given links', async () => {
    const a = await insertLink(db, partner, 1);
    const b = await insertLink(db, partner, 2);
    const ann = await insertClaim(db, partner, { linkId: a, day: '2026-12-12' });
    const bob = await insertClaim(db, partner, { linkId: b, day: '2026-12-12' });
    presence.actors = [ann, bob].map((actorId) => ({ actorId, meta: {} }));
    const view = await service.figures(partner, [b]);
    expect(view.now).toBe(1);
    expect(view.sources.link.map((r) => r.key)).toEqual([b]);
  });

  it('asks each Content now provider about the online users of the partner only', async () => {
    const link = await insertLink(db, partner);
    const ann = await insertClaim(db, partner, { linkId: link, day: '2026-12-12' });
    const asked: string[][] = [];
    content.register({
      name: 'show',
      label: 'Show',
      now: ({ users }) => {
        asked.push(users.map((u) => u.userId));
        return Promise.resolve([{ key: 's-1', title: 'Midnight Files', art: null, count: users.length }]);
      },
    });
    presence.actors = [
      { actorId: ann, meta: { item: 's-1' } },
      { actorId: 'not-a-user-of-the-partner', meta: {} },
    ];
    const view = await service.figures(partner, null);
    expect(asked).toEqual([[ann]]);
    expect(view.content).toEqual([{ key: 's-1', title: 'Midnight Files', art: null, count: 1, kind: 'show', kindLabel: 'Show' }]);
  });

  it('keeps one answer in the shared cache for the realtime TTL', async () => {
    await service.figures(partner, null);
    await service.figures(partner, null);
    expect(presence.reads).toBe(1);
    await clock.advance(REALTIME_TTL_MS + 1);
    await service.figures(partner, null);
    expect(presence.reads).toBe(2);
  });

  it('gives empty figures marked unavailable when the app binds no presence', async () => {
    const off = new RealtimeService(db, { presence: () => null, cache: { wrap: (_k, _t, fn) => Promise.resolve(fn()) }, contentNow: content, clock });
    const view = await off.figures(partner, null);
    expect(view.available).toBe(false);
    expect(view.now).toBe(0);
    expect(view.minutes.every((m) => m.users === 0)).toBe(true);
  });
});
