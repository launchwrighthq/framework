import type { Db } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import type { Severity } from '../drivers/alerts/contract.mts';
import { alertLog } from '../schema.mts';

/** The last delivery of one alert key and the raises held back since then. */
export interface AlertRecord {
  /** Epoch milliseconds of the last delivery. */
  at: number;
  severity: Severity;
  held: number;
}

/** What a step of update() gives: the record to keep (undefined forgets the key) and a result. */
export interface AlertStep<T> {
  next: AlertRecord | undefined;
  result: T;
}

/**
 * The repeat state of the alert relay. update() reads the record of a key, runs `step` and
 * writes its `next`, as one unit per key: no other update of the key runs between the read and
 * the write, in this process or in another one that shares the store.
 */
export interface AlertStore {
  update<T>(key: string, step: (prev: AlertRecord | undefined) => AlertStep<T>): Promise<T>;
}

/** The store in process memory. A restart forgets it, and each replica has its own. */
export class MemoryAlertStore implements AlertStore {
  private readonly records = new Map<string, AlertRecord>();

  async update<T>(key: string, step: (prev: AlertRecord | undefined) => AlertStep<T>): Promise<T> {
    const { next, result } = step(this.records.get(key));
    if (next === undefined) this.records.delete(key);
    else this.records.set(key, next);
    return result;
  }
}

/**
 * The store in table `ops_alert_log`, shared by every process on the database. update() runs in
 * one transaction: it inserts an empty row when the key has none, locks the row with
 * `SELECT ... FOR UPDATE`, and writes the next record.
 */
export class DbAlertStore implements AlertStore {
  constructor(private readonly db: Db) {}

  async update<T>(key: string, step: (prev: AlertRecord | undefined) => AlertStep<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.insert(alertLog).values({ key }).onConflictDoNothing({ target: alertLog.key });
      const [row] = await tx.select().from(alertLog).where(eq(alertLog.key, key)).for('update');
      const prev: AlertRecord | undefined =
        row?.deliveredAt != null && row.severity != null ? { at: row.deliveredAt.getTime(), severity: row.severity as Severity, held: row.held } : undefined;
      const { next, result } = step(prev);
      await tx
        .update(alertLog)
        .set(next === undefined ? { severity: null, deliveredAt: null, held: 0 } : { severity: next.severity, deliveredAt: new Date(next.at), held: next.held })
        .where(eq(alertLog.key, key));
      return result;
    });
  }
}
