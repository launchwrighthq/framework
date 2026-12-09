// The show records of the modals. The raise and the close travel apart, so either may land
// first: each writes what it knows and fills the row that the other made.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, count, desc, eq, gte, inArray, isNull, lt, type SQL, sql } from 'drizzle-orm';
import { MODAL_OUTCOMES, type ModalEventRequest, type ModalOutcome, type ModalSurface } from '../core/services/wire.mts';
import { modalsEvents } from '../schema.mts';

/** Who saw the modal: a user, or a visitor before sign-in. Never both. */
export type ModalSubject = { userId: string } | { visitorId: string };

/**
 * Checks the signed proof of an A/B group. `abtests` binds it under `MODALS_PROOF_CHECK`. Without a
 * check, the server keeps no group: a client cannot write a group it did not get.
 */
export type ProofCheck = (q: { tenantId: string; abtest: string; subjectId: string; variant: string; proof: string }) => boolean | Promise<boolean>;

/** Sends one event to `analytics`. The provider sets it when `analytics` is installed. */
export type ModalTracker = (name: 'modal.shown' | 'modal.closed', props: Record<string, string>, actor: { tenantId: string; userId: string }) => Promise<unknown>;

/** `from` inclusive, `to` exclusive. A null `from` is all time. */
export interface ShownSpan {
  from: Date | null;
  to: Date;
}

/** One row of the "All modals" table: the shows of one modal and the count of each outcome. */
export interface ModalTotals {
  modal: string;
  shown: number;
  primary: number;
  secondary: number;
  close: number;
  left: number;
  replaced: number;
  /** Shows with no outcome: still open, or gone with their component. */
  none: number;
}

/** One show of one user. */
export interface UserModal {
  showId: string;
  at: Date;
  modal: string;
  abtest: string | null;
  variant: string | null;
  outcome: ModalOutcome | null;
  surface: ModalSurface;
  closedAt: Date | null;
}

export interface ModalEventsOptions {
  /** `modals.ids`: the order of the "All modals" table, with zero rows. */
  ids?: readonly string[];
  clock?: Clock;
  /** Read on each `shown` event, so a check bound after this service still counts. */
  proofCheck?: () => ProofCheck | undefined;
  tracker?: ModalTracker;
}

const subjectColumns = (s: ModalSubject): { userId: string; visitorId: null } | { userId: null; visitorId: string } =>
  'userId' in s ? { userId: s.userId, visitorId: null } : { userId: null, visitorId: s.visitorId };

const subjectIs = (s: ModalSubject): SQL => ('userId' in s ? eq(modalsEvents.userId, s.userId) : eq(modalsEvents.visitorId, s.visitorId)) as SQL;

const subjectIdOf = (s: ModalSubject): string => ('userId' in s ? s.userId : s.visitorId);

/**
 * Moves the rows of user `from` to user `into` (a merge of two accounts). Safe to run twice: a
 * second run finds no row of `from`. Gives the count of moved rows.
 */
export async function foldModalEvents(tx: Db, tenantId: string, from: string, into: string): Promise<number> {
  const moved = await tx
    .update(modalsEvents)
    .set({ userId: into })
    .where(and(eq(modalsEvents.tenantId, tenantId), eq(modalsEvents.userId, from)))
    .returning({ id: modalsEvents.id });
  return moved.length;
}

/** Moves the rows of a visitor to the user who signed in. Gives the count of moved rows. */
export async function adoptVisitorModalEvents(tx: Db, tenantId: string, visitorId: string, userId: string): Promise<number> {
  const moved = await tx
    .update(modalsEvents)
    .set({ userId, visitorId: null })
    .where(and(eq(modalsEvents.tenantId, tenantId), eq(modalsEvents.visitorId, visitorId)))
    .returning({ id: modalsEvents.id });
  return moved.length;
}

/** The show records: writes from the record route and reads for the console. */
export class ModalEvents {
  private tracker: ModalTracker | undefined;

  constructor(
    protected readonly db: Db,
    protected readonly opts: ModalEventsOptions = {},
  ) {
    this.tracker = opts.tracker;
  }

  /** Sends the next records to `analytics` as well. */
  useTracker(tracker: ModalTracker | undefined): void {
    this.tracker = tracker;
  }

  protected now(): Date {
    return (this.opts.clock ?? systemClock).date();
  }

  /** The group of the show: kept only when the proof check passes. */
  private async groupOf(tenantId: string, subject: ModalSubject, req: ModalEventRequest): Promise<string | null> {
    const check = this.opts.proofCheck?.();
    if (check === undefined || req.abtest === undefined || req.variant === undefined || req.proof === undefined) return null;
    const ok = await check({ tenantId, abtest: req.abtest, subjectId: subjectIdOf(subject), variant: req.variant, proof: req.proof });
    return ok ? req.variant : null;
  }

  /**
   * Opens the row of a raise, or fills the row that its close opened. A second `shown` of one show,
   * and a show id of another subject, change nothing. Gives true when this call wrote the raise.
   */
  async recordShown(tenantId: string, subject: ModalSubject, req: ModalEventRequest, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).recordShown(tenantId, subject, req);
    const variant = await this.groupOf(tenantId, subject, req);
    const now = this.now();
    const unseen = and(eq(modalsEvents.tenantId, tenantId), subjectIs(subject), eq(modalsEvents.shownSeen, false));
    const written = await this.db
      .insert(modalsEvents)
      .values({
        tenantId,
        showId: req.showId,
        ...subjectColumns(subject),
        modal: req.modal,
        abtest: req.abtest ?? null,
        variant,
        subjectRef: req.subjectRef ?? null,
        surface: req.surface,
        shownSeen: true,
        shownAt: now,
      })
      .onConflictDoUpdate({
        target: modalsEvents.showId,
        set: {
          abtest: sql`excluded.abtest`,
          variant: sql`excluded.variant`,
          subjectRef: sql`excluded.subject_ref`,
          shownSeen: true,
          shownAt: sql`least(${modalsEvents.shownAt}, excluded.shown_at)`,
        },
        ...(unseen === undefined ? {} : { setWhere: unseen }),
      })
      .returning({ id: modalsEvents.id });
    if (written.length === 0) return false;
    await this.tracker?.('modal.shown', { modal: req.modal, surface: req.surface, ...(variant !== null ? { variant } : {}) }, { tenantId, userId: subjectIdOf(subject) });
    return true;
  }

  /**
   * Fills the close of a show once. A close that beat its raise opens the row, and the raise fills
   * the rest. Gives true when this call wrote the close, false for a resent one.
   */
  async recordClosed(tenantId: string, subject: ModalSubject, req: ModalEventRequest, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).recordClosed(tenantId, subject, req);
    const now = this.now();
    const closed = { outcome: req.outcome ?? null, face: req.face ?? null, closedAt: now };
    const open = and(eq(modalsEvents.tenantId, tenantId), subjectIs(subject), isNull(modalsEvents.closedAt));
    const written = await this.db
      .insert(modalsEvents)
      .values({ tenantId, showId: req.showId, ...subjectColumns(subject), modal: req.modal, surface: req.surface, shownAt: now, ...closed })
      .onConflictDoUpdate({
        target: modalsEvents.showId,
        set: closed,
        ...(open === undefined ? {} : { setWhere: open }),
      })
      .returning({ variant: modalsEvents.variant });
    const row = written[0];
    if (row === undefined) return false;
    const props = { modal: req.modal, surface: req.surface, outcome: req.outcome ?? 'none', ...(req.face !== undefined ? { face: req.face } : {}), ...(row.variant !== null ? { variant: row.variant } : {}) };
    await this.tracker?.('modal.closed', props, { tenantId, userId: subjectIdOf(subject) });
    return true;
  }

  /** Each modal over the span with its outcome counts: the ids of `modals.ids` first (zero rows too), then the others by name. */
  async totals(tenantId: string, span: ShownSpan): Promise<ModalTotals[]> {
    const outcome = (word: ModalOutcome) => sql<number>`count(*) filter (where ${modalsEvents.outcome} = ${word})`.mapWith(Number);
    const rows = await this.db
      .select({
        modal: modalsEvents.modal,
        shown: count().mapWith(Number),
        primary: outcome('primary'),
        secondary: outcome('secondary'),
        close: outcome('close'),
        left: outcome('left'),
        replaced: outcome('replaced'),
        none: sql<number>`count(*) filter (where ${modalsEvents.outcome} is null)`.mapWith(Number),
      })
      .from(modalsEvents)
      .where(and(eq(modalsEvents.tenantId, tenantId), span.from === null ? undefined : gte(modalsEvents.shownAt, span.from), lt(modalsEvents.shownAt, span.to)))
      .groupBy(modalsEvents.modal);
    const byModal = new Map(rows.map((r) => [r.modal, r]));
    const known = this.opts.ids ?? [];
    const others = rows.map((r) => r.modal).filter((m) => !known.includes(m)).sort();
    const zero = (modal: string): ModalTotals => ({ modal, shown: 0, primary: 0, secondary: 0, close: 0, left: 0, replaced: 0, none: 0 });
    return [...known, ...others].map((modal) => ({ ...zero(modal), ...byModal.get(modal) }));
  }

  /** The last `limit` shows of one user, newest first. */
  async ofUser(tenantId: string, userId: string, limit = 20): Promise<UserModal[]> {
    const rows = await this.db
      .select()
      .from(modalsEvents)
      .where(and(eq(modalsEvents.tenantId, tenantId), eq(modalsEvents.userId, userId)))
      .orderBy(desc(modalsEvents.shownAt), desc(modalsEvents.id))
      .limit(limit);
    return rows.map((r) => ({
      showId: r.showId,
      at: r.shownAt,
      modal: r.modal,
      abtest: r.abtest,
      variant: r.variant,
      outcome: (MODAL_OUTCOMES as readonly string[]).includes(r.outcome ?? '') ? (r.outcome as ModalOutcome) : null,
      surface: r.surface as ModalSurface,
      closedAt: r.closedAt,
    }));
  }

  /** Deletes the rows shown more than `keepDays` days ago, `batch` rows per statement. Gives the count. */
  async prune(keepDays: number, batch = 1000, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).prune(keepDays, batch);
    const cutoff = new Date(this.now().getTime() - keepDays * 86_400_000);
    let deleted = 0;
    for (;;) {
      const ids = await this.db.select({ id: modalsEvents.id }).from(modalsEvents).where(lt(modalsEvents.shownAt, cutoff)).limit(batch);
      if (ids.length === 0) return deleted;
      const gone = await this.db
        .delete(modalsEvents)
        .where(
          inArray(
            modalsEvents.id,
            ids.map((r) => r.id),
          ),
        )
        .returning({ id: modalsEvents.id });
      deleted += gone.length;
      if (ids.length < batch) return deleted;
    }
  }
}
