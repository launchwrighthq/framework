// The campaigns: start, expand, hold, cancel and stats, with the states, the cursor
// and the idempotency key per recipient.
//
// A send runs as a chain of `broadcasts.expand` jobs. Each job reads one page of the audience after
// the cursor and, in one transaction, writes the delivery rows through `notify.campaigns`, the
// recipient rows, the new cursor and the next job. A job whose cursor is not the cursor of the
// campaign writes nothing, so a second job of one page, a job after a restart or a job of a paused
// campaign sends nothing twice. The unique index of `notify_deliveries` on source, user, channel
// and address is the last guard.
import { type Db, pageWindow } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { deliveries, type NotifyService } from '@launchwrighthq/notify';
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { BroadcastsConfig } from '../config.mts';
import { type CampaignRow, type CampaignState, campaigns, recipients } from '../schema.mts';
import type { AudienceRegistry, AudienceSpec } from './audience.mts';
import type { CampaignGroups } from './groups.mts';
import { MESSAGE_TYPE, type MessagePayload } from './message.mts';
import { pickMessage, type Words, wordsOfGroup } from './words.mts';

/** The reason of a row that a cancel ended. The stats count it apart from a failed send. */
export const CANCELLED = 'broadcasts.cancelled';

export interface CampaignInput {
  name: string;
  channels: string[];
  audience: AudienceSpec;
  words: Words;
  abtest?: string | null;
  groupWords?: Record<string, Words> | null;
  createdBy?: string | null;
}

export interface CampaignQuery {
  state?: CampaignState;
  /** 1 or more. Default 1. */
  page?: number;
  /** 1 to 100. Default 25. */
  pageSize?: number;
  /** @deprecated Use `page` and `pageSize`. A query with `limit` or `offset` pages by them, for one release. */
  limit?: number;
  /** @deprecated Use `page` and `pageSize`. Default 0. */
  offset?: number;
}

/** The page size limits of the campaign list: 1 to 100, default 25. */
export const CAMPAIGN_PAGE = { max: 100 } as const;

/** The limit and the offset of one page. Throws `db.page.invalid` for a page size outside 1 to 100. */
function campaignWindow(q: CampaignQuery): { limit: number; offset: number } {
  if (q.limit === undefined && q.offset === undefined) return pageWindow(q, CAMPAIGN_PAGE);
  return { limit: pageWindow({ pageSize: q.limit }, CAMPAIGN_PAGE).limit, offset: q.offset ?? 0 };
}

/** Sent, failed, pending, opened and converted of one slice of the delivery rows. */
export interface Figures {
  sent: number;
  failed: number;
  pending: number;
  cancelled: number;
  opened: number;
  converted: number;
}

export interface GroupStats extends Figures {
  /** The A/B group, or null for a campaign without a test. */
  group: string | null;
  /** The people of the group. */
  recipients: number;
  /** Of `recipients`, the people with no address on any channel of the campaign. */
  unreached: number;
}

export interface CampaignStats {
  state: CampaignState;
  recipients: number;
  unreached: number;
  totals: Figures;
  groups: GroupStats[];
  channels: Array<Figures & { channel: string }>;
}

/** What the next page job does: `page` wrote a page, `end` found no more people. */
export type ExpandOutcome = 'page' | 'end' | 'stopped' | 'stale';

export interface CampaignDeps {
  db: () => Db;
  notify: () => NotifyService;
  criteria: AudienceRegistry;
  settings: BroadcastsConfig;
  groups: () => CampaignGroups | undefined;
  /** Adds job `broadcasts.expand` of one page in `tx`. */
  dispatchPage: (tx: Db, campaignId: string, cursor: string | null, tenantId: string, runAt?: Date) => Promise<void>;
  clock?: Clock;
  log?: Logger;
}

const EDITABLE: readonly CampaignState[] = ['draft', 'scheduled'];
const CANCELLABLE: readonly CampaignState[] = ['draft', 'scheduled', 'sending', 'paused'];

/** A page job whose campaign changed under it. The page rolls back. */
class StalePage extends LaunchwrightError {
  constructor(id: string) {
    super('broadcasts.page.stale', `Campaign ${id} changed while a page was written.`, { context: { id } });
  }
}

function stateError(row: CampaignRow, action: string): HttpError {
  return new HttpError(409, 'broadcasts.campaign.state', `Campaign ${row.id} is ${row.state}; it cannot ${action}.`, { context: { id: row.id, state: row.state } });
}

const zero = (): Figures => ({ sent: 0, failed: 0, pending: 0, cancelled: 0, opened: 0, converted: 0 });

function add(into: Figures, from: Figures): void {
  into.sent += from.sent;
  into.failed += from.failed;
  into.pending += from.pending;
  into.cancelled += from.cancelled;
  into.opened += from.opened;
  into.converted += from.converted;
}

/** The campaigns of the app (token `BROADCASTS`). Every method works in one tenant. */
export class CampaignService {
  private readonly clock: Clock;

  constructor(private readonly deps: CampaignDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  private get db(): Db {
    return this.deps.db();
  }

  /** The channels that a campaign may use: config `broadcasts.channels`. */
  get channels(): readonly string[] {
    return this.deps.settings.channels;
  }

  /** Checks channels, audience, test and group words. Throws 400 with a `broadcasts.*` code. */
  private check(tenantId: string, input: Pick<CampaignInput, 'channels' | 'audience' | 'abtest' | 'groupWords'>): AudienceSpec {
    const unknown = input.channels.filter((c) => !this.deps.settings.channels.includes(c));
    if (input.channels.length === 0 || unknown.length > 0) {
      throw new HttpError(400, 'broadcasts.channel.unknown', `A campaign channel must be one of broadcasts.channels (${this.deps.settings.channels.join(', ')}).`, { context: { channels: unknown } });
    }
    const audience = this.deps.criteria.check(input.audience, tenantId);
    if (input.abtest !== undefined && input.abtest !== null) {
      const groups = this.deps.groups();
      if (groups === undefined) throw new HttpError(400, 'broadcasts.abtest.unavailable', 'A campaign A/B test needs the abtests module or a BROADCAST_GROUPS binding.');
      if (!groups.has(input.abtest)) throw new HttpError(400, 'broadcasts.abtest.unknown', `No A/B test "${input.abtest}".`, { context: { test: input.abtest } });
      const extra = Object.keys(input.groupWords ?? {}).filter((g) => !groups.groups(input.abtest as string).includes(g));
      if (extra.length > 0) throw new HttpError(400, 'broadcasts.abtest.group', `Test "${input.abtest}" has no group ${extra.join(', ')}.`, { context: { groups: extra } });
    } else if (input.groupWords !== undefined && input.groupWords !== null && Object.keys(input.groupWords).length > 0) {
      throw new HttpError(400, 'broadcasts.abtest.group', 'Group words need an A/B test.');
    }
    return audience;
  }

  async create(tenantId: string, input: CampaignInput): Promise<CampaignRow> {
    const audience = this.check(tenantId, input);
    const [row] = await this.db
      .insert(campaigns)
      .values({
        tenantId,
        name: input.name,
        channels: input.channels,
        audience,
        words: input.words,
        abtest: input.abtest ?? null,
        groupWords: input.groupWords ?? null,
        createdBy: input.createdBy ?? null,
      })
      .returning();
    return row as CampaignRow;
  }

  /** The campaign of the tenant. Throws 404 `broadcasts.campaign.unknown`. */
  async get(tenantId: string, id: string): Promise<CampaignRow> {
    const [row] = await this.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, id)));
    if (!row) throw new HttpError(404, 'broadcasts.campaign.unknown', `No campaign has id ${id}.`, { context: { id } });
    return row;
  }

  /** The campaigns of the tenant, newest first, one page at a time. */
  async list(tenantId: string, q: CampaignQuery = {}): Promise<{ rows: CampaignRow[]; total: number }> {
    const where = and(eq(campaigns.tenantId, tenantId), q.state === undefined ? undefined : eq(campaigns.state, q.state));
    const { limit, offset } = campaignWindow(q);
    const rows = await this.db
      .select()
      .from(campaigns)
      .where(where)
      .orderBy(desc(campaigns.createdAt), desc(campaigns.id))
      .limit(limit)
      .offset(offset);
    const [n] = await this.db.select({ n: count() }).from(campaigns).where(where);
    return { rows, total: Number(n?.n ?? 0) };
  }

  /**
   * Changes a draft or a scheduled campaign. Another state gives 409 `broadcasts.campaign.state`.
   * A change of a scheduled campaign moves it back to `draft` with no send time, so a holder of
   * `broadcasts.send` schedules the changed words and audience again.
   */
  async update(tenantId: string, id: string, patch: Partial<Omit<CampaignInput, 'createdBy'>>): Promise<CampaignRow> {
    const row = await this.get(tenantId, id);
    if (!EDITABLE.includes(row.state as CampaignState)) throw stateError(row, 'change');
    const merged = {
      channels: patch.channels ?? row.channels,
      audience: patch.audience ?? row.audience,
      abtest: patch.abtest === undefined ? row.abtest : patch.abtest,
      groupWords: patch.groupWords === undefined ? row.groupWords : patch.groupWords,
    };
    const audience = this.check(tenantId, merged);
    const [updated] = await this.db
      .update(campaigns)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.words !== undefined ? { words: patch.words } : {}),
        channels: merged.channels,
        audience,
        abtest: merged.abtest,
        groupWords: merged.groupWords,
        state: 'draft',
        sendAt: null,
      })
      .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
      .returning();
    if (!updated) throw stateError(await this.get(tenantId, id), 'change');
    return updated;
  }

  /** Deletes a draft or a cancelled campaign. */
  async remove(tenantId: string, id: string): Promise<void> {
    const row = await this.get(tenantId, id);
    const gone = await this.db
      .delete(campaigns)
      .where(and(eq(campaigns.id, id), inArray(campaigns.state, ['draft', 'cancelled'])))
      .returning({ id: campaigns.id });
    if (gone.length === 0) throw stateError(row, 'be deleted');
  }

  /** The people in an audience now: the live count of the composer. */
  async count(tenantId: string, audience: AudienceSpec): Promise<number> {
    return this.deps.criteria.count(this.db, audience, tenantId, this.clock.date());
  }

  /**
   * Sends a draft or a scheduled campaign. `at` in the future schedules it: job `broadcasts.start`
   * sends it at that time. Without `at`, or with a past `at`, the first page job starts now.
   */
  async send(tenantId: string, id: string, opts: { at?: Date } = {}): Promise<CampaignRow> {
    const row = await this.get(tenantId, id);
    if (!EDITABLE.includes(row.state as CampaignState)) throw stateError(row, 'be sent');
    this.check(tenantId, row);
    const now = this.clock.date();
    if (opts.at !== undefined && opts.at.getTime() > now.getTime()) {
      const [scheduled] = await this.db
        .update(campaigns)
        .set({ state: 'scheduled', sendAt: opts.at })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
        .returning();
      if (!scheduled) throw stateError(await this.get(tenantId, id), 'be sent');
      return scheduled;
    }
    return this.db.transaction(async (tx) => {
      const [started] = await tx
        .update(campaigns)
        .set({ state: 'sending', sendAt: now, startedAt: now })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
        .returning();
      if (!started) throw stateError(row, 'be sent');
      await this.deps.dispatchPage(tx, id, null, tenantId);
      return started;
    });
  }

  /**
   * Moves each scheduled campaign whose time came to `sending` and queues its first page. One
   * UPDATE per campaign takes it, so two runs of the job start it once. Gives the campaigns started.
   */
  async startDue(): Promise<number> {
    const now = this.clock.date();
    const due = await this.db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.state, 'scheduled'), lt(campaigns.sendAt, new Date(now.getTime() + 1))));
    let started = 0;
    for (const { id } of due) {
      const ok = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .update(campaigns)
          .set({ state: 'sending', startedAt: now })
          .where(and(eq(campaigns.id, id), eq(campaigns.state, 'scheduled')))
          .returning();
        if (!row) return false;
        await this.deps.dispatchPage(tx, id, null, row.tenantId);
        return true;
      });
      if (ok) started += 1;
    }
    return started;
  }

  /** Stops a sending campaign. Its pending rows wait, held, and no page job runs until `resume`. */
  async pause(tenantId: string, id: string): Promise<CampaignRow> {
    const row = await this.get(tenantId, id);
    return this.db.transaction(async (tx) => {
      const [paused] = await tx
        .update(campaigns)
        .set({ state: 'paused', pausedAt: this.clock.date() })
        .where(and(eq(campaigns.id, id), eq(campaigns.state, 'sending')))
        .returning();
      if (!paused) throw stateError(row, 'pause');
      await this.deps.notify().campaigns.hold(id, tx);
      return paused;
    });
  }

  /**
   * Sends a paused campaign again: the held rows go back to the queue, and the page job continues
   * after the cursor. A person of a page that was written before the pause gets no second row.
   */
  async resume(tenantId: string, id: string): Promise<CampaignRow> {
    const row = await this.get(tenantId, id);
    return this.db.transaction(async (tx) => {
      const [resumed] = await tx
        .update(campaigns)
        .set({ state: 'sending', pausedAt: null, nextAt: null })
        .where(and(eq(campaigns.id, id), eq(campaigns.state, 'paused')))
        .returning();
      if (!resumed) throw stateError(row, 'resume');
      await this.deps.notify().campaigns.release(id, { tx });
      if (resumed.expandedAt === null) await this.deps.dispatchPage(tx, id, resumed.cursor, tenantId);
      return resumed;
    });
  }

  /** Ends a campaign for good. Its pending rows end as failed with reason `broadcasts.cancelled`. */
  async cancel(tenantId: string, id: string): Promise<CampaignRow> {
    const row = await this.get(tenantId, id);
    return this.db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(campaigns)
        .set({ state: 'cancelled', finishedAt: this.clock.date() })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...CANCELLABLE])))
        .returning();
      if (!cancelled) throw stateError(row, 'be cancelled');
      await this.deps.notify().campaigns.drop(id, CANCELLED, tx);
      return cancelled;
    });
  }

  /**
   * Writes the page of a sending campaign after `cursor` (job `broadcasts.expand`). The delivery
   * rows, the recipient rows, the new cursor and the next job commit together. A cursor that is not
   * the cursor of the campaign gives `stale` and writes nothing.
   */
  async expand(campaignId: string, cursor: string | null): Promise<ExpandOutcome> {
    const [row] = await this.db.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!row || row.state !== 'sending') return 'stopped';
    if (row.cursor !== cursor || row.expandedAt !== null) return 'stale';
    const now = this.clock.date();
    const members = await this.deps.criteria.page(this.db, row.audience, row.tenantId, cursor, this.deps.settings.pageSize, now);
    if (members.length === 0) {
      await this.db
        .update(campaigns)
        .set({ expandedAt: now })
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.state, 'sending'), cursor === null ? isNull(campaigns.cursor) : eq(campaigns.cursor, cursor)));
      await this.finishIfDone(campaignId);
      return 'end';
    }
    const groups = row.abtest === null ? undefined : this.deps.groups();
    if (row.abtest !== null && groups === undefined) {
      throw new LaunchwrightError('broadcasts.abtest.unavailable', `Campaign ${campaignId} names A/B test "${row.abtest}", and no BROADCAST_GROUPS is bound.`, { context: { id: campaignId } });
    }
    const people: Array<{ userId: string; locale: string; group: string | null; payload: MessagePayload }> = [];
    for (const m of members) {
      const group = groups === undefined || row.abtest === null ? null : await groups.groupOf(row.abtest, { tenantId: row.tenantId, userId: m.userId });
      const picked = pickMessage(wordsOfGroup(row.words, row.groupWords, group), m.locale);
      people.push({ userId: m.userId, locale: picked.locale, group, payload: { campaignId, group, message: picked.message } });
    }
    const last = (members.at(-1) as { userId: string }).userId;
    const notify = this.deps.notify();
    const gap = Math.max(0, ...row.channels.map((c) => notify.campaigns.spacingMs(c)));
    try {
      await notify.campaigns.enqueue(
        {
          campaignId,
          tenantId: row.tenantId,
          type: MESSAGE_TYPE,
          channels: row.channels,
          recipients: people.map((p) => ({ userId: p.userId, locale: p.locale, payload: p.payload })),
          ...(row.nextAt !== null ? { startAt: row.nextAt } : {}),
        },
        async (tx, result) => {
          const [locked] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for('update');
          if (!locked || locked.state !== 'sending' || locked.cursor !== cursor) throw new StalePage(campaignId);
          const reached = new Set(result.reached);
          const added = await tx
            .insert(recipients)
            .values(people.map((p) => ({ campaignId, tenantId: row.tenantId, userId: p.userId, groupName: p.group, locale: p.locale, reached: reached.has(p.userId), createdAt: now })))
            .onConflictDoNothing()
            .returning({ id: recipients.id });
          const nextAt = new Date(result.endsAt.getTime() + gap);
          await tx
            .update(campaigns)
            .set({
              cursor: last,
              nextAt,
              recipientCount: sql`${campaigns.recipientCount} + ${added.length}`,
              queuedCount: sql`${campaigns.queuedCount} + ${result.queued}`,
            })
            .where(eq(campaigns.id, campaignId));
          const wait = result.endsAt.getTime() - this.deps.settings.pageLeadMs - now.getTime();
          await this.deps.dispatchPage(tx, campaignId, last, row.tenantId, wait > 0 ? new Date(this.clock.now() + wait) : undefined);
        },
      );
    } catch (err) {
      if (err instanceof StalePage) return 'stale';
      throw err;
    }
    return 'page';
  }

  /** Marks a sending campaign `done` when its audience ended and no row of it is pending. */
  async finishIfDone(campaignId: string): Promise<boolean> {
    if (await this.deps.notify().campaigns.hasPending(campaignId)) return false;
    const done = await this.db
      .update(campaigns)
      .set({ state: 'done', finishedAt: this.clock.date() })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.state, 'sending'), isNotNull(campaigns.expandedAt)))
      .returning({ id: campaigns.id });
    if (done.length > 0) this.deps.log?.info('broadcasts.campaign.done', { id: campaignId });
    return done.length > 0;
  }

  /**
   * The repair pass of job `broadcasts.resume`: a sending campaign whose next page is overdue by
   * `staleMs` gets its page job again, its rows whose job a queue lost go back to the queue, and a
   * campaign with no pending row after its last page becomes `done`.
   */
  async repair(): Promise<{ pages: number; rows: number; done: number }> {
    const now = this.clock.date();
    const staleBefore = new Date(now.getTime() - this.deps.settings.staleMs);
    const sending = await this.db.select().from(campaigns).where(eq(campaigns.state, 'sending'));
    const out = { pages: 0, rows: 0, done: 0 };
    for (const c of sending) {
      out.rows += await this.deps.notify().campaigns.release(c.id, { staleBefore });
      if (c.expandedAt === null) {
        const due = c.nextAt ?? c.startedAt ?? c.updatedAt;
        if (due.getTime() < staleBefore.getTime()) {
          await this.db.transaction((tx) => this.deps.dispatchPage(tx, c.id, c.cursor, c.tenantId));
          out.pages += 1;
        }
      } else if (await this.finishIfDone(c.id)) out.done += 1;
    }
    return out;
  }

  /** Sent, failed, pending, opened and converted per campaign, per A/B group and per channel. */
  async stats(tenantId: string, id: string): Promise<CampaignStats> {
    const row = await this.get(tenantId, id);
    const figures = {
      sent: sql<number>`count(*) filter (where ${deliveries.state} = 'sent')::int`,
      failed: sql<number>`count(*) filter (where ${deliveries.state} = 'failed' and ${deliveries.lastError} is distinct from ${CANCELLED})::int`,
      pending: sql<number>`count(*) filter (where ${deliveries.state} = 'pending')::int`,
      cancelled: sql<number>`count(*) filter (where ${deliveries.state} = 'failed' and ${deliveries.lastError} = ${CANCELLED})::int`,
      opened: sql<number>`count(*) filter (where ${deliveries.openedAt} is not null)::int`,
      converted: sql<number>`count(*) filter (where ${deliveries.convertedAt} is not null)::int`,
    };
    const rows = await this.db
      .select({ group: recipients.groupName, channel: deliveries.channel, ...figures })
      .from(deliveries)
      .leftJoin(recipients, and(eq(recipients.campaignId, deliveries.campaignId), eq(recipients.userId, deliveries.userId)))
      .where(eq(deliveries.campaignId, id))
      .groupBy(recipients.groupName, deliveries.channel);
    const people = await this.db
      .select({ group: recipients.groupName, n: sql<number>`count(*)::int`, unreached: sql<number>`count(*) filter (where not ${recipients.reached})::int` })
      .from(recipients)
      .where(eq(recipients.campaignId, id))
      .groupBy(recipients.groupName);
    const totals = zero();
    const byGroup = new Map<string | null, GroupStats>();
    const byChannel = new Map<string, Figures & { channel: string }>();
    const groupOf = (g: string | null): GroupStats => {
      let s = byGroup.get(g);
      if (s === undefined) {
        s = { group: g, recipients: 0, unreached: 0, ...zero() };
        byGroup.set(g, s);
      }
      return s;
    };
    for (const p of people) {
      const s = groupOf(p.group);
      s.recipients = Number(p.n);
      s.unreached = Number(p.unreached);
    }
    for (const r of rows) {
      const f: Figures = { sent: Number(r.sent), failed: Number(r.failed), pending: Number(r.pending), cancelled: Number(r.cancelled), opened: Number(r.opened), converted: Number(r.converted) };
      add(totals, f);
      add(groupOf(r.group), f);
      let ch = byChannel.get(r.channel);
      if (ch === undefined) {
        ch = { channel: r.channel, ...zero() };
        byChannel.set(r.channel, ch);
      }
      add(ch, f);
    }
    const groups = [...byGroup.values()].sort((a, b) => String(a.group).localeCompare(String(b.group)));
    return {
      state: row.state as CampaignState,
      recipients: groups.reduce((n, g) => n + g.recipients, 0),
      unreached: groups.reduce((n, g) => n + g.unreached, 0),
      totals,
      groups,
      channels: [...byChannel.values()].sort((a, b) => a.channel.localeCompare(b.channel)),
    };
  }
}
