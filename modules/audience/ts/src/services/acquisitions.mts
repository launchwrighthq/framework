// The acquisition record: one row per user from the visitor that the user became. The first door
// wins: a row is written once, and only a row written before its visitor attached
// (rule `no-visitor`) takes the door of a visitor that attaches inside the attach window.
import { devices, type FirstTouch, users, visitors } from '@launchwrighthq/auth/schema';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import type { EventBus } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { userAcquired } from '../events.mts';
import { audienceAcquisitions as acq } from '../schema.mts';
import { type Classified, type ClassifyOptions, classifySource, NO_FACTS, type SourceInput } from './classify.mts';
import { hostOf, inAppOf, PAID_CLICK_IDS } from './hosts.mts';

/** The rule of a row written for a user with no visitor at creation. */
export const NO_VISITOR = 'no-visitor';
/** The rule of a backfilled user with no visitor row. */
export const BACKFILL = 'backfill';
/** The users of one backfill transaction. */
export const BACKFILL_BATCH = 1000;

export type AcquisitionRow = typeof acq.$inferSelect;

export interface AcquisitionDeps {
  db: Db;
  /** The product rules, the extra hosts, the own hosts and whether `telegram` is on. */
  classify: ClassifyOptions;
  /** A visitor attached this long after the creation of the user is the door of the creation. */
  attachWindowMs: number;
  events?: Pick<EventBus, 'emit'>;
}

export interface BackfillReport {
  /** Rows written. */
  written: number;
  /** Of those, users with no visitor row (`direct`, rule `backfill`). */
  noVisitor: number;
  batches: number;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** The click id name of a first touch: `name=value` or `name:value` in `clickId`, else a known click id key of `utm`. */
function clickIdName(touch: FirstTouch, utm: Record<string, string>): string | null {
  const named = /^([A-Za-z_]{2,20})[=:]/.exec(touch.clickId ?? '');
  if (named?.[1] !== undefined) return named[1];
  return [...Object.keys(PAID_CLICK_IDS), 'fbclid'].find((k) => text(utm[k]) !== null) ?? null;
}

/**
 * The source input of a visitor's first touch and held referral. `utm` takes `utm_source` or
 * `source` (and the same for medium and campaign). `userAgent`, `landing` and `startParam` are
 * read when a client stored them in the first touch; `startParam` also from the referral.
 */
export function sourceInputOf(touch: FirstTouch | null, referral: Record<string, unknown> | null, surface: string | null = null): SourceInput {
  if (touch === null && referral === null) return { ...NO_FACTS, surface };
  const t = touch ?? {};
  const extra = t as Record<string, unknown>;
  const utm = t.utm ?? {};
  return {
    referral,
    utmSource: text(utm.utm_source) ?? text(utm.source),
    utmMedium: text(utm.utm_medium) ?? text(utm.medium),
    utmCampaign: text(utm.utm_campaign) ?? text(utm.campaign),
    clickIdName: clickIdName(t, utm),
    referrer: text(t.referrer),
    userAgent: text(extra.userAgent),
    landing: text(extra.landing),
    startParam: text(extra.startParam) ?? text(referral?.startParam),
    surface: text(t.surface) ?? surface,
  };
}

/** The row of a classified input. */
export function acquisitionRow(tenantId: string, userId: string, input: SourceInput, classified: Classified, createdAt: Date): AcquisitionRow {
  return {
    tenantId,
    userId,
    ...classified,
    surface: input.surface,
    utmSource: input.utmSource,
    utmMedium: input.utmMedium,
    utmCampaign: input.utmCampaign,
    clickIdName: input.clickIdName,
    referrerHost: hostOf(input.referrer),
    landing: input.landing,
    inApp: inAppOf(input.userAgent),
    startParam: input.startParam,
    createdAt,
  };
}

interface DoorRow {
  id: string;
  tenant_id: string;
  created_at: string | Date;
  first_touch: FirstTouch | null;
  referral: Record<string, unknown> | null;
  surface: string | null;
}

/** Writes and backfills the acquisition records (token `ACQUISITIONS`). */
export class AcquisitionService {
  constructor(private readonly deps: AcquisitionDeps) {}

  /** The source, channel and rule of one input, with the options of the app. */
  classify(input: SourceInput): Classified {
    return classifySource(input, this.deps.classify);
  }

  /**
   * Writes the record of one user from the visitor that attached inside the attach window, else a
   * `no-visitor` row. Gives `written` when this call wrote the row or gave it its first door,
   * `kept` when the row stays, `none` when the user does not exist.
   */
  async record(tenantId: string, userId: string, opts: WriteOptions = {}): Promise<'written' | 'kept' | 'none'> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').record(tenantId, userId);
    const window = sql.raw(`interval '${Math.floor(this.deps.attachWindowMs)} milliseconds'`);
    const [door] = rowsOf<DoorRow>(
      await this.deps.db.execute(sql`
        select u.id, u.tenant_id, u.created_at, v.first_touch, v.referral, d.surface
        from ${users} u
        left join lateral (
          select x.first_touch, x.referral from ${visitors} x
          where x.user_id = u.id and x.attached_at <= u.created_at + ${window}
          order by x.attached_at, x.created_at limit 1
        ) v on true
        left join lateral (select y.surface from ${devices} y where y.user_id = u.id order by y.first_seen_at limit 1) d on true
        where u.id = ${userId} and u.tenant_id = ${tenantId}`),
    );
    if (door === undefined) return 'none';
    const found = door.first_touch !== null || door.referral !== null;
    const input = sourceInputOf(door.first_touch, door.referral, door.surface);
    const classified = this.classify(input);
    const rule = !found && classified.rule === 'direct' ? NO_VISITOR : classified.rule;
    const row = acquisitionRow(tenantId, userId, input, { ...classified, rule }, new Date(door.created_at));
    const facts = {
      source: row.source,
      channel: row.channel,
      rule: row.rule,
      surface: row.surface,
      utmSource: row.utmSource,
      utmMedium: row.utmMedium,
      utmCampaign: row.utmCampaign,
      clickIdName: row.clickIdName,
      referrerHost: row.referrerHost,
      landing: row.landing,
      inApp: row.inApp,
      startParam: row.startParam,
    };
    const query = this.deps.db.insert(acq).values(row);
    const written = found
      ? await query.onConflictDoUpdate({ target: acq.userId, set: facts, setWhere: sql`${acq.rule} = ${NO_VISITOR}` }).returning({ userId: acq.userId })
      : await query.onConflictDoNothing({ target: acq.userId }).returning({ userId: acq.userId });
    if (written.length === 0) return 'kept';
    await this.deps.events?.emit(userAcquired, { userId, tenantId, source: row.source, channel: row.channel, rule });
    return 'written';
  }

  /**
   * Classifies every user that has no record, `BACKFILL_BATCH` users per transaction, from the
   * earliest visitor row that the user became. A user with no visitor gets `direct`, rule
   * `backfill`. A merged user is skipped. A second run writes nothing.
   */
  async backfill(opts: { tenantId?: string; onBatch?: (written: number) => void } = {}): Promise<BackfillReport> {
    const report: BackfillReport = { written: 0, noVisitor: 0, batches: 0 };
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const batch = await this.backfillBatch(after, opts.tenantId);
      if (batch.last === null) return report;
      after = batch.last;
      report.written += batch.written;
      report.noVisitor += batch.noVisitor;
      report.batches += 1;
      opts.onBatch?.(batch.written);
    }
  }

  private async backfillBatch(after: string, tenantId: string | undefined): Promise<{ last: string | null; written: number; noVisitor: number }> {
    return this.deps.db.transaction(async (tx) => {
      const tenant = tenantId === undefined ? sql`` : sql` and u.tenant_id = ${tenantId}`;
      const doors = rowsOf<DoorRow>(
        await tx.execute(sql`
          select u.id, u.tenant_id, u.created_at, v.first_touch, v.referral, d.surface
          from ${users} u
          left join lateral (
            select x.first_touch, x.referral from ${visitors} x
            where x.user_id = u.id order by x.attached_at nulls last, x.created_at limit 1
          ) v on true
          left join lateral (select y.surface from ${devices} y where y.user_id = u.id order by y.first_seen_at limit 1) d on true
          where u.id > ${after} and u.status <> 'merged'${tenant}
            and not exists (select 1 from ${acq} a where a.user_id = u.id)
          order by u.id limit ${BACKFILL_BATCH}`),
      );
      if (doors.length === 0) return { last: null, written: 0, noVisitor: 0 };
      let noVisitor = 0;
      const rows = doors.map((d) => {
        const found = d.first_touch !== null || d.referral !== null;
        if (!found) noVisitor += 1;
        const input = sourceInputOf(d.first_touch, d.referral, d.surface);
        const classified = found ? this.classify(input) : { source: 'direct', channel: 'direct', rule: BACKFILL };
        return acquisitionRow(d.tenant_id, d.id, input, classified, new Date(d.created_at));
      });
      const written = await tx.insert(acq).values(rows).onConflictDoNothing({ target: acq.userId }).returning({ userId: acq.userId });
      return { last: doors.at(-1)?.id ?? null, written: written.length, noVisitor };
    });
  }

  /** The time of the earliest record in `tenantIds` (null: every tenant), or null with none. */
  async first(tenantIds: readonly string[] | null): Promise<Date | null> {
    const filter = tenantIds === null ? sql`` : sql` where ${acq.tenantId} in (${sql.join(tenantIds.map((t) => sql`${t}`), sql`, `)})`;
    const [row] = rowsOf<{ first: string | Date | null }>(await this.deps.db.execute(sql`select min(${acq.createdAt}) as first from ${acq}${filter}`));
    return row?.first == null ? null : new Date(row.first);
  }
}
