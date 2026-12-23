// A goal write beside a user who meets the goal, on the test Postgres: the evaluator and the goal
// service take the partner row before the goal row, so neither waits for the other in a circle.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import type { Actor } from '@launchwrighthq/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { goals, partners, type PartnerRow, partnersTables } from '../../../src/schema.mts';
import { type FactHook, FactService } from '../../../src/services/facts.mts';
import { FRAMEWORK_FACT_KINDS } from '../../../src/services/facts-kinds.mts';
import { type GoalGuard, GoalService } from '../../../src/services/goals.mts';
import { FRAMEWORK_GOAL_CONDITIONS } from '../../../src/services/goals-conditions.mts';
import { GoalEvaluator } from '../../../src/services/goals-evaluator.mts';
import { type ContentTarget, type FactKind, type GoalCondition, partnersRegistry } from '../../../src/services/registries.mts';

const TENANT = DEFAULT_TENANT_ID;
const ACTOR: Actor = { userId: 'member-1', tenantId: TENANT };
const worker = await committedDb({ tables: [...partnersTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

/** The goal services over a pool of their own. `onGoal` runs in the transaction of each goal fact. */
async function replica(onGoal: (tx: Db, partnerId: string) => Promise<void> = async () => undefined) {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  const kinds = partnersRegistry<FactKind>('fact_kind');
  for (const k of FRAMEWORK_FACT_KINDS) kinds.register(k);
  const conditions = partnersRegistry<GoalCondition>('goal_condition');
  for (const c of FRAMEWORK_GOAL_CONDITIONS) conditions.register(c);
  const hooks = partnersRegistry<FactHook>('fact_hook');
  hooks.register({
    name: 'earn',
    async recorded(tx, fact) {
      if (fact.kind === 'goal.1') await onGoal(tx, fact.partnerId);
    },
  });
  const facts = new FactService(db, { kinds, hooks });
  const audit = { record: async () => undefined } as unknown as AuditLog;
  const service = new GoalService(db, { conditions, guards: partnersRegistry<GoalGuard>('goal_guard'), audit: () => audit });
  const evaluator = new GoalEvaluator(db, { goals: service, facts, conditions, targets: partnersRegistry<ContentTarget>('content_target') });
  return { db, facts, service, evaluator };
}

/** Resolves when a session of the test database waits for a lock. */
async function blocked(): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await worker.db.select({ n: sql<number>`(select count(*)::int from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock')` }).from(sql`(select 1) as one`);
    if (Number(row?.n ?? 0) === 0) throw new Error('no session waits for a lock');
  });
}

async function partnerWithGoal(): Promise<PartnerRow> {
  const [partner] = await worker.db.insert(partners).values({ tenantId: TENANT, ownerId: randomUUID(), slug: `p-${randomUUID().slice(0, 8)}`, name: 'Acme', createdBy: 'seed' }).returning();
  const row = partner as PartnerRow;
  await worker.db.insert(goals).values({ tenantId: TENANT, partnerId: row.id, number: 1, name: 'Paid', condition: { kind: 'paid', params: {} }, createdBy: 'seed' });
  return row;
}

const WRITES: ReadonlyArray<[string, (s: GoalService, p: PartnerRow) => Promise<unknown>]> = [
  ['removal', (s, p) => s.remove(p, 1, ACTOR)],
  ['rename', (s, p) => s.update(p, 1, { name: 'First payment' }, ACTOR)],
];

describe('a goal write while a user meets the goal', () => {
  it.each(WRITES)('lets the %s and the goal fact both commit', async (_name, write) => {
    const partner = await partnerWithGoal();
    const writer = await replica();
    const writes: Array<Promise<unknown>> = [];
    const meeter = await replica(async (tx, partnerId) => {
      writes.push(write(writer.service, partner));
      await blocked();
      await tx.select({ id: partners.id }).from(partners).where(eq(partners.id, partnerId)).for('share');
    });
    const subject = { tenantId: TENANT, partnerId: partner.id, userId: randomUUID(), linkId: null };
    await meeter.facts.record({ ...subject, kind: 'user.paid_first' });
    const met = await Promise.allSettled([meeter.db.transaction((tx) => meeter.evaluator.evaluate(tx, subject))]);
    const written = await Promise.allSettled(writes);
    expect([...met, ...written].map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });
});
