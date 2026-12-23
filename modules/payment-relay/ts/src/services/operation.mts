import type { Db } from '@launchwrighthq/db';
import { randomUUID } from 'node:crypto';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { relayOperations as ops } from '../schema.mts';
import { digest, refuse, requireItem, type Runtime } from './common.mts';

export interface Operation<T> {
  connection: string;
  kind: string;
  source: string;
  input: unknown;
  send: (id: string) => Promise<T>;
  recover?: (id: string) => Promise<T | null>;
}
export function operationKey(rt: Runtime, connection: string, kind: string, source: string) {
  return digest(rt.cfg.installation, rt.cfg.environment, connection, kind, source);
}

export async function planOperation(rt: Runtime, tx: Db, op: Pick<Operation<unknown>, 'connection' | 'kind' | 'source' | 'input'>) {
  const { connection, kind, source } = op;
  const id = operationKey(rt, connection, kind, source);
  await tx
    .insert(ops)
    .values({ id, connection, kind, source, claim: randomUUID(), lease: rt.clock.date(), digest: digest(op.input), state: 'ready' })
    .onConflictDoNothing();
}

export async function perform<T>(rt: Runtime, op: Operation<T>): Promise<T> {
  const { connection, kind, source } = op;
  const id = operationKey(rt, connection, kind, source);
  const claim = randomUUID(),
    now = rt.clock.date(),
    lease = new Date(+now + 60_000);
  const fingerprint = digest(op.input);
  const record = await rt.db.transaction(async (tx) => {
    await tx.insert(ops).values({ id, connection, kind, source, claim, lease, digest: fingerprint, state: 'running' }).onConflictDoNothing();
    const row = requireItem((await tx.select().from(ops).where(eq(ops.id, id)).for('update'))[0]);
    if (!safeEqual(row.digest, fingerprint)) refuse('operation_conflict');
    if (row.state === 'failed') refuse('operation_failed', 422);
    if (row.state === 'done' || row.claim === claim) return row;
    if (row.lease > now) refuse('operation_pending', 503);
    if (!op.recover && row.state !== 'retry' && row.state !== 'ready') refuse('operation_review');
    await tx.update(ops).set({ claim, lease, state: 'running' }).where(eq(ops.id, id));
    return row;
  });
  if (record.state === 'done') return record.result as T;
  const mine = and(eq(ops.id, id), eq(ops.claim, claim), eq(ops.state, 'running'));
  const resuming = record.claim !== claim && record.state !== 'retry' && record.state !== 'ready';
  try {
    const result = resuming ? await op.recover?.(id) : await op.send(id);
    if (result == null) refuse('operation_review');
    const saved = await rt.db.update(ops).set({ state: 'done', result }).where(mine).returning({ id: ops.id });
    if (!saved.length) refuse('operation_lost', 503);
    return result;
  } catch (cause) {
    const limited = !resuming && cause instanceof LaunchwrightError && cause.context.status === 429;
    await rt.db
      .update(ops)
      .set({ state: limited ? 'retry' : 'review', lease: limited ? lease : now })
      .where(mine);
    throw cause;
  }
}
