// The mail outbox. A caller writes a row in its own transaction. The job `mail.outbox` claims due
// rows with `SKIP LOCKED`, runs the `build(row)` hook of the row's kind at send time, and sends. A
// failed send waits for the next step of the backoff (1, 5, 15 and 60 minutes, then the last step
// again) until `maxAttempts`, then the row is `failed`. The console sends a row again.
import { type Db, deleteInChunks, paged, uuidv7, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, errorCode, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, count, desc, eq, inArray, isNull, lt, lte, or, type SQL, sql } from 'drizzle-orm';
import type { MailMessage, SendResult } from '../drivers/transport/contract.mts';
import { mailOutbox, type OutboxState } from '../schema.mts';
import type { TemplateMessage } from './manager.mts';
import { type QueuePeer, requireQueue } from './peers.mts';

export type OutboxRow = typeof mailOutbox.$inferSelect;

/** Makes the message of a row at send time. A `LaunchwrightError` with `context.retryable: false` fails the row at once. */
export type OutboxBuild = (row: OutboxRow) => MailMessage | TemplateMessage | Promise<MailMessage | TemplateMessage>;

export interface OutboxSettings {
  /** The wait after each failed send. After the end of the list, the last wait repeats. */
  backoffMs: readonly number[];
  /** The failed send that is final. Default: one more than the length of `backoffMs`. */
  maxAttempts?: number;
  /** A claimed row returns to the queue after this time, for a worker that died. */
  leaseMs: number;
  /** The most rows of one run. */
  batch: number;
  /** `purge` deletes the `sent` and `failed` rows last changed more than this many days ago. */
  retentionDays: number;
}

export interface EnqueueOptions {
  /** The recipient, for the console list. */
  recipient: string;
  tenantId?: string | null;
  /** The user that the mail goes to. Set it on a mail without a tenant, so the erasure of another user with the address keeps it. */
  userId?: string | null;
  /** A second enqueue with the same key adds no row and gives null. */
  dedupeKey?: string;
  /** The caller's transaction: the mail exists only when it commits. */
  tx?: Db;
  /** The earliest send time. Default now. */
  at?: Date;
}

/** What one run did. */
export interface OutboxRun {
  sent: number;
  retried: number;
  failed: number;
}

/** Which rows a reader sees: the rows of `tenantId`, and with `system` also the rows without a tenant. */
export interface OutboxScope {
  tenantId: string;
  system?: boolean;
}

function scoped(scope: OutboxScope | undefined): SQL | undefined {
  if (scope === undefined) return undefined;
  return scope.system ? or(eq(mailOutbox.tenantId, scope.tenantId), isNull(mailOutbox.tenantId)) : eq(mailOutbox.tenantId, scope.tenantId);
}

const DAY = 86_400_000;

/** The error codes that no retry can fix. */
const FINAL = new Set(['mail.message.invalid', 'mail.capability.missing', 'mail.recipient.suppressed', 'mail.template.unknown', 'mail.outbox.kind.unknown']);

/** True when a retry can fix the error: no answer, 429, 5xx, or an error that is not a `LaunchwrightError`. */
export function retryable(err: unknown): boolean {
  if (!(err instanceof LaunchwrightError)) return true;
  if (FINAL.has(err.code)) return false;
  return err.context.retryable !== false;
}

/** The code of an error with the provider code of its context, such as `mail.send.rejected:550`. */
function lastErrorOf(err: unknown): string {
  const provider = err instanceof LaunchwrightError && typeof err.context.code === 'string' ? `:${err.context.code}` : '';
  return `${errorCode(err)}${provider}`;
}

/**
 * The step backoff of the `queue` module, so mail and payments read one rule for the end of the
 * list. The outbox runs as job `mail.outbox`, so a send needs the optional peer `queue`.
 */
async function queueBackoff(): Promise<QueuePeer['stepBackoffMs']> {
  const queue = await requireQueue('The mail outbox needs the queue module for its retry backoff');
  return queue.stepBackoffMs;
}

/** The idempotency key of one send generation of a row. */
function outboxKey(row: OutboxRow): string {
  return `mail-outbox-${row.id}-${row.generation}`;
}

/** The outbox rows and their senders. */
export class MailOutbox {
  private readonly builders = new Map<string, OutboxBuild>();

  constructor(
    private readonly db: () => Db,
    /**
     * Sends one message. `idempotencyKey` is the key of the row and its resend generation: every
     * automatic retry passes the same key, so a transport with the `idempotency` capability sends a
     * retry after a late delivery once. A resend gives a new key, so the provider sends again.
     */
    private readonly send: (message: MailMessage | TemplateMessage, idempotencyKey: string) => Promise<SendResult>,
    readonly settings: OutboxSettings,
    private readonly clock: Clock,
  ) {}

  /** Adds the build hook of a kind. A second hook of one kind throws `mail.outbox.kind.exists`. */
  define(kind: string, build: OutboxBuild): this {
    if (this.builders.has(kind)) {
      throw new LaunchwrightError('mail.outbox.kind.exists', `Mail outbox kind "${kind}" has a build hook already.`, { context: { kind } });
    }
    this.builders.set(kind, build);
    return this;
  }

  /**
   * Writes a pending row of `kind`. Throws `mail.outbox.kind.unknown` for a kind without a build
   * hook. Gives the row id, or null when a row with the same `dedupeKey` exists.
   */
  async enqueue(kind: string, payload: Record<string, unknown>, opts: EnqueueOptions): Promise<string | null> {
    if (!this.builders.has(kind)) {
      throw new LaunchwrightError('mail.outbox.kind.unknown', `Mail outbox kind "${kind}" has no build hook. Call outbox.define first.`, { context: { kind } });
    }
    const [row] = await (opts.tx ?? this.db())
      .insert(mailOutbox)
      .values({
        id: uuidv7(),
        tenantId: opts.tenantId ?? null,
        userId: opts.userId ?? null,
        kind,
        payload,
        recipient: opts.recipient,
        dedupeKey: opts.dedupeKey ?? null,
        availableAt: opts.at ?? this.clock.date(),
      })
      .onConflictDoNothing()
      .returning({ id: mailOutbox.id });
    return row?.id ?? null;
  }

  /**
   * Claims up to `limit` due rows (`SKIP LOCKED`, so two workers never take one row) and sends
   * each one. The claim moves `available_at` by `leaseMs`, so the row of a worker that died
   * returns later.
   */
  async runDue(now = this.clock.date(), limit = this.settings.batch): Promise<OutboxRun> {
    const lease = new Date(now.getTime() + this.settings.leaseMs);
    const claimed = await this.db().transaction(async (tx) => {
      const due = await tx
        .select({ id: mailOutbox.id })
        .from(mailOutbox)
        .where(and(eq(mailOutbox.state, 'pending'), lte(mailOutbox.availableAt, now)))
        .orderBy(mailOutbox.availableAt, mailOutbox.id)
        .limit(limit)
        .for('update', { skipLocked: true });
      if (due.length === 0) return [];
      return tx
        .update(mailOutbox)
        .set({ availableAt: lease })
        .where(inArray(mailOutbox.id, due.map((d) => d.id)))
        .returning();
    });
    const run: OutboxRun = { sent: 0, retried: 0, failed: 0 };
    if (claimed.length === 0) return run;
    const backoff = await queueBackoff();
    for (const row of claimed) run[await this.sendRow(row, now, backoff)] += 1;
    return run;
  }

  private async sendRow(row: OutboxRow, now: Date, backoff: QueuePeer['stepBackoffMs']): Promise<keyof OutboxRun> {
    try {
      const build = this.builders.get(row.kind);
      if (!build) throw new LaunchwrightError('mail.outbox.kind.unknown', `Mail outbox kind "${row.kind}" has no build hook.`, { context: { kind: row.kind } });
      const result = await this.send(await build(row), outboxKey(row));
      await this.db()
        .update(mailOutbox)
        .set({ state: 'sent', sentAt: now, messageId: result.messageId, driver: result.driver, lastError: null })
        .where(and(eq(mailOutbox.id, row.id), eq(mailOutbox.state, 'pending')));
      return 'sent';
    } catch (err) {
      const attempts = row.attempts + 1;
      const { backoffMs, maxAttempts = backoffMs.length + 1 } = this.settings;
      const wait = backoff(attempts, backoffMs);
      const final = !retryable(err) || attempts >= maxAttempts;
      await this.db()
        .update(mailOutbox)
        .set(final ? { state: 'failed', attempts, lastError: lastErrorOf(err) } : { attempts, lastError: lastErrorOf(err), availableAt: new Date(now.getTime() + wait) })
        .where(and(eq(mailOutbox.id, row.id), eq(mailOutbox.state, 'pending')));
      return final ? 'failed' : 'retried';
    }
  }

  /**
   * Puts a row back to `pending` with no failed sends, due now, in a new generation: the console
   * "send again". Gives the row, or undefined for an unknown id or a row outside `scope`.
   */
  async resend(id: string, opts: { scope?: OutboxScope; now?: Date } & WriteOptions = {}): Promise<OutboxRow | undefined> {
    if (opts.tx) return withTx(this, opts.tx).resend(id, { ...opts, tx: undefined });
    const [row] = await this.db()
      .update(mailOutbox)
      .set({ state: 'pending', attempts: 0, generation: sql`${mailOutbox.generation} + 1`, lastError: null, availableAt: opts.now ?? this.clock.date() })
      .where(and(eq(mailOutbox.id, id), scoped(opts.scope)))
      .returning();
    return row;
  }

  /**
   * Deletes the `sent` and `failed` rows last changed `retentionDays` or more before `now`, 1,000
   * rows per statement. A `pending` row stays until it is sent or fails. Gives the count.
   */
  async purge(now = this.clock.date()): Promise<number> {
    const before = new Date(now.getTime() - this.settings.retentionDays * DAY);
    return deleteInChunks(this.db(), mailOutbox, mailOutbox.id, and(inArray(mailOutbox.state, ['sent', 'failed']), lt(mailOutbox.updatedAt, before)));
  }

  /** One row, or undefined for an unknown id or a row outside `scope`. */
  async get(id: string, scope?: OutboxScope): Promise<OutboxRow | undefined> {
    const [row] = await this.db()
      .select()
      .from(mailOutbox)
      .where(and(eq(mailOutbox.id, id), scoped(scope)));
    return row;
  }

  /** One page of rows, newest first. `pageSize` is 1 to 200, default 25: another value throws `db.page.invalid`. */
  async list(opts: { state?: OutboxState; kind?: string; scope?: OutboxScope; page?: number; pageSize?: number } = {}): Promise<{ rows: OutboxRow[]; total: number }> {
    const where = and(opts.state ? eq(mailOutbox.state, opts.state) : undefined, opts.kind ? eq(mailOutbox.kind, opts.kind) : undefined, scoped(opts.scope));
    const rows = await paged(this.db().select().from(mailOutbox).where(where).orderBy(desc(mailOutbox.createdAt), desc(mailOutbox.id)), opts);
    const [n] = await this.db().select({ n: count() }).from(mailOutbox).where(where);
    return { rows, total: Number(n?.n ?? 0) };
  }
}
