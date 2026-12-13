// The visitor part of the synthetic check "Visitor to user": a visitor gets
// records in other modules (a test fold hook stands for abtests and modals), then signs in, and
// the records carry over to the user.
import { DB } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_EVENT_SINK, AUTH_FOLD_HOOKS, devices, type EventSink, FoldHookRegistry, rbacFoldHook, USERS, visitorAttached, VISITORS } from '../../../src/index.mts';
import { type RecordingFoldHook, recordingFoldHook } from '../../../src/testing/index.mts';
import { Jar, lastLinkToken, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
let groups: RecordingFoldHook;
let sent: Array<{ name: string; payload: unknown }>;
/** The records of the stand-in module, keyed by visitor or user id. */
let records: Map<string, string[]>;

async function boot(): Promise<void> {
  sent = [];
  records = new Map();
  groups = recordingFoldHook('groups', 30, {
    onAdopt: async (ctx) => {
      records.set(ctx.userId, [...(records.get(ctx.userId) ?? []), ...(records.get(ctx.visitorId) ?? [])]);
      records.delete(ctx.visitorId);
    },
  });
  const sink: EventSink = async (_tx, name, payload) => {
    sent.push({ name, payload });
  };
  t = await testApp({
    register: (app) => {
      app.instance(AUTH_FOLD_HOOKS, new FoldHookRegistry().register(rbacFoldHook).register(groups));
      app.instance(AUTH_EVENT_SINK, sink);
    },
  });
}

afterEach(async () => {
  await t.close();
});

describe('VisitorService', () => {
  it('carries the records of a visitor over to the user at sign-in', async () => {
    await boot();
    const browser = new Jar({ headers: { 'x-lw-device': 'visitor-key-001' } });
    const touched = (await (await browser.post(t, '/auth/visitor', { channel: 'ads', utm: { source: 'news' } })).json()) as { visitorId: string };
    records.set(touched.visitorId, ['group:b', 'modal:welcome']);
    await browser.post(t, '/auth/magic-link', { email: 'ada@example.com' });
    await browser.openLink(t, lastLinkToken(t));
    const user = await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com');
    expect(records.get(user?.id ?? '')).toEqual(['group:b', 'modal:welcome']);
    expect(groups.calls.filter((c) => c.step === 'adoptVisitor')).toEqual([{ step: 'adoptVisitor', visitorId: touched.visitorId, userId: user?.id }]);
    expect(sent.filter((e) => e.name === visitorAttached.name).map((e) => e.payload)).toEqual([{ visitorId: touched.visitorId, userId: user?.id }]);
  });

  it('moves the device of a visitor to the user who signs in', async () => {
    await boot();
    const browser = new Jar();
    const seen = (await (await browser.post(t, '/auth/devices/seen', { deviceKey: 'visitor-key-001', surface: 'browser', timezone: 'Europe/Lisbon' })).json()) as { deviceId: string };
    await browser.post(t, '/auth/magic-link', { email: 'ada@example.com' });
    await browser.openLink(t, lastLinkToken(t));
    const user = await t.app.get(USERS).findByEmail(TENANT, 'ada@example.com');
    const [row] = await t.app.get(DB).select({ userId: devices.userId, timezone: devices.timezone }).from(devices).where(eq(devices.id, seen.deviceId));
    expect(row).toEqual({ userId: user?.id, timezone: 'Europe/Lisbon' });
  });

  it('keeps the first touch of the first write only', async () => {
    await boot();
    const visitors = t.app.get(VISITORS);
    await visitors.touch(TENANT, 'v'.repeat(43), { channel: 'ads' });
    const again = await visitors.touch(TENANT, 'v'.repeat(43), { channel: 'mail' });
    expect(again.firstTouch).toEqual({ channel: 'ads' });
  });

  it('fills an empty first touch of a visitor with no user', async () => {
    // A referral capture or a device report writes the row with no facts before the first touch.
    await boot();
    const visitors = t.app.get(VISITORS);
    await visitors.touch(TENANT, 'u'.repeat(43));
    const filled = await visitors.touch(TENANT, 'u'.repeat(43), { surface: 'miniapp', startParam: 'promo42' });
    expect(filled.firstTouch).toEqual({ surface: 'miniapp', startParam: 'promo42' });
  });

  it('leaves the empty first touch of an attached visitor as it is', async () => {
    await boot();
    const visitors = t.app.get(VISITORS);
    const v = await visitors.touch(TENANT, 't'.repeat(43));
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    await visitors.attach(TENANT, v.id, user.id);
    expect((await visitors.touch(TENANT, 't'.repeat(43), { startParam: 'promo42' })).firstTouch).toEqual({});
  });

  it('gives the pending user of a visitor to one poll only', async () => {
    await boot();
    const visitors = t.app.get(VISITORS);
    const v = await visitors.touch(TENANT, 'w'.repeat(43));
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    await visitors.setPending(TENANT, v.id, user.id);
    const polls = await Promise.all([visitors.takePending(TENANT, v.id), visitors.takePending(TENANT, v.id)]);
    expect(polls.filter((p) => p !== null)).toEqual([user.id]);
  });

  it('redeems a visitor claim until it expires and refuses it after', async () => {
    const clock = fakeClock('2026-11-13T10:00:00Z');
    sent = [];
    t = await testApp({ clock });
    const visitors = t.app.get(VISITORS);
    const v = await visitors.touch(TENANT, 'x'.repeat(43));
    const claim = visitors.claimFor(v.id);
    expect(await visitors.redeemClaim(TENANT, claim)).toMatch(/^__Host-lw_visitor=[A-Za-z0-9_-]{43}; /);
    expect(await visitors.redeemClaim(TENANT, claim)).not.toBeNull();
    await clock.advance(visitors.settings.claimMs);
    expect(await visitors.redeemClaim(TENANT, claim)).toBeNull();
  });

  it('deletes visitors with no user after the retention and keeps attached ones', async () => {
    const clock = fakeClock('2026-11-13T10:00:00Z');
    t = await testApp({ clock });
    const visitors = t.app.get(VISITORS);
    const lone = await visitors.touch(TENANT, 'y'.repeat(43));
    const kept = await visitors.touch(TENANT, 'z'.repeat(43));
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    await visitors.attach(TENANT, kept.id, user.id);
    await clock.advance(31 * 86_400_000);
    expect(await visitors.purge(new Date(clock.now() - visitors.settings.retentionDays * 86_400_000))).toBe(1);
    expect(await visitors.find(TENANT, 'y'.repeat(43))).toBeUndefined();
    expect((await visitors.find(TENANT, 'z'.repeat(43)))?.id).toBe(kept.id);
    expect(lone.id).not.toBe(kept.id);
  });
});
