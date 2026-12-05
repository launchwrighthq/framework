// Routing reads every recipient of a request at once: the notify statements of one request do
// not grow with its recipients, also with a permission and with the time zones of the account
// module. Each delivery row still adds one job through the queue.
import { type Db, sql } from '@launchwrighthq/db';
import { type Actor, type App, z } from '@launchwrighthq/kernel';
import { QUEUE, type QueueManager } from '@launchwrighthq/queue';
import { definePermissions, RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, NOTIFY_ACCOUNTS, type NotifyAccounts, type NotifyService } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { notifyApp } from '../../support/notify-app.mts';
import { recordStatements, type StatementLog } from '../../support/statements.mts';

const paid = defineNotification({
  type: 'billing.invoice_paid',
  schema: z.object({ invoiceId: z.string() }),
  channels: { telegram: (p) => ({ text: `Invoice ${p.invoiceId}` }), 'in-app': (p) => ({ text: `Invoice ${p.invoiceId}` }) },
  defaults: { telegram: 'instant', 'in-app': 'instant' },
  digestible: false,
  dedupSubject: (p) => p.invoiceId,
});

const reminder = defineNotification({
  type: 'shop.cart_reminder',
  schema: z.object({ cartId: z.string() }),
  channels: { telegram: (p) => ({ text: `Cart ${p.cartId}` }) },
  defaults: { telegram: 'instant' },
  digestible: false,
  dedupSubject: (p) => p.cartId,
  source: 'auto',
});

const statement = defineNotification({
  type: 'billing.statement_ready',
  schema: z.object({ statementId: z.string() }),
  channels: { telegram: (p) => ({ text: `Statement ${p.statementId}` }) },
  defaults: { telegram: 'instant' },
  digestible: false,
  dedupSubject: (p) => p.statementId,
  permission: 'billing.read',
});

const SYSTEM: Actor = { userId: 'system', tenantId: '00000000-0000-0000-0000-000000000000', via: 'system' };

/**
 * An account module that runs one statement on each call, as `auth` does: a read per recipient
 * would add statements.
 */
function accountsOn(db: Db): NotifyAccounts {
  return {
    timezoneOf: async () => (await db.execute(sql`select 'Europe/Berlin' as zone`), 'Europe/Berlin'),
    timezonesOf: async (_tenantId, userIds) => (await db.execute(sql`select 'Europe/Berlin' as zone`), new Map(userIds.map((id) => [id, 'Europe/Berlin']))),
    devices: async () => [],
    visitorOf: async () => undefined,
  };
}

/** Users `u1` to `u<n>`, each with one telegram chat. */
const users = (n: number): string[] => Array.from({ length: n }, (_, i) => `u${i + 1}`);

interface Harness {
  db: Db;
  notify: NotifyService;
  log: StatementLog;
  /** The jobs that the queue got. */
  jobs: number;
}

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(): Promise<Harness> {
  const resolver = new FakeRecipientResolver(users(50).map((userId, i) => ({ userId, addresses: { telegram: [String(1000 + i)] } })));
  const { app, db, notify } = await notifyApp({ types: [paid, reminder, statement], resolver, permissions: [definePermissions('billing', ['read'])] });
  current = app;
  app.instance(NOTIFY_ACCOUNTS, accountsOn(db));
  // Every user holds the leaf of `statement` through one role.
  const rbac = app.get(RBAC);
  const reader = await rbac.createRole(SYSTEM, { slug: 'billing-reader', label: 'Billing reader' });
  await rbac.grant(SYSTEM, reader.id, ['billing.read']);
  for (const userId of users(50)) await rbac.assign(SYSTEM, userId, reader.id);
  const log = recordStatements(db);
  const harness: Harness = { db, notify, log, jobs: 0 };
  // The queue runs its own statements per job; the test counts the jobs apart from notify.
  const queue = app.get(QUEUE);
  const counted = new Proxy(queue, {
    get(target, key, receiver) {
      if (key !== 'dispatch') return Reflect.get(target, key, receiver) as unknown;
      return (...args: Parameters<QueueManager['dispatch']>) => {
        harness.jobs += 1;
        return log.outside(() => target.dispatch(...args));
      };
    },
  });
  app.instance(QUEUE, counted);
  return harness;
}

let request = 0;

/**
 * Routes one request of `type` to `userIds` and gives the notify statements it ran. With `zones`
 * false the recipients carry no time zone, so routing reads them from the account module.
 */
async function route(h: Harness, type: string, payload: unknown, userIds: string[], zones = true): Promise<{ statements: number; queued: number }> {
  request += 1;
  const requestId = `00000000-0000-7000-8000-${String(request).padStart(12, '0')}`;
  const before = h.log.statements.length;
  const recipients = userIds.map((userId) => (zones ? { userId, timezone: 'UTC' } : { userId }));
  const result = await h.notify.route({ requestId, type, payload, recipients }, null, new Date('2026-11-13T12:00:00.000Z'));
  return { statements: h.log.statements.length - before, queued: result.queued };
}

describe('NotifyService.route', () => {
  it('routes 50 recipients with the notify statements of 5 recipients', async () => {
    const h = await setup();
    const few = await route(h, paid.type, { invoiceId: 'a' }, users(5));
    const many = await route(h, paid.type, { invoiceId: 'b' }, users(50));
    expect(many.queued).toBe(2 * 50);
    expect(many.statements).toBe(few.statements);
  });

  it('plans 50 recipients of an automatic type with the statements of 5 recipients', async () => {
    const h = await setup();
    const few = await route(h, reminder.type, { cartId: 'a' }, users(5));
    const many = await route(h, reminder.type, { cartId: 'b' }, users(50));
    expect(many.queued).toBe(50);
    expect(many.statements).toBe(few.statements);
  });

  it('checks the permission of 50 recipients with the statements of 5 recipients', async () => {
    const h = await setup();
    const few = await route(h, statement.type, { statementId: 'a' }, users(5));
    const many = await route(h, statement.type, { statementId: 'b' }, users(50));
    expect(many.queued).toBe(50);
    expect(many.statements).toBe(few.statements);
  });

  it('reads the time zones of 50 recipients from the account module with the statements of 5 recipients', async () => {
    const h = await setup();
    const few = await route(h, reminder.type, { cartId: 'a' }, users(5), false);
    const many = await route(h, reminder.type, { cartId: 'b' }, users(50), false);
    expect(many.queued).toBe(50);
    expect(many.statements).toBe(few.statements);
  });

  it('adds one deliver job per delivery row', async () => {
    const h = await setup();
    const routed = await route(h, paid.type, { invoiceId: 'a' }, users(50));
    expect(h.jobs).toBe(routed.queued);
  });
});
