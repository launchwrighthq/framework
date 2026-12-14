// One fact per hook, also under two replicas: on the test Postgres, two pools write the same fact
// and evaluate the same goal at once, and exactly one row of each stands.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { facts, goals, partnersTables } from '../../../src/schema.mts';
import { type FactHook, FactService } from '../../../src/services/facts.mts';
import { FRAMEWORK_FACT_KINDS } from '../../../src/services/facts-kinds.mts';
import { type GoalGuard, GoalService } from '../../../src/services/goals.mts';
import { FRAMEWORK_GOAL_CONDITIONS } from '../../../src/services/goals-conditions.mts';
import { GoalEvaluator } from '../../../src/services/goals-evaluator.mts';
import { type ContentTarget, type FactKind, type GoalCondition, partnersRegistry } from '../../../src/services/registries.mts';

const TENANT = DEFAULT_TENANT_ID;
const worker = await committedDb({ tables: [...partnersTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

/** The services of one replica: its own pool, the same registries as every replica. */
async function replica() {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  const kinds = partnersRegistry<FactKind>('fact_kind');
  for (const k of FRAMEWORK_FACT_KINDS) kinds.register(k);
  const conditions = partnersRegistry<GoalCondition>('goal_condition');
  for (const c of FRAMEWORK_GOAL_CONDITIONS) conditions.register(c);
  const factService = new FactService(db, { kinds, hooks: partnersRegistry<FactHook>('fact_hook') });
  const audit = { record: async () => undefined } as unknown as AuditLog;
  const goalService = new GoalService(db, { conditions, guards: partnersRegistry<GoalGuard>('goal_guard'), audit: () => audit });
  const evaluator = new GoalEvaluator(db, { goals: goalService, facts: factService, conditions, targets: partnersRegistry<ContentTarget>('content_target') });
  return { db, facts: factService, evaluator };
}

describe('FactService.record under two replicas', () => {
  it('keeps one fact when two replicas write it at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const fact = { tenantId: TENANT, partnerId: randomUUID(), userId: randomUUID(), kind: 'user.paid', subject: 'pay-1' };
    const out = await Promise.all([a.facts.record(fact), b.facts.record(fact), a.facts.record({ ...fact, kind: 'user.paid_first' }), b.facts.record({ ...fact, kind: 'user.paid_first' })]);
    expect(out.filter((row) => row !== null)).toHaveLength(2);
    expect(await worker.db.select().from(facts).where(eq(facts.partnerId, fact.partnerId))).toHaveLength(2);
  });

  it('keeps one click when two replicas see one click id', async () => {
    const [a, b] = [await replica(), await replica()];
    const partnerId = randomUUID();
    const click = { tenantId: TENANT, partnerId, kind: 'link.clicked', subject: 'k:ad-1' };
    await Promise.all([a.facts.record({ ...click, userId: null }), b.facts.record({ ...click, userId: randomUUID() })]);
    expect(await worker.db.select().from(facts).where(eq(facts.partnerId, partnerId))).toHaveLength(1);
  });
});

describe('GoalEvaluator.evaluate under two replicas', () => {
  it('writes one goal fact when two replicas meet the goal at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const subject = { tenantId: TENANT, partnerId: randomUUID(), userId: randomUUID(), linkId: null };
    await worker.db.insert(goals).values({ tenantId: TENANT, partnerId: subject.partnerId, number: 1, name: 'Paid', condition: { kind: 'paid', params: {} }, createdBy: 'seed' });
    await a.facts.record({ ...subject, kind: 'user.paid_first' });
    const met = await Promise.all([a.db.transaction((tx) => a.evaluator.evaluate(tx, subject)), b.db.transaction((tx) => b.evaluator.evaluate(tx, subject))]);
    expect(met.flat()).toEqual([1]);
    expect(await worker.db.select().from(facts).where(and(eq(facts.partnerId, subject.partnerId), eq(facts.kind, 'goal.1')))).toHaveLength(1);
  });
});
