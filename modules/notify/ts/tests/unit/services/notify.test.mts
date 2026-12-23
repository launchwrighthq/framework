import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, CLOCK, createApp, provider, z } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { jobs, outboxEvents, QUEUE, queueProvider, type Worker } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { type Actor, definePermissions, OWNER_ROLE_ID, PERMISSIONS, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deliveries,
  defineNotification,
  DIGEST_TYPE,
  digestItems,
  inbox,
  NOTIFY,
  type NotifyService,
  notifyProvider,
  preferences,
  quietWindows,
  RECIPIENTS,
  subscriptions,
} from '../../../src/index.mts';
import { createNotifyTables, FakeChannel, FakeRecipientResolver } from '../../../src/testing/index.mts';
import { pushKeys } from '../../support/recorded.mts';

const paid = defineNotification({
  type: 'billing.invoice_paid',
  schema: z.object({ invoiceId: z.string(), amount: z.number() }),
  channels: {
    telegram: (p, ctx) => ({ text: `Invoice ${p.invoiceId} paid (${ctx.locale})` }),
    'in-app': (p) => ({ title: 'Invoice paid', text: `Invoice ${p.invoiceId}`, action: { label: 'Open', url: `/invoices/${p.invoiceId}` } }),
  },
  defaults: { telegram: 'instant', 'in-app': 'instant' },
  digestible: true,
  dedupSubject: (p) => p.invoiceId,
});

const code = defineNotification({
  type: 'auth.sign_in_code',
  schema: z.object({ code: z.string() }),
  channels: { telegram: (p) => ({ text: `Code ${p.code}` }) },
  defaults: {},
  digestible: false,
  urgent: true,
});

const report = defineNotification({
  type: 'billing.report_ready',
  schema: z.object({ reportId: z.string() }),
  channels: { telegram: (p) => ({ text: `Report ${p.reportId}` }) },
  defaults: { telegram: 'instant' },
  digestible: false,
  permission: 'billing.read',
});

const device = defineNotification({
  type: 'device.alert',
  schema: z.object({ n: z.number() }),
  channels: { webpush: (p) => ({ title: 'Alert', text: `Alert ${p.n}` }) },
  defaults: { webpush: 'instant' },
  digestible: false,
});

const reminder = defineNotification({
  type: 'shop.cart_reminder',
  schema: z.object({ cartId: z.string() }),
  channels: {
    telegram: (p, ctx) => ({ text: `Cart ${p.cartId}`, action: { label: 'Open', url: ctx.track(`https://shop.example/cart/${p.cartId}`) } }),
    'in-app': (p, ctx) => ({ text: `Cart ${p.cartId}`, data: { unsubscribe: ctx.unsubscribeUrl ?? null } }),
  },
  defaults: {},
  digestible: false,
  dedupSubject: (p) => p.cartId,
  source: 'auto',
  conversion: { event: 'purchase', withinHours: 48 },
});

const tip = defineNotification({
  type: 'shop.tip',
  schema: z.object({ n: z.number() }),
  channels: { telegram: (p) => ({ text: `Tip ${p.n}` }) },
  defaults: {},
  digestible: false,
  source: 'auto',
  cap: false,
});

const flash = defineNotification({
  type: 'shop.flash_sale',
  schema: z.object({ n: z.number() }),
  channels: { telegram: (p) => ({ text: `Sale ${p.n}` }) },
  defaults: {},
  digestible: false,
  quiet: 'drop',
});

const SYSTEM: Actor = { userId: 'system', tenantId: '0190f0f0-0000-7000-8000-00000000000a', via: 'system' };

interface Harness {
  app: App;
  db: Db;
  notify: NotifyService;
  tg: FakeChannel;
  push: FakeChannel;
  resolver: FakeRecipientResolver;
  worker: Worker;
  /** Runs the due jobs (routing, then sending) until none is due. */
  pump(): Promise<void>;
}

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(notifyCfg: Record<string, unknown> = {}): Promise<Harness> {
  const tg = new FakeChannel({ capabilities: ['html', 'action'] }, 'telegram');
  const push = new FakeChannel({ capabilities: ['subscriptions'] }, 'webpush');
  const resolver = new FakeRecipientResolver([
    { userId: 'u1', locale: 'de', addresses: { telegram: ['1001'] } },
    { userId: 'u2', addresses: { telegram: ['1002'] } },
  ]);
  const billing = provider({
    name: 'billing',
    requires: ['notify'],
    register(app) {
      app.get(PERMISSIONS).register(definePermissions('billing', ['read']));
      app.get(NOTIFY).channels.extend('telegram', () => tg).extend('webpush', () => push);
      app.get(NOTIFY).register(paid, code, report, device, reminder, tip);
      app.singleton(RECIPIENTS, () => resolver);
    },
  });
  const app = createApp({
    providers: [dbProvider, queueProvider, rbacProvider, notifyProvider, billing],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      notify: { digest: { enabled: false }, ...notifyCfg },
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
    app,
    db,
    notify: app.get(NOTIFY),
    tg,
    push,
    resolver,
    worker,
    async pump() {
      for (let i = 0; i < 20 && (await worker.runOnce()) > 0; i++);
    },
  };
}

const rowsOf = (db: Db) => db.select().from(deliveries);
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

describe('notify end to end', () => {
  it('routes after the commit and sends on each channel', async () => {
    const h = await setup();
    await h.db.transaction(async (tx) => {
      await h.notify.notify('billing.invoice_paid', { invoiceId: 'inv-1', amount: 5 }, ['u1'], { tx });
    });
    expect(await rowsOf(h.db)).toHaveLength(0);
    await h.pump();
    const rows = await rowsOf(h.db);
    expect(rows.map((r) => [r.channel, r.address, r.state]).sort()).toEqual([
      ['in-app', 'u1', 'sent'],
      ['telegram', '1001', 'sent'],
    ]);
    expect(h.tg.last().message).toMatchObject({ text: 'Invoice inv-1 paid (de)', type: 'billing.invoice_paid' });
    expect(h.tg.last().recipient).toMatchObject({ userId: 'u1', address: '1001', locale: 'de' });
    const items = await h.notify.inbox.list('u1');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Invoice paid', body: 'Invoice inv-1', link: '/invoices/inv-1' });
    expect(await h.notify.inbox.unreadCount('u1')).toBe(1);
    expect(await h.notify.inbox.markRead('u1')).toBe(1);
    expect(await h.notify.inbox.unreadCount('u1')).toBe(0);
  });

  it('stamps readAt and the updatedAt of preferences and quiet windows from the clock', async () => {
    const h = await setup();
    const clock = fakeClock('2026-02-03T04:05:06Z');
    h.app.instance(CLOCK, clock);
    await h.notify.notify(paid, { invoiceId: 'inv-9', amount: 1 }, ['u1']);
    await h.pump();
    await h.notify.inbox.markRead('u1');
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'off');
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'daily');
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: '22:00', end: '07:00' });
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: '23:00', end: '07:00' });
    expect((await h.db.select().from(inbox)).map((r) => r.readAt)).toEqual([clock.date()]);
    expect((await h.db.select().from(preferences)).map((r) => r.updatedAt)).toEqual([clock.date()]);
    expect((await h.db.select().from(quietWindows)).map((r) => r.updatedAt)).toEqual([clock.date()]);
  });

  it('writes nothing when the caller transaction rolls back', async () => {
    const h = await setup();
    await expect(
      h.db.transaction(async (tx) => {
        await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1'], { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await h.pump();
    expect(await h.db.select().from(jobs)).toHaveLength(0);
    expect(h.tg.sent).toHaveLength(0);
  });

  it('checks the payload and the type at once', async () => {
    const h = await setup();
    await expect(h.notify.notify('billing.invoice_paid', { invoiceId: 1 } as never, ['u1'])).rejects.toMatchObject({ code: 'notify.payload.invalid' });
    await expect(h.notify.notify('billing.nope', {}, ['u1'])).rejects.toMatchObject({ code: 'notify.type.unknown' });
    expect(await h.notify.notify(paid, { invoiceId: 'x', amount: 1 }, [])).toBeNull();
  });

  it('uses inline addresses and passes the tenant to the resolver', async () => {
    const h = await setup();
    const tenantId = '0190f0f0-0000-7000-8000-0000000000bb';
    await h.notify.notify(code, { code: '1234' }, [{ userId: 'ops', addresses: { telegram: ['-100200300'] } }], { tenantId });
    await h.pump();
    expect(h.tg.last().recipient).toMatchObject({ userId: 'ops', address: '-100200300', tenantId, locale: 'en' });
    expect(h.resolver.calls.at(-1)).toEqual({ userIds: ['ops'], tenantId });
  });
});

describe('preferences and permissions', () => {
  it('a preference row overrides the definition default', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'off');
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1', 'u2']);
    await h.pump();
    expect(h.tg.sent.map((s) => s.recipient.userId)).toEqual(['u2']);
    const matrix = await h.notify.preferences.matrix('u1', null);
    expect(matrix.find((c) => c.type === 'billing.invoice_paid' && c.channel === 'telegram')).toEqual({
      type: 'billing.invoice_paid',
      channel: 'telegram',
      mode: 'off',
      defaultMode: 'instant',
      custom: true,
    });
    await expect(h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'sms', 'off')).rejects.toMatchObject({ code: 'notify.preference.channel' });
    await expect(h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'weekly' as never)).rejects.toMatchObject({ code: 'notify.preference.mode' });
  });

  it('routing reads the preferences of the tenant of the notification', async () => {
    const h = await setup();
    const t1 = '0190f0f0-0000-7000-8000-0000000000c1';
    const t2 = '0190f0f0-0000-7000-8000-0000000000c2';
    await h.notify.preferences.set('u1', t1, 'billing.invoice_paid', 'telegram', 'off');
    await h.notify.preferences.set('u1', t2, 'billing.invoice_paid', 'telegram', 'hourly');
    const request = (n: number) => ({
      requestId: `0190f0f0-0000-7000-8000-00000000010${n}`,
      type: 'billing.invoice_paid',
      payload: { invoiceId: `inv-${n}`, amount: n },
      recipients: [{ userId: 'u1' }],
    });
    expect(await h.notify.route(request(1), t1)).toMatchObject({ off: 1, queued: 1, buffered: 0 });
    expect(await h.notify.route(request(2), t2)).toMatchObject({ off: 0, queued: 1, buffered: 1 });
    expect(await h.notify.route(request(3), null)).toMatchObject({ off: 0, queued: 2, buffered: 0 });
    expect(await h.db.select({ tenantId: digestItems.tenantId, mode: digestItems.mode }).from(digestItems)).toEqual([{ tenantId: t2, mode: 'hourly' }]);
    const telegram = (await rowsOf(h.db)).filter((r) => r.channel === 'telegram').map((r) => r.tenantId);
    expect(telegram).toEqual([null]);
    const cell = async (tenantId: string | null) =>
      (await h.notify.preferences.matrix('u1', tenantId)).find((c) => c.type === 'billing.invoice_paid' && c.channel === 'telegram')?.mode;
    expect([await cell(t1), await cell(t2), await cell(null)]).toEqual(['off', 'hourly', 'instant']);
    await h.notify.preferences.reset('u1', t1, 'billing.invoice_paid', 'telegram');
    expect([await cell(t1), await cell(t2)]).toEqual(['instant', 'hourly']);
  });

  it('sends a type with a permission only to the users that hold it', async () => {
    const h = await setup();
    await h.app.get(RBAC).assign(SYSTEM, 'u1', OWNER_ROLE_ID);
    await h.notify.notify(report, { reportId: 'r-1' }, ['u1', 'u2']);
    await h.pump();
    expect(h.tg.sent.map((s) => s.recipient.userId)).toEqual(['u1']);
  });
});

describe('dedupe', () => {
  it('drops a second notification with the same subject, recipient and channel', async () => {
    const h = await setup();
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.notify.notify(paid, { invoiceId: 'inv-2', amount: 5 }, ['u1']);
    await h.pump();
    expect(h.tg.sent.map((s) => s.message.text).sort()).toEqual(['Invoice inv-1 paid (de)', 'Invoice inv-2 paid (de)']);
  });

  it('adds no row for a second run of the same route job', async () => {
    const h = await setup();
    const request = { requestId: '0190f0f0-0000-7000-8000-000000000123', type: 'auth.sign_in_code', payload: { code: '1' }, recipients: [{ userId: 'u1' }] };
    expect(await h.notify.route(request, null)).toMatchObject({ queued: 1 });
    expect(await h.notify.route(request, null)).toMatchObject({ queued: 0 });
    expect(await rowsOf(h.db)).toHaveLength(1);
    await expect(h.notify.route({ ...request, type: 'gone.type' }, null)).rejects.toMatchObject({ code: 'queue.job.permanent' });
  });
});

describe('quiet windows', () => {
  it('delays a notification inside the quiet window to the window end, and never drops it', async () => {
    const h = await setup();
    const now = Date.now();
    const end = Math.floor(now / 60_000) * 60_000 + 120 * 60_000;
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: hhmm(now - 60 * 60_000), end: hhmm(end) });
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.pump();

    const [tgRow] = await h.db.select().from(deliveries).where(eq(deliveries.channel, 'telegram'));
    expect(tgRow).toMatchObject({ state: 'pending', availableAt: new Date(end), attempts: 0 });
    expect(h.tg.sent).toHaveLength(0);
    // The job waits for the window end.
    const [job] = await h.db.select().from(jobs).where(eq(jobs.kind, 'notify.deliver'));
    expect(Math.abs(job!.runAt.getTime() - end)).toBeLessThan(5_000);
    // The in-app feed makes no sound, so it is exempt.
    expect(await h.notify.inbox.unreadCount('u1')).toBe(1);

    // A run before the end sends nothing and keeps the row.
    await h.worker.runOnce();
    expect(await h.notify.deliver(tgRow!.id, 0, new Date(end - 60_000))).toBe('waiting');
    expect(h.tg.sent).toHaveLength(0);

    // At the end, the waiting job sends it.
    const [waiting] = await h.db.select().from(deliveries).where(eq(deliveries.id, tgRow!.id));
    expect(await h.notify.deliver(tgRow!.id, waiting!.seq, new Date(end + 1_000))).toBe('sent');
    expect(h.tg.sent).toHaveLength(1);
    expect(h.tg.last().message.text).toBe('Invoice inv-1 paid (de)');
  });

  it('sends an urgent type inside the window', async () => {
    const h = await setup();
    const now = Date.now();
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: hhmm(now - 60 * 60_000), end: hhmm(now + 60 * 60_000) });
    await h.notify.notify(code, { code: '4321' }, ['u1']);
    await h.pump();
    expect(h.tg.last().message.text).toBe('Code 4321');
  });

  it('keeps a digest inside the window and sends it at a later sweep', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'hourly');
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.pump();
    const later = new Date(Date.now() + 3 * 3_600_000);
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: hhmm(later.getTime() - 30 * 60_000), end: hhmm(later.getTime() + 30 * 60_000) });
    expect(await h.notify.sweep('hourly', later)).toBe(0);
    expect(await h.notify.sweep('hourly', new Date(later.getTime() + 31 * 60_000))).toBe(1);
  });

  it('drops a send of a type with quiet drop inside the window and sends it outside', async () => {
    const h = await setup();
    h.notify.register(flash);
    const now = Date.now();
    await h.notify.quiet.set('u1', { timezone: 'UTC', start: hhmm(now - 60 * 60_000), end: hhmm(now + 120 * 60_000) });
    const request = { requestId: '0190f0f0-0000-7000-8000-000000000201', type: flash.type, payload: { n: 1 }, recipients: [{ userId: 'u1' }, { userId: 'u2' }] };
    expect(await h.notify.route(request, null)).toMatchObject({ quietDropped: 1, delayed: 0, queued: 1 });
    await h.pump();
    expect(h.tg.sent.map((d) => d.recipient.address)).toEqual(['1002']);
    expect(() => defineNotification({ ...flash, quiet: 'skip' as never })).toThrow(expect.objectContaining({ code: 'notify.definition.invalid' }));
  });

  it('refuses a bad window', async () => {
    const h = await setup();
    await expect(h.notify.quiet.set('u1', { timezone: 'Mars/Base', start: '22:00', end: '07:00' })).rejects.toMatchObject({ code: 'notify.quiet.invalid' });
    await expect(h.notify.quiet.set('u1', { timezone: 'UTC', start: '25:00', end: '07:00' })).rejects.toMatchObject({ code: 'notify.quiet.invalid' });
  });
});

describe('channel results', () => {
  it('retries at the time the channel names, and ignores a stale job', async () => {
    const h = await setup();
    h.tg.respond({ retry: 7_000, reason: 'HTTP 429' });
    await h.notify.notify(code, { code: '1' }, ['u1']);
    const before = Date.now();
    await h.pump();
    const [row] = await rowsOf(h.db);
    expect(row).toMatchObject({ state: 'pending', attempts: 1, seq: 1, lastError: 'HTTP 429' });
    expect(row!.availableAt.getTime()).toBeGreaterThanOrEqual(before + 7_000);
    expect(await h.notify.deliver(row!.id, 0, new Date(before + 8_000))).toBe('skipped');
    expect(await h.notify.deliver(row!.id, 1, new Date(row!.availableAt.getTime() + 1))).toBe('sent');
    expect(h.tg.sent).toHaveLength(2);
  });

  it('counts no attempt for a retry that waits for a pause of the provider', async () => {
    const h = await setup({ maxAttempts: 2 });
    const paused = { retry: 7_000, reason: 'telegram rate_limited', paused: true } as const;
    h.tg.respond(paused, paused, paused);
    await h.notify.notify(code, { code: '1' }, ['u1']);
    await h.pump();
    for (let i = 0; i < 2; i++) {
      const [row] = await rowsOf(h.db);
      expect(await h.notify.deliver(row!.id, row!.seq, new Date(row!.availableAt.getTime() + 1))).toBe('retry');
    }
    const [row] = await rowsOf(h.db);
    expect(row).toMatchObject({ state: 'pending', attempts: 0, sentAt: null, lastError: 'telegram rate_limited' });
    expect(await h.notify.deliver(row!.id, row!.seq, new Date(row!.availableAt.getTime() + 1))).toBe('sent');
  });

  it('fails a delivery after maxAttempts', async () => {
    const h = await setup({ maxAttempts: 2 });
    h.tg.respond({ retry: null, reason: 'HTTP 503' }, { retry: null, reason: 'HTTP 503' });
    await h.notify.notify(code, { code: '1' }, ['u1']);
    await h.pump();
    const [first] = await rowsOf(h.db);
    expect(await h.notify.deliver(first!.id, first!.seq, new Date(first!.availableAt.getTime() + 1))).toBe('failed');
    const [row] = await rowsOf(h.db);
    expect(row).toMatchObject({ state: 'failed', attempts: 2, lastError: 'HTTP 503' });
  });

  it('deletes a gone subscription and writes notify.address_gone', async () => {
    const h = await setup();
    const { subscription } = pushKeys();
    await h.notify.subscriptions.subscribe('u1', 'webpush', subscription, { userAgent: 'test' });
    expect(await h.notify.subscriptions.list('u1')).toHaveLength(1);
    h.push.respond({ permanent: 'HTTP 410 subscription gone', gone: true });
    await h.notify.notify(device, { n: 1 }, ['u1']);
    await h.pump();
    expect(JSON.parse(h.push.last().recipient.address)).toEqual(subscription);
    expect(await h.notify.subscriptions.list('u1')).toHaveLength(0);
    const [row] = await rowsOf(h.db);
    expect(row).toMatchObject({ state: 'failed', lastError: 'HTTP 410 subscription gone' });
    const events = await h.db.select().from(outboxEvents).where(eq(outboxEvents.name, 'notify.address_gone'));
    expect(events.map((e) => e.payload)).toEqual([{ userId: 'u1', channel: 'webpush', deliveryId: row!.id }]);
  });

  it('keeps the send budget per user and channel', async () => {
    const h = await setup({ budget: { limit: 2, windowMs: 60_000 } });
    for (const n of [1, 2, 3]) await h.notify.notify(paid, { invoiceId: `inv-${n}`, amount: n }, ['u1']);
    await h.pump();
    const tg = (await rowsOf(h.db)).filter((r) => r.channel === 'telegram');
    expect(tg.filter((r) => r.state === 'sent')).toHaveLength(2);
    const waiting = tg.find((r) => r.state === 'pending');
    expect(waiting).toMatchObject({ seq: 1, attempts: 0 });
    expect(waiting!.availableAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(h.tg.sent).toHaveLength(2);
  });
});

describe('digests', () => {
  it('rolls hourly items into one message per user and channel', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'hourly');
    for (const n of [1, 2, 3]) await h.notify.notify(paid, { invoiceId: `inv-${n}`, amount: n }, ['u1']);
    await h.pump();
    expect(h.tg.sent).toHaveLength(0);
    expect(await h.db.select().from(digestItems)).toHaveLength(3);
    const now = new Date();
    expect(await h.notify.sweep('hourly', now)).toBe(0);
    const later = new Date(now.getTime() + 2 * 3_600_000);
    expect(await h.notify.sweep('hourly', later)).toBe(1);
    expect(await h.notify.sweep('hourly', later)).toBe(0);
    const [digest] = await h.db.select().from(deliveries).where(eq(deliveries.type, DIGEST_TYPE));
    expect(await h.notify.deliver(digest!.id, 0, later)).toBe('sent');
    const message = h.tg.last().message;
    expect(message).toMatchObject({ type: DIGEST_TYPE, title: '3 new notifications' });
    // The route jobs ran at once, so the order of the lines is the order of the commits.
    expect(message.text.split('\n').sort()).toEqual(['Invoice inv-1 paid (de)', 'Invoice inv-2 paid (de)', 'Invoice inv-3 paid (de)']);
  });

  it('sends a daily digest at the daily hour of the user time zone', async () => {
    const h = await setup({ digest: { enabled: false, dailyHour: 9 } });
    h.resolver.set({ userId: 'u1', timezone: 'Asia/Tokyo', addresses: { telegram: ['1001'] } });
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'daily');
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.pump();
    const [item] = await h.db.select().from(digestItems);
    expect(item).toMatchObject({ timezone: 'Asia/Tokyo', mode: 'daily' });
    // 09:00 in Tokyo is 00:00 UTC.
    const created = item!.createdAt.getTime();
    const due = Math.ceil((created + 1) / 86_400_000) * 86_400_000;
    expect(await h.notify.sweep('daily', new Date(due - 60_000))).toBe(0);
    expect(await h.notify.sweep('daily', new Date(due))).toBe(1);
  });

  it('sends a non-digestible type at once in hourly mode, and a custom digest renderer joins items', async () => {
    const h = await setup();
    h.notify.setDigestRenderer((entries, ctx) => ({ title: `Digest ${ctx.mode}`, text: String(entries.length) }));
    await h.notify.preferences.set('u1', null, 'auth.sign_in_code', 'telegram', 'hourly');
    await h.notify.notify(code, { code: '9' }, ['u1']);
    await h.pump();
    expect(h.tg.last().message.text).toBe('Code 9');
    await h.notify.preferences.set('u1', null, 'billing.invoice_paid', 'telegram', 'hourly');
    await h.notify.notify(paid, { invoiceId: 'inv-1', amount: 5 }, ['u1']);
    await h.pump();
    const later = new Date(Date.now() + 2 * 3_600_000);
    await h.notify.sweep('hourly', later);
    const [digest] = await h.db.select().from(deliveries).where(eq(deliveries.type, DIGEST_TYPE));
    await h.notify.deliver(digest!.id, 0, later);
    expect(h.tg.last().message).toMatchObject({ title: 'Digest hourly', text: '1' });
  });
});

describe('subscriptions', () => {
  it('keeps a device with its user, refreshes it for that user, and refuses a bad subscription', async () => {
    const h = await setup();
    const { subscription } = pushKeys();
    await h.notify.subscriptions.subscribe('u1', 'webpush', subscription, { tenantId: '0190f0f0-0000-7000-8000-00000000000a' });
    await expect(h.notify.subscriptions.subscribe('u2', 'webpush', JSON.stringify(subscription), { tenantId: '0190f0f0-0000-7000-8000-00000000000b' })).rejects.toMatchObject({
      code: 'notify.subscription.taken',
    });
    expect(await h.notify.subscriptions.list('u2', 'webpush')).toHaveLength(0);
    const fresh = { ...subscription, keys: pushKeys().subscription.keys };
    await h.notify.subscriptions.subscribe('u1', 'webpush', fresh, { userAgent: 'Firefox', tenantId: '0190f0f0-0000-7000-8000-00000000000b' });
    const rows = await h.db.select().from(subscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'u1', keys: fresh.keys, userAgent: 'Firefox', tenantId: '0190f0f0-0000-7000-8000-00000000000a' });
    await h.notify.subscriptions.subscribe('u2', 'expo', 'ExponentPushToken[abc]');
    expect(await h.notify.subscriptions.unsubscribe('expo', 'ExponentPushToken[abc]')).toBe(true);
    await expect(h.notify.subscriptions.subscribe('u1', 'webpush', { endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } })).rejects.toMatchObject({
      code: 'notify.subscription.invalid',
    });
  });
});

describe('subscriptions with owners many', () => {
  // `many` needs the unique index on (channel, address) gone; a project drops it in a migration.
  const dropOneOwnerIndex = (db: Db) => db.execute(sql`drop index notify_subscriptions_channel_address_index`);

  it('gives each user a row of its own for one push address and stamps only the row that got the send', async () => {
    const h = await setup({ subscriptions: { owners: 'many' } });
    await dropOneOwnerIndex(h.db);
    const { subscription } = pushKeys();
    const visitor = '0190f0f0-0000-7000-8000-0000000000e1';
    await h.notify.subscriptions.subscribeVisitor(visitor, 'webpush', subscription);
    await h.notify.subscriptions.subscribe('u1', 'webpush', subscription, { adoptVisitorId: visitor, userAgent: 'one' });
    await h.notify.subscriptions.subscribe('u2', 'webpush', subscription, { userAgent: 'two' });
    await h.notify.subscriptions.subscribe('u2', 'webpush', JSON.stringify(subscription), { userAgent: 'again' });
    const rows = await h.db.select().from(subscriptions).orderBy(asc(subscriptions.userId));
    expect(rows.map((r) => [r.userId, r.visitorId, r.userAgent])).toEqual([
      ['u1', null, 'one'],
      ['u2', null, 'again'],
    ]);
    await h.notify.notify(device, { n: 1 }, ['u1']);
    await h.pump();
    expect(h.push.sent.map((d) => d.recipient.userId)).toEqual(['u1']);
    const stamped = await h.db.select().from(subscriptions).orderBy(asc(subscriptions.userId));
    expect(stamped.map((r) => r.lastSentAt !== null)).toEqual([true, false]);
  });

  it('names the index to drop when the unique index on channel and address still stands', async () => {
    const h = await setup({ subscriptions: { owners: 'many' } });
    const { subscription } = pushKeys();
    await h.notify.subscriptions.subscribe('u1', 'webpush', subscription);
    await expect(h.notify.subscriptions.subscribe('u2', 'webpush', subscription)).rejects.toMatchObject({ code: 'notify.subscription.index' });
    expect(await h.notify.subscriptions.list('u2')).toEqual([]);
  });
});

describe('console reads', () => {
  const T1 = '0190f0f0-0000-7000-8000-000000000001';
  const T2 = '0190f0f0-0000-7000-8000-000000000002';
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  const delivery = (n: number, tenantId: string, state: 'pending' | 'sent' | 'failed') => ({
    tenantId,
    source: `request:${n}`,
    type: 'billing.invoice_paid',
    userId: 'u1',
    channel: n % 2 === 0 ? 'telegram' : 'in-app',
    address: `a${n}`,
    locale: 'en',
    payload: {},
    state,
    availableAt: at(n),
    createdAt: at(n),
  });

  it('pages the deliveries of one tenant, newest first, with filters', async () => {
    const h = await setup();
    await h.db.insert(deliveries).values([delivery(1, T1, 'sent'), delivery(2, T1, 'failed'), delivery(3, T1, 'sent'), delivery(4, T2, 'sent')]);
    const all = await h.notify.deliveries.list({ tenantId: T1, pageSize: 2 });
    expect(all.total).toBe(3);
    expect(all.rows.map((r) => r.address)).toEqual(['a3', 'a2']);
    expect((await h.notify.deliveries.list({ tenantId: T1, page: 2, pageSize: 2 })).rows.map((r) => r.address)).toEqual(['a1']);
    expect((await h.notify.deliveries.list({ tenantId: T1, state: 'sent' })).rows.map((r) => r.address)).toEqual(['a3', 'a1']);
    expect((await h.notify.deliveries.list({ tenantId: T1, channel: 'telegram' })).total).toBe(1);
    expect((await h.notify.deliveries.list({ tenantId: T2 })).rows.map((r) => r.address)).toEqual(['a4']);
  });

  it('pages the inbox of a user in one tenant and finds one item', async () => {
    const h = await setup();
    const rows = await h.db
      .insert(inbox)
      .values([
        { tenantId: T1, userId: 'u1', type: 'billing.invoice_paid', body: 'one', createdAt: at(1) },
        { tenantId: T1, userId: 'u1', type: 'billing.invoice_paid', body: 'two', createdAt: at(2), readAt: at(3) },
        { tenantId: T2, userId: 'u1', type: 'billing.invoice_paid', body: 'other', createdAt: at(4) },
        { tenantId: T1, userId: 'u2', type: 'billing.invoice_paid', body: 'u2', createdAt: at(5) },
      ])
      .returning();
    const page = await h.notify.inbox.page('u1', { tenantId: T1 });
    expect(page).toMatchObject({ total: 2 });
    expect(page.rows.map((r) => r.body)).toEqual(['two', 'one']);
    expect((await h.notify.inbox.page('u1', { tenantId: T1, unread: true })).rows.map((r) => r.body)).toEqual(['one']);
    expect((await h.notify.inbox.page('u1', { tenantId: T1, page: 2, pageSize: 1 })).rows.map((r) => r.body)).toEqual(['one']);
    expect((await h.notify.inbox.page('u1')).total).toBe(3);
    const other = rows.find((r) => r.body === 'other')!;
    expect(await h.notify.inbox.get('u1', other.id, T1)).toBeUndefined();
    expect(await h.notify.inbox.get('u1', other.id, T2)).toMatchObject({ body: 'other' });
    expect(await h.notify.inbox.get('u2', other.id)).toBeUndefined();
  });
});

const iso = (d: Date) => d.toISOString();

/** A recipient whose local time is now about noon, inside the send window: these tests send at the real time. */
function atNoon(userId: string): { userId: string; timezone: string } {
  const offset = 12 - new Date().getUTCHours();
  return { userId, timezone: offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}` };
}
let seq = 0;

/** Routes one request of `type` to `u1` at `now` and gives the send time of its telegram row. */
async function plan(h: Harness, type: string, payload: unknown, now: string, timezone = 'UTC'): Promise<string> {
  seq += 1;
  const requestId = `00000000-0000-7000-8000-${String(seq).padStart(12, '0')}`;
  await h.notify.route({ requestId, type, payload, recipients: [{ userId: 'u1', timezone }] }, null, new Date(now));
  const [row] = await h.db
    .select()
    .from(deliveries)
    .where(and(eq(deliveries.source, `request:${requestId}`), eq(deliveries.channel, 'telegram')));
  return iso(row!.availableAt);
}

describe('notify automatic types', () => {
  it('holds an automatic message outside the send window until 09:00 local time', async () => {
    const h = await setup();
    // 06:00 in Berlin (UTC+1 in November) is 05:00 UTC; the window opens 09:00 Berlin, 08:00 UTC.
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c1' }, '2026-11-13T05:00:00.000Z', 'Europe/Berlin')).toBe('2026-11-13T08:00:00.000Z');
    // 23:30 Berlin is after the window: the next 09:00 Berlin.
    expect(await plan(h, 'shop.tip', { n: 1 }, '2026-11-13T22:30:00.000Z', 'Europe/Berlin')).toBe('2026-11-14T08:00:00.000Z');
    // Inside the window it goes at once.
    expect(await plan(h, 'shop.tip', { n: 2 }, '2026-11-13T12:00:00.000Z', 'Europe/Berlin')).toBe('2026-11-13T12:00:00.000Z');
  });

  it('holds a third capped message of one day until the next day', async () => {
    const h = await setup();
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c1' }, '2026-11-13T10:00:00.000Z')).toBe('2026-11-13T10:00:00.000Z');
    // 2 hours later is inside the 4-hour gap.
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c2' }, '2026-11-13T12:00:00.000Z')).toBe('2026-11-13T14:00:00.000Z');
    // Two in 24 hours: the third waits until 24 hours after the first.
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c3' }, '2026-11-13T16:00:00.000Z')).toBe('2026-11-14T10:00:00.000Z');
    // A type that opts out of the cap goes at once and does not count.
    expect(await plan(h, 'shop.tip', { n: 1 }, '2026-11-13T16:00:00.000Z')).toBe('2026-11-13T16:00:00.000Z');
  });

  it('takes the cap and the window from config', async () => {
    const h = await setup({ cap: { maxPerDay: 1, minGapHours: 0 }, sendWindow: { startHour: 8, endHour: 20 } });
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c1' }, '2026-11-13T19:00:00.000Z')).toBe('2026-11-13T19:00:00.000Z');
    expect(await plan(h, 'shop.cart_reminder', { cartId: 'c2' }, '2026-11-13T19:30:00.000Z')).toBe('2026-11-14T19:00:00.000Z');
  });

  it('sends nothing for a muted type or subject and keeps the other subjects', async () => {
    const h = await setup();
    await h.notify.mutes.add('u1', 'shop.cart_reminder', { subject: 'c1' });
    const muted = await h.notify.route({ requestId: '00000000-0000-7000-8000-0000000000f1', type: 'shop.cart_reminder', payload: { cartId: 'c1' }, recipients: [{ userId: 'u1' }] }, null);
    expect(muted).toMatchObject({ muted: 1, queued: 0 });
    const other = await h.notify.route({ requestId: '00000000-0000-7000-8000-0000000000f2', type: 'shop.cart_reminder', payload: { cartId: 'c2' }, recipients: [{ userId: 'u1' }] }, null);
    expect(other).toMatchObject({ muted: 0, queued: 2 });
    await h.notify.mutes.add('u1', 'shop.tip', { until: new Date('2026-01-01T00:00:00Z') });
    const expired = await h.notify.route({ requestId: '00000000-0000-7000-8000-0000000000f3', type: 'shop.tip', payload: { n: 1 }, recipients: [{ userId: 'u1' }] }, null);
    expect(expired.muted).toBe(0);
  });

  it('records the open of a tracked link once, and a conversion after it', async () => {
    const h = await setup();
    await h.notify.notify(reminder, { cartId: 'c1' }, [atNoon('u1')]);
    await h.pump();
    const url = h.tg.last().message.action!.url;
    const mark = new URL(url).searchParams.get('lw_n')!;
    expect(url).toBe(`https://shop.example/cart/c1?lw_n=${mark}`);
    expect(await h.notify.opened(mark)).toBe(true);
    expect(await h.notify.opened(mark)).toBe(false);
    expect(await h.notify.convert('u1', 'purchase')).toBe(true);
    const [row] = await h.db.select().from(deliveries).where(eq(deliveries.openMark, mark));
    expect(row).toMatchObject({ conversion: 'purchase', sourceKind: 'auto', capped: true });
    expect(row!.openedAt).not.toBeNull();
    // The conversion goes to one delivery of the request: the newest sent one.
    const converted = (await h.db.select().from(deliveries).where(eq(deliveries.type, 'shop.cart_reminder'))).filter((r) => r.convertedAt !== null);
    expect(converted).toHaveLength(1);
    expect(await h.notify.convert('u1', 'purchase')).toBe(true);
    expect(await h.notify.convert('u1', 'purchase')).toBe(false);
    const rates = await h.notify.rates({ from: new Date(0), to: new Date(Date.now() + 60_000) });
    expect(rates.find((r) => r.type === 'shop.cart_reminder')).toEqual({
      type: 'shop.cart_reminder',
      sent: 2,
      opened: 1,
      convertible: 2,
      converted: 2,
      openRate: 0.5,
      conversionRate: 1,
    });
  });

  it('gives an automatic type the unsubscribe link when the secret is set', async () => {
    const h = await setup({ unsubscribe: { secret: 'x'.repeat(32), baseUrl: 'https://app.example.com' } });
    await h.notify.notify(reminder, { cartId: 'c1' }, [atNoon('u1')]);
    await h.pump();
    const [item] = await h.notify.inbox.list('u1');
    const link = String(item!.data?.unsubscribe);
    expect(link.startsWith('https://app.example.com/v1/unsubscribe/')).toBe(true);
    expect(h.notify.unsubscribeUrl('u1', null, 'billing.invoice_paid')).toBeUndefined();
  });

  it('prunes old sent rows and old read inbox rows and keeps the rest', async () => {
    const h = await setup({ retention: { deliveryDays: 30, inboxReadDays: 7 } });
    const old = new Date('2026-01-01T00:00:00Z');
    const now = new Date('2026-03-01T00:00:00Z');
    const base = { source: 'request:x', type: 'billing.invoice_paid', userId: 'u1', channel: 'telegram', address: '1', locale: 'en', payload: {}, availableAt: old, createdAt: old };
    await h.db.insert(deliveries).values([
      { ...base, address: 'a', state: 'sent' },
      { ...base, address: 'b', state: 'pending' },
      { ...base, address: 'c', state: 'sent', createdAt: now },
    ]);
    await h.db.insert(inbox).values([
      { userId: 'u1', type: 'billing.invoice_paid', body: 'old read', createdAt: old, readAt: old },
      { userId: 'u1', type: 'billing.invoice_paid', body: 'old unread', createdAt: old },
    ]);
    expect(await h.notify.prune(now)).toEqual({ deliveries: 1, inbox: 1, digestItems: 0 });
    expect((await h.db.select().from(deliveries)).map((r) => r.address).sort()).toEqual(['b', 'c']);
    expect((await h.notify.inbox.list('u1')).map((i) => i.body)).toEqual(['old unread']);
  });
});
