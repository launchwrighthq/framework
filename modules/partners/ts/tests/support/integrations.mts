// A world of integrations on PGlite: the services of integrations, postbacks, deliveries and tags
// over a fake transport, the fake pixel drivers, a recording queue and audit log, and a fake clock.
// Facts run the delivery hook and goals run the integration guard, as in the app.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import type { Actor } from '@launchwrighthq/kernel';
import { fakeClock, type FakeClock } from '@launchwrighthq/kernel/testing';
import { referralsTables } from '@launchwrighthq/referrals';
import { SealedBox } from '@launchwrighthq/secrets';
import { FakePixel } from '../../src/drivers/pixel/fake.mts';
import { goals, links, type PartnerRow, partners, partnersTables } from '../../src/schema.mts';
import { DeliveryService } from '../../src/services/deliveries.mts';
import { type FactHook, FactService } from '../../src/services/facts.mts';
import { FRAMEWORK_FACT_KINDS } from '../../src/services/facts-kinds.mts';
import { type GoalGuard, GoalService, withheldGoals } from '../../src/services/goals.mts';
import { FRAMEWORK_GOAL_CONDITIONS } from '../../src/services/goals-conditions.mts';
import { IntegrationService } from '../../src/services/integrations.mts';
import type { DeliveryJob, DeliveryQueue, PostbackSend, PostbackTransport, SendOutcome } from '../../src/services/integrations-tokens.mts';
import { pixelTypes } from '../../src/services/pixels.mts';
import { PostbackService } from '../../src/services/postbacks.mts';
import { type FactKind, type GoalCondition, partnersRegistry } from '../../src/services/registries.mts';
import { TagService } from '../../src/services/tags.mts';

export const TENANT = DEFAULT_TENANT_ID;
export const ACTOR: Actor = { userId: 'member-1', tenantId: TENANT, via: 'session' };

/** A transport that records each send and answers from a script; a host `private.example` is refused. */
export class FakeTransport implements PostbackTransport {
  readonly sends: PostbackSend[] = [];
  private readonly script: Array<SendOutcome | Error> = [];

  answer(...outcomes: Array<Partial<SendOutcome> & Pick<SendOutcome, 'kind'>>): this {
    for (const o of outcomes) this.script.push({ status: o.kind === 'delivered' ? 200 : null, durationMs: 3, ...o });
    return this;
  }

  /** Throws `error` from the next `times` sends. */
  fail(error: Error, times = 1): this {
    for (let n = 0; n < times; n++) this.script.push(error);
    return this;
  }

  check(url: string): Promise<void> {
    if (new URL(url).hostname === 'private.example') return Promise.reject(Object.assign(new Error('private host'), { status: 400, code: 'partners.postback.host' }));
    return Promise.resolve();
  }

  send(req: PostbackSend): Promise<SendOutcome> {
    this.sends.push(req);
    const next = this.script.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next ?? { kind: 'delivered', status: 200, durationMs: 3, response: { headers: { 'content-type': 'text/plain' }, body: 'ok' } });
  }
}

/** A queue that keeps each job. */
export class RecordingQueue implements DeliveryQueue {
  readonly jobs: DeliveryJob[] = [];
  enqueue(jobs: readonly DeliveryJob[]): Promise<void> {
    this.jobs.push(...jobs);
    return Promise.resolve();
  }
}

export const tables = [...referralsTables, ...partnersTables];

export interface World {
  db: Db;
  clock: FakeClock;
  audits: Array<Record<string, unknown>>;
  transport: FakeTransport;
  queue: RecordingQueue;
  pixels: { meta: FakePixel; tiktok: FakePixel; googleAds: FakePixel; ga4: FakePixel };
  tags: TagService;
  integrations: IntegrationService;
  postbacks: PostbackService;
  deliveries: DeliveryService;
  facts: FactService;
  goals: GoalService;
}

/** The services of one replica on `db`. Two replicas on one database share nothing else. */
export function services(db: Db, clock: FakeClock, opts: { transport?: FakeTransport; queue?: RecordingQueue; pageAddress?: (linkId: string) => Promise<string | null> } = {}): World {
  const audits: Array<Record<string, unknown>> = [];
  const audit = { record: (e: Record<string, unknown>) => Promise.resolve(audits.push(e)) } as unknown as AuditLog;
  const transport = opts.transport ?? new FakeTransport();
  const queue = opts.queue ?? new RecordingQueue();
  const pixels = { meta: new FakePixel({ name: 'meta', field: 'fbEvent' }), tiktok: new FakePixel({ name: 'tiktok', field: 'ttEvent' }), googleAds: new FakePixel({ name: 'ads', field: 'actionId' }), ga4: new FakePixel({ name: 'ga4', field: 'gaEvent' }) };
  const box = new SealedBox({ key: Buffer.alloc(32, 7) });
  const kinds = partnersRegistry<FactKind>('fact_kind');
  for (const k of FRAMEWORK_FACT_KINDS) kinds.register(k);
  const tags = new TagService(db, { audit: () => audit });
  const types = () => pixelTypes(pixels);
  const integrations = new IntegrationService(db, { kinds, pixels: types, box: () => box, tags, audit: () => audit, clock });
  const postbacks = new PostbackService(db, { integrations, transport: () => transport, audit: () => audit, clock });
  const random = (): number => 0.5;
  const deliveries = new DeliveryService(db, { integrations, transport: () => transport, pixels: types, credentialOf: (row) => integrations.credentialOf(row), withheldGoals: (on, partner) => withheldGoals(goalService, on, partner), queue: () => queue, random, audit: () => audit, clock, ...(opts.pageAddress !== undefined ? { pageAddress: opts.pageAddress } : {}) });
  const hooks = partnersRegistry<FactHook>('fact_hook');
  hooks.register(deliveries.factHook());
  const facts = new FactService(db, { kinds, hooks });
  const conditions = partnersRegistry<GoalCondition>('goal_condition');
  for (const c of FRAMEWORK_GOAL_CONDITIONS) conditions.register(c);
  const guards = partnersRegistry<GoalGuard>('goal_guard');
  guards.register(integrations.goalGuard());
  const goalService = new GoalService(db, { conditions, guards, audit: () => audit, clock });
  return { db, clock, audits, transport, queue, pixels, tags, integrations, postbacks, deliveries, facts, goals: goalService };
}

/** A fresh database and the services of one replica on it. */
export async function world(): Promise<World> {
  return services(await snapshotDb({ tables }), fakeClock('2026-12-14T10:00:00Z'));
}

/** A partner row with its switches; payments on unless told otherwise. */
export async function insertPartner(db: Db, overrides: Partial<typeof partners.$inferInsert> = {}): Promise<PartnerRow> {
  const id = randomUUID();
  const [row] = await db
    .insert(partners)
    .values({ id, tenantId: TENANT, slug: `p-${id.slice(0, 8)}`, name: 'Podcasts Partner', ownerId: randomUUID(), createdBy: 'seed', paymentsVisible: true, ...overrides })
    .returning();
  if (row === undefined) throw new Error('insertPartner: no row');
  return row;
}

/** A link of the partner; the code counts from 1. */
export async function insertLink(db: Db, partner: PartnerRow, code = 1): Promise<string> {
  const [row] = await db.insert(links).values({ tenantId: TENANT, partnerId: partner.id, code, name: `Link ${code}`, token: `tok-${randomUUID()}`, createdBy: 'seed' }).returning({ id: links.id });
  if (row === undefined) throw new Error('insertLink: no row');
  return row.id;
}

/** A live goal of the partner, on payments unless told otherwise. */
export async function insertGoal(db: Db, partner: PartnerRow, number: number, kind = 'paid'): Promise<string> {
  const [row] = await db
    .insert(goals)
    .values({ tenantId: TENANT, partnerId: partner.id, number, name: `Goal ${number}`, condition: { kind, params: {} }, createdBy: 'seed' })
    .returning({ id: goals.id });
  if (row === undefined) throw new Error('insertGoal: no row');
  return row.id;
}
