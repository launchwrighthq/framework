// A payment service on PGlite with the fake driver, for the service tests that need one world.
import type { Db } from '@launchwrighthq/db';
import { createContainer, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import { fakeClock } from '@launchwrighthq/testing';
import { asc } from 'drizzle-orm';
import { expect } from 'vitest';
import { EntitlementService, FakePaymentDriver, type FakeWebhookBody, type PaymentDeps, PaymentManager, PaymentService, type PaymentServiceConfig, type Subject } from '../../src/index.mts';

export const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
export const USER: Subject = { tenantId: TENANT, type: 'user', id: 'u1' };

export interface ServiceWorld {
  db: Db;
  fake: FakePaymentDriver;
  entitlements: EntitlementService;
  service: PaymentService;
  clock: ReturnType<typeof fakeClock>;
  /** The log lines of the service, in write order. `msg` is the event name. */
  lines: Array<Record<string, unknown>>;
}

/** The service on `db` with a fake driver of `driverCfg` and the service config `cfg`. */
export function makeService(db: Db, driverCfg: Record<string, unknown> = {}, cfg: Partial<PaymentServiceConfig> = {}, deps: Partial<Pick<PaymentDeps, 'fee'>> = {}): ServiceWorld {
  const clock = fakeClock('2026-11-13T10:00:00Z');
  const fake = new FakePaymentDriver(driverCfg, { clock });
  const manager = new PaymentManager({ default: 'fake', drivers: { fake: driverCfg } }, createContainer());
  manager.extend('fake', () => fake);
  const entitlements = new EntitlementService({ db, clock });
  const rbac = { can: async () => true } as unknown as RbacService;
  const lines: Array<Record<string, unknown>> = [];
  const log = jsonLogger({ clock, write: (line) => void lines.push(JSON.parse(line) as Record<string, unknown>) });
  const service = new PaymentService(
    { db, drivers: manager, entitlements, rbac, clock, log, ...deps },
    { reconcile: { maxAgeMs: 3_600_000, batch: 100 }, orderTtlMs: 3_600_000, ...cfg },
  );
  return { db, fake, entitlements, service, clock, lines };
}

/** Signs `body` as the fake provider and passes it to the webhook path of the service. */
export function deliver(world: ServiceWorld, body: FakeWebhookBody) {
  const signed = world.fake.sign(body);
  return world.service.handleWebhook('fake', signed.raw, signed.headers);
}

/** The outbox rows in write order. */
export async function outbox(db: Db): Promise<Array<{ name: string; payload: any }>> {
  return db.select({ name: outboxEvents.name, payload: outboxEvents.payload }).from(outboxEvents).orderBy(asc(outboxEvents.occurredAt));
}

/** The LaunchwrightError of a rejected promise. */
export async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

export const ADMIN: Actor = { userId: 'admin', tenantId: TENANT };
