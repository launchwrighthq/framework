// The campaign path of notify (`notify.campaigns`): one page of rows with a campaign id, spaced by the
// channel limits, no second row on a second run, hold, release and drop.
import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, provider, z } from '@launchwrighthq/kernel';
import { jobs, QUEUE, queueProvider, type Worker } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineNotification, deliveries, HELD_UNTIL, NOTIFY, type NotifyService, notifyProvider, RECIPIENTS } from '../../../src/index.mts';
import { RELEASE_CHUNK } from '../../../src/services/campaigns.mts';
import { createNotifyTables, FakeChannel, FakeRecipientResolver } from '../../../src/testing/index.mts';
import { recordStatements } from '../../support/statements.mts';

const CAMPAIGN = '0190f0f0-0000-7000-8000-0000000000c1';
const PER_SECOND = 10;

const message = defineNotification({
  type: 'campaigns.message',
  schema: z.object({ text: z.string(), link: z.string().optional() }),
  channels: {
    telegram: (p) => ({ text: p.text, ...(p.link !== undefined ? { action: { label: 'Open', url: p.link } } : {}) }),
    'in-app': (p) => ({ text: p.text }),
  },
  defaults: {},
  digestible: false,
});

interface Harness {
  db: Db;
  notify: NotifyService;
  tg: FakeChannel;
  worker: Worker;
  pump(): Promise<void>;
}

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(perSecond?: number, notify: Record<string, unknown> = {}): Promise<Harness> {
  const tg = new FakeChannel({ capabilities: ['html', 'action'], ...(perSecond === undefined ? {} : { perSecond }) }, 'telegram');
  const resolver = new FakeRecipientResolver([
    { userId: 'u1', locale: 'de', addresses: { telegram: ['1001'] } },
    { userId: 'u2', addresses: { telegram: ['1002'] } },
    { userId: 'u3', addresses: {} },
  ]);
  const app = createApp({
    providers: [
      dbProvider,
      queueProvider,
      rbacProvider,
      notifyProvider,
      provider({
        name: 'campaigns',
        requires: ['notify'],
        register(a) {
          a.get(NOTIFY).channels.extend('telegram', () => tg);
          a.get(NOTIFY).register(message);
          a.singleton(RECIPIENTS, () => resolver);
        },
      }),
    ],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      notify: { digest: { enabled: false }, ...notify },
    },
  });
  current = app;
  await app.boot();
  const db = app.get(DB);
  await createQueueTables(db);
  await createTables(db, [roles, rolePermissions, userRoles]);
  await createNotifyTables(db);
  const worker = app.get(QUEUE).worker({ scheduler: false });
  return {
    db,
    notify: app.get(NOTIFY),
    tg,
    worker,
    async pump() {
      for (let i = 0; i < 20 && (await worker.runOnce()) > 0; i++);
    },
  };
}

const page = (userIds: string[]) => ({
  campaignId: CAMPAIGN,
  tenantId: null,
  type: 'campaigns.message',
  channels: ['telegram'],
  recipients: userIds.map((userId) => ({ userId, payload: { text: `Hi ${userId}` } })),
});

const rowsOf = (db: Db) => db.select().from(deliveries).where(eq(deliveries.campaignId, CAMPAIGN));

describe('CampaignDeliveries.enqueue', () => {
  it('writes one broadcast row per address, spaced by the channel limits', async () => {
    const h = await setup(PER_SECOND);
    const result = await h.notify.campaigns.enqueue({ ...page(['u1', 'u2', 'u3']), startAt: new Date(Date.UTC(2030, 0, 1)) });
    expect([result.queued, result.unreachable, result.reached]).toEqual([2, 1, ['u1', 'u2']]);
    const rows = (await rowsOf(h.db)).sort((a, b) => a.availableAt.getTime() - b.availableAt.getTime());
    expect(rows.map((r) => [r.userId, r.sourceKind, r.source, r.locale])).toEqual([
      ['u1', 'broadcast', `broadcast:${CAMPAIGN}`, 'de'],
      ['u2', 'broadcast', `broadcast:${CAMPAIGN}`, 'en'],
    ]);
    const gap = (rows[1]?.availableAt.getTime() ?? 0) - (rows[0]?.availableAt.getTime() ?? 0);
    expect(gap).toBe(1000 / PER_SECOND);
    expect(result.endsAt).toEqual(rows[1]?.availableAt);
  });

  it('writes no second row when a page runs again', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue(page(['u1', 'u2']));
    const again = await h.notify.campaigns.enqueue(page(['u1', 'u2']));
    expect(again.queued).toBe(0);
    await h.pump();
    expect(h.tg.delivered().map((d) => d.recipient.address).sort()).toEqual(['1001', '1002']);
  });

  it('sends the rows marked as bulk', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue(page(['u1']));
    await h.pump();
    expect(h.tg.last().message).toMatchObject({ text: 'Hi u1', bulk: true, type: 'campaigns.message' });
  });

  it('commits the rows with the writes of the caller and rolls back both together', async () => {
    const h = await setup();
    await expect(
      h.notify.campaigns.enqueue(page(['u1']), async () => {
        throw new Error('caller failed');
      }),
    ).rejects.toThrow('caller failed');
    expect(await rowsOf(h.db)).toEqual([]);
  });

  it('refuses a channel that the type does not render', async () => {
    const h = await setup();
    await expect(h.notify.campaigns.enqueue({ ...page(['u1']), channels: ['email'] })).rejects.toMatchObject({ code: 'notify.campaign.channel' });
  });
});

describe('NotifyService render of a button link', () => {
  it('fails a row whose button carries a javascript link and sends nothing', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue({ ...page(['u1']), recipients: [{ userId: 'u1', payload: { text: 'Hi', link: 'javascript:alert(1)' } }] });
    await h.pump();
    expect(h.tg.sent).toEqual([]);
    expect((await rowsOf(h.db)).map((r) => [r.state, r.lastError])).toEqual([['failed', 'render: notify.render.invalid']]);
  });

  it('refuses to track a protocol-relative link', async () => {
    const h = await setup();
    expect(() => h.notify.track('//evil.example', 'n1')).toThrow(expect.objectContaining({ code: 'notify.link.unsafe' }));
    expect(h.notify.track('/a', 'n1')).toBe('/a?lw_n=n1');
  });
});

describe('CampaignDeliveries.hold and release', () => {
  it('holds the pending rows so that no job sends them, and sends each once after release', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue(page(['u1', 'u2']));
    expect(await h.notify.campaigns.hold(CAMPAIGN)).toBe(2);
    await h.pump();
    expect(h.tg.sent).toEqual([]);
    expect((await rowsOf(h.db)).map((r) => r.availableAt)).toEqual([HELD_UNTIL, HELD_UNTIL]);
    expect(await h.notify.campaigns.release(CAMPAIGN)).toBe(2);
    await h.pump();
    expect(h.tg.delivered().map((d) => d.recipient.address).sort()).toEqual(['1001', '1002']);
    expect(await h.notify.campaigns.hasPending(CAMPAIGN)).toBe(false);
  });

  it('releases a held campaign in chunks of notify.campaigns.releaseChunk', async () => {
    const h = await setup(undefined, { campaigns: { releaseChunk: 1 } });
    await h.notify.campaigns.enqueue(page(['u1', 'u2']));
    await h.notify.campaigns.hold(CAMPAIGN);
    const transactions = vi.spyOn(h.db, 'transaction');
    expect(await h.notify.campaigns.release(CAMPAIGN)).toBe(2);
    expect(transactions).toHaveBeenCalledTimes(2);
  });

  it('holds 10,000 rows with one statement and releases them in 10 chunks', async () => {
    const h = await setup();
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      tenantId: null,
      source: `broadcast:${CAMPAIGN}`,
      type: 'campaigns.message',
      userId: `u${i}`,
      channel: 'telegram',
      address: String(i),
      locale: 'en',
      payload: { text: 'Hi' },
      availableAt: new Date('2026-11-23T10:00:00Z'),
      sourceKind: 'broadcast' as const,
      campaignId: CAMPAIGN,
    }));
    for (let i = 0; i < rows.length; i += RELEASE_CHUNK) await h.db.insert(deliveries).values(rows.slice(i, i + RELEASE_CHUNK));
    const log = recordStatements(h.db);
    expect(await h.notify.campaigns.hold(CAMPAIGN)).toBe(10_000);
    expect(log.statements.filter((s) => /^update/i.test(s))).toHaveLength(1);
    const transactions = vi.spyOn(h.db, 'transaction');
    log.statements.length = 0;
    expect(await h.notify.campaigns.release(CAMPAIGN)).toBe(10_000);
    expect(transactions).toHaveBeenCalledTimes(10_000 / RELEASE_CHUNK);
    expect(log.statements.filter((s) => /^update "notify_deliveries"/i.test(s))).toHaveLength(10_000 / RELEASE_CHUNK);
    expect(log.statements.filter((s) => /^insert into "queue_jobs"/i.test(s))).toHaveLength(10_000 / RELEASE_CHUNK);
    expect(await h.db.$count(jobs, eq(jobs.kind, 'notify.deliver'))).toBe(10_000);
    expect(await h.notify.campaigns.hasPending(CAMPAIGN)).toBe(true);
    expect((await rowsOf(h.db)).filter((r) => r.availableAt.getTime() === HELD_UNTIL.getTime())).toEqual([]);
  });

  it('ends the pending rows as failed on drop', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue(page(['u1']));
    expect(await h.notify.campaigns.drop(CAMPAIGN, 'cancelled')).toBe(1);
    await h.pump();
    expect(h.tg.sent).toEqual([]);
    expect((await rowsOf(h.db)).map((r) => [r.state, r.lastError])).toEqual([['failed', 'cancelled']]);
  });
});
