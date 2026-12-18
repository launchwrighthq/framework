// The console endpoints of `notify` (`notifyConsole`), through the test console.
import { bootConsoleTest, type ConsoleTest, json, OWNER_USER, SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { provider, z } from '@launchwrighthq/kernel';
import { queueProvider, queueTables } from '@launchwrighthq/queue';
import { RBAC } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { type DefinitionView, type DeliveryView, type InboxItemView, notifyConsole, type PreferenceCellView, type PreferencesView } from '../../../src/console/index.mts';
import { defineNotification, deliveries, inbox, NOTIFY, notifyProvider, notifyTables, preferences } from '../../../src/index.mts';

const paid = defineNotification({
  type: 'billing.invoice_paid',
  schema: z.object({ invoiceId: z.string() }),
  channels: { 'in-app': (p) => ({ text: p.invoiceId }), log: (p) => ({ text: p.invoiceId }) },
  defaults: { log: 'daily' },
  digestible: true,
  dedupSubject: (p) => p.invoiceId,
});

const billing = provider({
  name: 'billing',
  requires: ['notify'],
  register(app) {
    app.get(NOTIFY).register(paid);
  },
});

const READER = 'u-reader';
const SENDER = 'u-sender';
const PLAIN = 'u-plain';
const TARGET = 'u-target';
const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

async function boot(): Promise<ConsoleTest> {
  t = await bootConsoleTest({
    providers: [queueProvider, notifyProvider, billing],
    tables: [...queueTables, ...notifyTables],
    extensions: [notifyConsole],
    config: {
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      notify: { digest: { enabled: false } },
    },
  });
  await t.grant(READER, ['notify.read']);
  await t.grant(SENDER, ['notify.read', 'notify.send']);
  await t.grant(PLAIN, ['console.enter']);
  await t.grant(TARGET, []);
  return t;
}

const delivery = (n: number, tenantId: string, state: 'pending' | 'sent' | 'failed') => ({
  tenantId,
  source: `request:${n}`,
  type: 'billing.invoice_paid',
  userId: TARGET,
  channel: 'in-app',
  address: TARGET,
  locale: 'en',
  payload: {},
  state,
  availableAt: at(n),
  createdAt: at(n),
});

/** Gives `userId` a new global role with no leaf. `tenantId` also assigns it in that tenant; `globally: false` assigns it there only. */
async function grantGlobal(userId: string, opts: { tenantId?: string; globally?: boolean } = {}): Promise<void> {
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `global-${userId}`, label: `Global ${userId}` });
  if (opts.globally !== false) await rbac.assign(SYSTEM, userId, role.id);
  if (opts.tenantId !== undefined) await rbac.assign(SYSTEM, userId, role.id, opts.tenantId);
}

const cellOf = async (res: Response) => ((await res.json()) as PreferencesView).cells.find((c) => c.type === paid.type && c.channel === 'log')?.mode;

async function auditRows(): Promise<Array<{ action: string; entity: string; entity_id: string; actor_id: string }>> {
  const res = await t.app.get(DB).execute(sql`select action, entity, entity_id, actor_id from audit_log where tenant_id = ${T1} order by at`);
  return (res as unknown as { rows: Array<{ action: string; entity: string; entity_id: string; actor_id: string }> }).rows;
}

describe('notifyConsole', () => {
  it('mounts each route under /v1/console', async () => {
    await boot();
    const table = t.routes.routes.map((r) => [r.id, r.method, r.path]);
    expect(table).toEqual(
      expect.arrayContaining([
        ['console.notify.definitions.list', 'GET', '/v1/console/notifications/definitions'],
        ['console.notify.preferences.get', 'GET', '/v1/console/notifications/preferences'],
        ['console.notify.preferences.put', 'PUT', '/v1/console/notifications/preferences'],
        ['console.notify.inbox.list', 'GET', '/v1/console/notifications/inbox'],
        ['console.notify.inbox.read', 'POST', '/v1/console/notifications/inbox/:id/read'],
        ['console.notify.deliveries.list', 'GET', '/v1/console/notifications/deliveries'],
        ['console.notify.figures', 'GET', '/v1/console/notifications/figures'],
      ]),
    );
  });

  it('gates each endpoint by its leaf', async () => {
    await boot();
    const reads = [
      '/v1/console/notifications/definitions',
      `/v1/console/notifications/preferences?userId=${TARGET}`,
      `/v1/console/notifications/inbox?userId=${TARGET}`,
      '/v1/console/notifications/deliveries',
    ];
    const statuses: Array<[string, number, number]> = [];
    for (const path of reads) statuses.push([path, (await t.call(READER, path)).status, (await t.call(PLAIN, path)).status]);
    expect(statuses).toEqual(reads.map((path) => [path, 200, 403]));
    expect((await t.call(null, '/v1/console/notifications/definitions')).status).toBe(401);
    const put = json('PUT', { userId: TARGET, type: paid.type, channel: 'log', mode: 'off' });
    expect((await t.call(READER, '/v1/console/notifications/preferences', put)).status).toBe(403);
    expect((await t.call(SENDER, '/v1/console/notifications/preferences', put)).status).toBe(200);
    const id = '0190f0f0-0000-7000-8000-0000000000aa';
    expect((await t.call(READER, `/v1/console/notifications/inbox/${id}/read`, json('POST', { userId: TARGET }))).status).toBe(403);
  });

  it('lists the catalog with channels and defaults', async () => {
    await boot();
    const defs = (await (await t.call(READER, '/v1/console/notifications/definitions')).json()) as DefinitionView[];
    expect(defs).toEqual([
      {
        type: 'billing.invoice_paid',
        channels: [
          { channel: 'in-app', defaultMode: 'instant' },
          { channel: 'log', defaultMode: 'daily' },
        ],
        digestible: true,
        urgent: false,
        permission: null,
        dedupe: true,
      },
    ]);
  });

  it('pages the deliveries of the actor tenant with a state filter', async () => {
    await boot();
    await t.app
      .get(DB)
      .insert(deliveries)
      .values([delivery(1, T1, 'sent'), delivery(2, T1, 'failed'), delivery(3, T2, 'sent')]);
    const page = (await (await t.call(READER, '/v1/console/notifications/deliveries')).json()) as { rows: DeliveryView[]; total: number };
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.state)).toEqual(['failed', 'sent']);
    expect(page.rows[0]).not.toHaveProperty('address');
    const failed = (await (await t.call(READER, '/v1/console/notifications/deliveries?state=failed&pageSize=1')).json()) as { rows: DeliveryView[]; total: number };
    expect(failed).toMatchObject({ total: 1, rows: [{ state: 'failed', userId: TARGET }] });
  });

  it('counts the deliveries of the actor tenant in the last 30 days and in the 30 days before', async () => {
    await boot();
    const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
    const row = (n: number, tenantId: string, state: 'sent' | 'failed', d: number, opened = false) => ({ ...delivery(n, tenantId, state), createdAt: daysAgo(d), openedAt: opened ? daysAgo(d) : null });
    await t.app
      .get(DB)
      .insert(deliveries)
      .values([row(1, T1, 'sent', 2, true), row(2, T1, 'sent', 10), row(3, T1, 'failed', 3), row(4, T1, 'sent', 40, true), row(5, T1, 'failed', 45), row(6, T1, 'failed', 50), row(7, T1, 'sent', 70), row(8, T2, 'sent', 1)]);
    const res = await t.call(READER, '/v1/console/notifications/figures');
    expect(await res.json()).toEqual({ days: 30, current: { sent: 2, opened: 1, converted: 0, failed: 1 }, prior: { sent: 1, opened: 1, converted: 0, failed: 2 } });
    expect((await t.call(PLAIN, '/v1/console/notifications/figures')).status).toBe(403);
  });

  it('reads and changes the preferences of a member of the tenant, with an audit row', async () => {
    await boot();
    const before = (await (await t.call(READER, `/v1/console/notifications/preferences?userId=${TARGET}`)).json()) as PreferencesView;
    expect(before.cells).toContainEqual({ type: paid.type, channel: 'log', mode: 'daily', defaultMode: 'daily', custom: false });
    const res = await t.call(SENDER, '/v1/console/notifications/preferences', json('PUT', { userId: TARGET, type: paid.type, channel: 'log', mode: 'off' }));
    expect((await res.json()) as PreferenceCellView).toEqual({ type: paid.type, channel: 'log', mode: 'off', defaultMode: 'daily', custom: true });
    expect(await t.app.get(NOTIFY).preferences.matrix(TARGET, T1)).toContainEqual({ type: paid.type, channel: 'log', mode: 'off', defaultMode: 'daily', custom: true });
    expect(await auditRows()).toContainEqual({ action: 'notify.preference.set', entity: 'notify.preference', entity_id: `${TARGET}:${paid.type}:log`, actor_id: SENDER });

    const reset = await t.call(SENDER, '/v1/console/notifications/preferences', json('PUT', { userId: TARGET, type: paid.type, channel: 'log', mode: 'default' }));
    expect(await reset.json()).toMatchObject({ mode: 'daily', custom: false });
  });

  it('refuses a channel the type does not have and a user outside the tenant', async () => {
    await boot();
    const bad = await t.call(SENDER, '/v1/console/notifications/preferences', json('PUT', { userId: TARGET, type: paid.type, channel: 'sms', mode: 'off' }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'notify.preference.channel' } });
    const unknown = await t.call(SENDER, '/v1/console/notifications/preferences', json('PUT', { userId: TARGET, type: 'billing.nothing', channel: 'log', mode: 'off' }));
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ error: { code: 'notify.type.unknown' } });
    await t.grant('u-other-tenant', [], T2);
    const stranger = await t.call(READER, '/v1/console/notifications/preferences?userId=u-other-tenant');
    expect(stranger.status).toBe(404);
    expect(await stranger.json()).toMatchObject({ error: { code: 'notify.user.not-found' } });
  });

  it('refuses a user with roles only in another tenant or only global ones, reads nothing and writes no audit row', async () => {
    await boot();
    await t.grant('u-t2', [], T2);
    await grantGlobal('u-global');
    for (const user of ['u-t2', 'u-global']) {
      const read = await t.call(SENDER, `/v1/console/notifications/preferences?userId=${user}`);
      expect({ user, status: read.status }).toEqual({ user, status: 404 });
      expect(await read.json()).toMatchObject({ error: { code: 'notify.user.not-found' } });
      for (const mode of ['off', 'default']) {
        const put = await t.call(SENDER, '/v1/console/notifications/preferences', json('PUT', { userId: user, type: paid.type, channel: 'log', mode }));
        expect(put.status, `${user} ${mode}`).toBe(404);
        expect(await put.json()).toMatchObject({ error: { code: 'notify.user.not-found' } });
      }
    }
    expect(await t.app.get(DB).select().from(preferences)).toEqual([]);
    const all = await t.app.get(DB).execute(sql`select action from audit_log where action = 'notify.preference.set'`);
    expect((all as unknown as { rows: unknown[] }).rows).toEqual([]);
  });

  it('counts a global role assigned in the tenant, and lets only a global operator reach a user with global roles only', async () => {
    await boot();
    await grantGlobal('u-in-t1', { tenantId: T1, globally: false });
    await grantGlobal('u-both-ways', { tenantId: T1 });
    await grantGlobal('u-global');
    expect((await t.call(READER, '/v1/console/notifications/preferences?userId=u-in-t1')).status).toBe(200);
    expect((await t.call(READER, '/v1/console/notifications/preferences?userId=u-both-ways')).status).toBe(200);
    expect((await t.call(READER, '/v1/console/notifications/preferences?userId=u-global')).status).toBe(404);

    const put = json('PUT', { userId: 'u-global', type: paid.type, channel: 'log', mode: 'off' });
    expect((await t.call(SENDER, '/v1/console/notifications/preferences', put)).status).toBe(404);
    expect((await t.call(OWNER_USER, '/v1/console/notifications/preferences', put)).status).toBe(200);
    expect(await cellOf(await t.call(OWNER_USER, '/v1/console/notifications/preferences?userId=u-global'))).toBe('off');
    expect(await cellOf(await t.call({ userId: OWNER_USER, tenantId: T2 }, '/v1/console/notifications/preferences?userId=u-global'))).toBe('daily');
  });

  it('keeps separate preferences per tenant for a user in both tenants', async () => {
    await boot();
    const BOTH = 'u-both';
    const SENDER2 = { userId: 'u-sender-t2', tenantId: T2 };
    await t.grant(BOTH, [], T1);
    await t.grant(BOTH, [], T2);
    await t.grant(SENDER2.userId, ['notify.read', 'notify.send'], T2);
    const put = (mode: string) => json('PUT', { userId: BOTH, type: paid.type, channel: 'log', mode });
    expect((await t.call(SENDER, '/v1/console/notifications/preferences', put('off'))).status).toBe(200);
    expect((await t.call(SENDER2, '/v1/console/notifications/preferences', put('hourly'))).status).toBe(200);

    expect(await cellOf(await t.call(SENDER, `/v1/console/notifications/preferences?userId=${BOTH}`))).toBe('off');
    expect(await cellOf(await t.call(SENDER2, `/v1/console/notifications/preferences?userId=${BOTH}`))).toBe('hourly');
    const prefs = t.app.get(NOTIFY).preferences;
    expect((await prefs.matrix(BOTH, T1)).find((c) => c.channel === 'log')?.mode).toBe('off');
    expect((await prefs.matrix(BOTH, T2)).find((c) => c.channel === 'log')?.mode).toBe('hourly');

    expect((await t.call(SENDER, '/v1/console/notifications/preferences', put('default'))).status).toBe(200);
    expect((await prefs.matrix(BOTH, T1)).find((c) => c.channel === 'log')?.mode).toBe('daily');
    expect((await prefs.matrix(BOTH, T2)).find((c) => c.channel === 'log')?.mode).toBe('hourly');
  });

  it('pages the inbox of a user in the actor tenant and marks one item read', async () => {
    await boot();
    const [mine, other] = await t.app
      .get(DB)
      .insert(inbox)
      .values([
        { tenantId: T1, userId: TARGET, type: paid.type, body: 'mine', createdAt: at(1) },
        { tenantId: T2, userId: TARGET, type: paid.type, body: 'other', createdAt: at(2) },
      ])
      .returning();
    const page = (await (await t.call(READER, `/v1/console/notifications/inbox?userId=${TARGET}`)).json()) as { rows: InboxItemView[]; total: number };
    expect(page).toMatchObject({ total: 1, rows: [{ body: 'mine', readAt: null }] });

    const read = await t.call(SENDER, `/v1/console/notifications/inbox/${mine!.id}/read`, json('POST', { userId: TARGET }));
    expect(read.status).toBe(200);
    expect(((await read.json()) as InboxItemView).readAt).not.toBeNull();
    expect(await t.app.get(NOTIFY).inbox.unreadCount(TARGET)).toBe(1);
    expect(await auditRows()).toContainEqual({ action: 'notify.inbox.read', entity: 'notify.inbox', entity_id: mine!.id, actor_id: SENDER });
    const unread = (await (await t.call(READER, `/v1/console/notifications/inbox?userId=${TARGET}&unread=true`)).json()) as { total: number };
    expect(unread.total).toBe(0);

    const foreign = await t.call(SENDER, `/v1/console/notifications/inbox/${other!.id}/read`, json('POST', { userId: TARGET }));
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toMatchObject({ error: { code: 'notify.inbox.not-found' } });
  });
});
