import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { claims, rewards } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { postgres, services, TENANT } from '../../support/postgres.mts';
import { rewardServices } from '../../support/rewards-pg.mts';

const pg = await postgres();

/** Ends when a connection of the worker database waits for a lock. */
async function lockWait(): Promise<void> {
  for (;;) {
    const out = (await pg.admin.execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)) as unknown as { rows: Array<{ n: number }> };
    if ((out.rows[0]?.n ?? 0) > 0) return;
  }
}

/** Runs `first` in an open transaction and commits it after `second` ended or waits for a lock of it. */
async function overlap<T>(first: (tx: Db) => Promise<unknown>, second: (db: Db) => Promise<T>): Promise<T> {
  const [a, b] = [await pg.pool(), await pg.pool()];
  let running: Promise<T> | undefined;
  await a.transaction(async (tx) => {
    await first(tx);
    running = second(b);
    await Promise.race([running, lockWait()]);
  });
  return running as Promise<T>;
}

const live = (sourceId: string) =>
  pg.admin
    .select()
    .from(rewards)
    .where(and(eq(rewards.sourceId, sourceId), isNull(rewards.cancelledAt)));
const accrue = (db: Db, sourceUserId: string, sourceId: string, tx?: Db) =>
  rewardServices(db).rewards.accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId, bases: [{ kind: 'money', amount: 10_000 }] }, tx === undefined ? {} : { tx });

describe('RewardService on two replicas', () => {
  it('writes no live reward for a payment whose refund commits during the accrual', async () => {
    const [, payer] = (await insertChain(pg.admin, 2)) as [string, string];
    const sourceId = randomUUID();
    await overlap(
      (tx) => rewardServices(pg.admin).rewards.cancelSource(TENANT, 'payment', sourceId, { tx }),
      (db) => accrue(db, payer, sourceId),
    );
    expect(await live(sourceId)).toEqual([]);
  });

  it('cancels the rewards of an accrual that commits during the refund', async () => {
    const [, payer] = (await insertChain(pg.admin, 2)) as [string, string];
    const sourceId = randomUUID();
    await overlap(
      (tx) => accrue(pg.admin, payer, sourceId, tx),
      (db) => rewardServices(db).rewards.cancelSource(TENANT, 'payment', sourceId),
    );
    expect(await live(sourceId)).toEqual([]);
  });

  it('writes no reward through a claim whose rejection commits during the accrual', async () => {
    const [, middle, payer] = (await insertChain(pg.admin, 3)) as [string, string, string];
    const [claim] = await pg.admin.select().from(claims).where(eq(claims.inviteeId, middle));
    const sourceId = randomUUID();
    await overlap(
      (tx) => services(pg.admin).claims.reject(TENANT, claim?.id ?? '', { actorId: 'op-1', reason: 'Spam' }, { tx }),
      (db) => accrue(db, payer, sourceId),
    );
    expect((await live(sourceId)).map((r) => r.earnerId)).toEqual([middle]);
  });
});

describe('ClaimService.claim during a merge', () => {
  it('names the kept account when the link moves to it at the same time', async () => {
    const [from, into, inviteeId] = [randomUUID(), randomUUID(), randomUUID()];
    const { token } = await services(pg.admin).links.getOrCreate(TENANT, from);
    const out = await overlap(
      (tx) => services(pg.admin).links.moveOwner(TENANT, from, into, { tx }),
      (db) => services(db).claims.claim({ tenantId: TENANT, inviteeId, isNewUser: true, referral: { token } }),
    );
    expect(out.claim?.inviterId).toBe(into);
  });
});
