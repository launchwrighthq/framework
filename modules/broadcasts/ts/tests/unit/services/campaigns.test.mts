// The campaigns: pages of the audience as delivery rows with a campaign id, the words per locale and
// per A/B group, schedule, pause, resume after a restart, cancel and the stats.
import type { App } from '@launchwrighthq/kernel';
import { deliveries, NOTIFY } from '@launchwrighthq/notify';
import { tmpDir } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { BROADCAST_GROUPS, campaigns, CANCELLED, MESSAGE_TYPE } from '../../../src/index.mts';
import { fakeGroups, makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const open: App[] = [];
afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

async function boot(opts: Parameters<typeof testApp>[0] = {}): Promise<TestApp> {
  const t = await testApp(opts);
  open.push(t.app);
  return t;
}

const PAGE = 2;
const WORDS = makeWords({ en: 'Hello', de: 'Hallo' });

/** A draft to everyone of the tenant on the fake telegram channel. */
const draft = (t: TestApp, extra: Partial<Parameters<TestApp['campaigns']['create']>[1]> = {}) =>
  t.campaigns.create(TENANT, { name: 'Spring news', channels: ['telegram'], audience: { criteria: {} }, words: WORDS, ...extra });

const rowsOf = (t: TestApp, id: string) => t.db.select().from(deliveries).where(eq(deliveries.campaignId, id));

describe('CampaignService.send', () => {
  it('writes one delivery row per person over several pages and ends done', async () => {
    const t = await boot({ broadcasts: { pageSize: PAGE } });
    const people = [await t.user(), await t.user(), await t.user(), await t.user(), await t.user()];
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    const rows = await rowsOf(t, c.id);
    expect(rows.map((r) => r.userId).sort()).toEqual([...people].sort());
    expect(new Set(rows.map((r) => [r.sourceKind, r.type, r.state].join()))).toEqual(new Set([`broadcast,${MESSAGE_TYPE},sent`]));
    expect(t.tg.delivered()).toHaveLength(people.length);
    await t.campaigns.repair();
    const done = await t.campaigns.get(TENANT, c.id);
    expect([done.state, done.recipientCount, done.queuedCount]).toEqual(['done', people.length, people.length]);
  });

  it('gives each reader the words of their locale and the fallback otherwise', async () => {
    const t = await boot();
    const de = await t.user({ locale: 'de-AT' });
    const fr = await t.user({ locale: 'fr' });
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    const textOf = (userId: string) => t.tg.sent.find((d) => d.recipient.userId === userId)?.message.text;
    expect([textOf(de), textOf(fr)]).toEqual(['Hallo', 'Hello']);
  });

  it('schedules a send at a later time and starts it when the time comes', async () => {
    const t = await boot();
    await t.user();
    const c = await draft(t);
    const at = new Date(Date.UTC(2099, 0, 1));
    expect((await t.campaigns.send(TENANT, c.id, { at })).state).toBe('scheduled');
    expect(await t.campaigns.startDue()).toBe(0);
    await t.db.update(campaigns).set({ sendAt: new Date(Date.UTC(2000, 0, 1)) }).where(eq(campaigns.id, c.id));
    expect(await t.campaigns.startDue()).toBe(1);
    await t.pump();
    expect(t.tg.delivered()).toHaveLength(1);
  });

  it('refuses a channel outside broadcasts.channels', async () => {
    const t = await boot();
    await expect(draft(t, { channels: ['email'] })).rejects.toMatchObject({ status: 400, code: 'broadcasts.channel.unknown' });
  });

  it('moves a scheduled campaign back to draft with no send time when its words change', async () => {
    const t = await boot();
    await t.user();
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id, { at: new Date(Date.UTC(2099, 0, 1)) });
    const changed = await t.campaigns.update(TENANT, c.id, { words: makeWords({ en: 'Changed' }) });
    expect([changed.state, changed.sendAt]).toEqual(['draft', null]);
    expect(await t.campaigns.startDue()).toBe(0);
  });

  it('keeps a planned send time on a draft without starting it', async () => {
    const t = await boot();
    await t.user();
    const planned = new Date(Date.UTC(2000, 0, 1));
    const later = new Date(Date.UTC(2099, 0, 1));
    const c = await draft(t, { sendAt: planned });
    expect([c.state, c.sendAt]).toEqual(['draft', planned]);
    expect(await t.campaigns.startDue()).toBe(0);
    expect((await t.campaigns.update(TENANT, c.id, { name: 'Renamed' })).sendAt).toEqual(planned);
    expect((await t.campaigns.update(TENANT, c.id, { sendAt: later })).sendAt).toEqual(later);
    expect((await t.campaigns.update(TENANT, c.id, { sendAt: null })).sendAt).toBeNull();
  });

  it('sends a draft with a planned time now when send gets no time', async () => {
    const t = await boot();
    await t.user();
    const c = await draft(t, { sendAt: new Date(Date.UTC(2099, 0, 1)) });
    expect((await t.campaigns.send(TENANT, c.id)).state).toBe('sending');
  });

  it('keeps the new send time of a change that moves a scheduled campaign back to draft', async () => {
    const t = await boot();
    const later = new Date(Date.UTC(2099, 0, 2));
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id, { at: new Date(Date.UTC(2099, 0, 1)) });
    const changed = await t.campaigns.update(TENANT, c.id, { sendAt: later });
    expect([changed.state, changed.sendAt]).toEqual(['draft', later]);
  });

  it('refuses to change a campaign that is sending', async () => {
    const t = await boot();
    await t.user();
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    await expect(t.campaigns.update(TENANT, c.id, { name: 'Late' })).rejects.toMatchObject({ status: 409, code: 'broadcasts.campaign.state' });
  });
});

describe('CampaignService.expand', () => {
  it('writes nothing for a page job whose cursor is not the campaign cursor', async () => {
    const t = await boot({ broadcasts: { pageSize: PAGE } });
    for (let i = 0; i < 3; i++) await t.user();
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    expect(await t.campaigns.expand(c.id, null)).toBe('page');
    expect(await t.campaigns.expand(c.id, null)).toBe('stale');
    expect(await rowsOf(t, c.id)).toHaveLength(PAGE);
  });
});

describe('Broadcasts check', () => {
  it('resumes a paused campaign after a restart without a duplicate delivery', async () => {
    const dataDir = await tmpDir();
    const first = await boot({ dataDir, fresh: true, broadcasts: { pageSize: PAGE } });
    const people: string[] = [];
    for (let i = 0; i < 5; i++) people.push(await first.user());
    const c = await draft(first);
    await first.campaigns.send(TENANT, c.id);
    // The first page job, then one delivery: one person has the message, one row of the page waits.
    await first.step(2);
    await first.campaigns.pause(TENANT, c.id);
    await first.pump();
    const before = first.tg.delivered().map((d) => d.recipient.userId);
    expect(before).toHaveLength(1);
    await first.app.shutdown();
    open.splice(open.indexOf(first.app), 1);

    const second = await boot({ dataDir, broadcasts: { pageSize: PAGE } });
    // The resolver of the fake channel lives in memory: the second app learns the chat ids again.
    people.forEach((id, i) => second.resolver.set({ userId: id, addresses: { telegram: [String(9000 + i)] } }));
    expect((await second.campaigns.get(TENANT, c.id)).state).toBe('paused');
    await second.campaigns.resume(TENANT, c.id);
    await second.pump();
    const after = second.tg.delivered().map((d) => d.recipient.userId);
    expect([...before, ...after].sort()).toEqual([...people].sort());
    const rows = await rowsOf(second, c.id);
    expect(rows.map((r) => r.state)).toEqual(people.map(() => 'sent'));
    await second.campaigns.repair();
    expect((await second.campaigns.get(TENANT, c.id)).state).toBe('done');
  });
});

describe('CampaignService.cancel', () => {
  it('ends the pending rows and counts them as cancelled, not failed', async () => {
    const t = await boot({ broadcasts: { pageSize: PAGE } });
    for (let i = 0; i < 2; i++) await t.user();
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    await t.step(1);
    await t.campaigns.cancel(TENANT, c.id);
    await t.pump();
    expect(t.tg.sent).toEqual([]);
    const stats = await t.campaigns.stats(TENANT, c.id);
    expect([stats.state, stats.totals.cancelled, stats.totals.failed]).toEqual(['cancelled', PAGE, 0]);
    expect((await rowsOf(t, c.id)).map((r) => r.lastError)).toEqual([CANCELLED, CANCELLED]);
  });
});

describe('CampaignService.stats', () => {
  it('counts sent, opened and converted per campaign and per A/B group with the words of each group', async () => {
    const t = await boot({ broadcasts: { conversion: { event: 'purchase' } } });
    const a1 = await t.user();
    const a2 = await t.user();
    const b1 = await t.user();
    t.app.instance(BROADCAST_GROUPS, fakeGroups({ spring: ['a', 'b'] }, { [a1]: 'a', [a2]: 'a', [b1]: 'b' }));
    const c = await draft(t, { abtest: 'spring', groupWords: { b: makeWords({ en: 'Hi from b' }) } });
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    expect(t.tg.sent.find((d) => d.recipient.userId === b1)?.message.text).toBe('Hi from b');
    const rows = await rowsOf(t, c.id);
    const notify = t.app.get(NOTIFY);
    await notify.opened(rows.find((r) => r.userId === a1)?.openMark ?? '');
    await notify.opened(rows.find((r) => r.userId === b1)?.openMark ?? '');
    await notify.convert(b1, 'purchase');
    const stats = await t.campaigns.stats(TENANT, c.id);
    expect(stats.totals).toEqual({ sent: 3, failed: 0, pending: 0, cancelled: 0, opened: 2, converted: 1 });
    expect(stats.groups.map((g) => [g.group, g.recipients, g.sent, g.opened, g.converted])).toEqual([
      ['a', 2, 2, 1, 0],
      ['b', 1, 1, 1, 1],
    ]);
    expect(stats.channels.map((ch) => [ch.channel, ch.sent])).toEqual([['telegram', 3]]);
  });

  it('counts a person with no address as unreached', async () => {
    const t = await boot();
    const reached = await t.user();
    const lost = await t.user();
    t.resolver.set({ userId: lost, addresses: {} });
    const c = await draft(t);
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    const stats = await t.campaigns.stats(TENANT, c.id);
    expect([stats.recipients, stats.unreached, stats.totals.sent]).toEqual([2, 1, 1]);
    expect(t.tg.delivered().map((d) => d.recipient.userId)).toEqual([reached]);
  });
});
