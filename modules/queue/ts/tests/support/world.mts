// A queue on PGlite with a fake clock, and workers over it, for the effect, lease and control tests.
import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { and, eq } from 'drizzle-orm';
import { type AnyJobDef, type EffectQuota, effects, jobs, PostgresQueueDriver, QueueWorker, type WorkerOptions } from '../../src/index.mts';
import { createQueueTestDb } from '../../src/testing/index.mts';

export interface QueueWorld {
  db: Db;
  clock: FakeClock;
  driver: PostgresQueueDriver;
  /** The JSON log lines of every worker. */
  lines: Array<Record<string, unknown>>;
  /** A worker with a heartbeat that never fires unless `heartbeatMs` is given. */
  worker(defs: AnyJobDef[], opts?: Partial<WorkerOptions> & { quota?: EffectQuota; resultMaxBytes?: number }): QueueWorker;
  job(id: string): Promise<typeof jobs.$inferSelect | undefined>;
  effect(name: string, key: string): Promise<typeof effects.$inferSelect | undefined>;
}

/** A job kind that no other test uses. */
export function uniqueKind(): string {
  return `test.k${randomUUID().replaceAll('-', '').slice(0, 10)}`;
}

/** A promise with its resolve function, to hold a call open until the test lets it go. */
export function gate<T = void>(): { promise: Promise<T>; open(value: T): void } {
  let open: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

export async function queueWorld(): Promise<QueueWorld> {
  const db = await createQueueTestDb();
  const clock = fakeClock();
  const driver = new PostgresQueueDriver(db, 'postgres', undefined, clock);
  const lines: Array<Record<string, unknown>> = [];
  const log = jsonLogger({ write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) });
  return {
    db,
    clock,
    driver,
    lines,
    worker(defs, opts = {}) {
      const { quota, resultMaxBytes, ...rest } = opts;
      return new QueueWorker(
        { driver, jobs: () => new Map(defs.map((d) => [d.kind, d])), container: createContainer(), log, backoff: { baseMs: 1, maxMs: 1 }, quota, resultMaxBytes },
        { concurrency: 4, heartbeatMs: 3_600_000, leaseMs: 5_000, ...rest },
      );
    },
    async job(id) {
      const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
      return row;
    },
    async effect(name, key) {
      const [row] = await db.select().from(effects).where(and(eq(effects.name, name), eq(effects.key, key)));
      return row;
    },
  };
}
