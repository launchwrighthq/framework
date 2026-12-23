// The one path that writes delivery rows and their `notify.deliver` jobs. Routing, the campaign
// pages and the digest sweep write through `writeDelivery`, and a reschedule adds its job through
// `dispatch`.
import { randomBytes } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import type { DispatchItem, QueueDriver, QueueManager } from '@launchwrighthq/queue';
import { deliverJob } from '../jobs/deliver.job.mts';
import { deliveries, type SourceKind } from '../schema.mts';

/** One delivery row to write. */
export interface DeliveryDraft {
  tenantId: string | null;
  source: string;
  type: string;
  userId: string;
  channel: string;
  address: string;
  locale: string;
  payload: unknown;
  availableAt: Date;
  createdAt: Date;
  dedupKey?: string | null;
  sourceKind?: SourceKind;
  capped?: boolean;
  campaignId?: string | null;
  /** True: the row gets an open mark for its tracked links. */
  tracked?: boolean;
  conversion?: string | null;
  /** The id that the conversion is about: `conversion.subject` of the definition. */
  conversionSubject?: string | null;
}

/** A row that `writeDelivery` added. A draft that hit the unique index of source, user, channel and address is not here. */
export interface WrittenDelivery {
  id: string;
  tenantId: string | null;
  userId: string;
  channel: string;
  address: string;
  availableAt: Date;
}

/** The row of a `notify.deliver` job: its id, job number, send time and tenant. */
export interface DeliveryJob {
  id: string;
  seq: number;
  availableAt: Date;
  tenantId: string | null;
}

/** Rows per insert statement: 1,000 rows of 18 columns stay under the 65,535 parameters of Postgres. */
const CHUNK = 1000;

/** `rows` in slices of at most 1,000, one slice per insert statement. */
export function insertChunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
}

/** A new open mark: `n` and 24 hex characters. */
function newMark(): string {
  return `n${randomBytes(12).toString('hex')}`;
}

export class DeliveryWriter {
  constructor(
    private readonly queue: () => QueueManager,
    private readonly clock: () => Clock,
  ) {}

  /**
   * Inserts the rows in `tx` with one statement per 1,000 rows and adds the job of each new row. A
   * row that exists already is skipped, so a second run of one request or page writes nothing twice.
   */
  async writeDelivery(tx: Db, drafts: readonly DeliveryDraft[], now: Date): Promise<WrittenDelivery[]> {
    const written: WrittenDelivery[] = [];
    for (const chunk of insertChunks(drafts)) {
      const rows = await tx
        .insert(deliveries)
        .values(chunk.map(({ tracked, ...d }) => ({ ...d, openMark: tracked === true ? newMark() : null })))
        .onConflictDoNothing()
        .returning({
          id: deliveries.id,
          tenantId: deliveries.tenantId,
          userId: deliveries.userId,
          channel: deliveries.channel,
          address: deliveries.address,
          availableAt: deliveries.availableAt,
        });
      written.push(...rows);
    }
    for (const row of written) await this.dispatch(tx, row.id, 0, row.availableAt, row.tenantId, now);
    return written;
  }

  /**
   * Adds the `notify.deliver` job of a row in `tx`. `now` may be a time that a caller passed in, so
   * the job waits `at - now` from the app clock. A wait longer than the driver allows (SQS: 15
   * minutes) is cut: the job then finds the row not due and adds the next job.
   */
  async dispatch(tx: Db, deliveryId: string, seq: number, at: Date, tenantId: string | null, now: Date): Promise<void> {
    const { payload, ...opts } = this.deliverItem(this.queue().driver(), { id: deliveryId, seq, availableAt: at, tenantId }, now);
    await this.queue().dispatch(deliverJob, payload, { ...opts, tx });
  }

  /** Adds the jobs of `rows` in `tx` with one bulk dispatch, with the times of `dispatch`. */
  async dispatchMany(tx: Db, rows: readonly DeliveryJob[], now: Date): Promise<void> {
    if (rows.length === 0) return;
    const queue = this.queue();
    const driver = queue.driver();
    await queue.dispatchMany(
      deliverJob,
      rows.map((row) => this.deliverItem(driver, row, now)),
      { tx },
    );
  }

  private deliverItem(driver: QueueDriver, row: DeliveryJob, now: Date): DispatchItem<{ deliveryId: string; seq: number }> {
    const clockNow = this.clock().now();
    const at = row.availableAt.getTime();
    let runAt = at > now.getTime() ? at - now.getTime() + clockNow : undefined;
    if (runAt !== undefined && driver.maxDelayMs !== undefined) runAt = Math.min(runAt, clockNow + driver.maxDelayMs);
    const dedupe = driver.supports('dedupe') || driver.supports('exactlyOnceWindow');
    return {
      payload: { deliveryId: row.id, seq: row.seq },
      tenantId: row.tenantId,
      ...(runAt !== undefined && runAt > clockNow ? { runAt: new Date(runAt) } : {}),
      ...(dedupe ? { dedupeKey: `notify.deliver:${row.id}:${row.seq}` } : {}),
    };
  }
}
