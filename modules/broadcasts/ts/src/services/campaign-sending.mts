// The sending of `CampaignService`: the state changes of a campaign and the page jobs that write
// its delivery rows.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { campaignStateChanged } from '../events.mts';
import { type CampaignRow, type CampaignState, campaigns, recipients } from '../schema.mts';
import { CANCELLABLE, CANCELLED, EDITABLE, StalePage, stateError, type CampaignStore } from './campaign-store.mts';
import type { ExpandOutcome } from './campaigns.mts';
import { MESSAGE_TYPE, type MessagePayload } from './message.mts';
import { type Message, pickMessage, wordsOfGroup } from './words.mts';

/** The `last_error` of a campaign that its scope closed. */
export const SCOPE_CLOSED = 'broadcasts.scope.closed';

/** Sends, pauses, resumes and cancels campaigns, and writes their pages. */
export class CampaignSending {
  constructor(private readonly store: CampaignStore) {}

  /** The same sending on the caller's transaction. */
  private inTx(tx: Db): CampaignSending {
    return new CampaignSending(withTx(this.store, tx));
  }

  /**
   * Sends a draft or a scheduled campaign. `at` in the future schedules it: job `broadcasts.start`
   * sends it at that time. Without `at`, or with a past `at`, the first page job starts now.
   */
  async send(tenantId: string, id: string, opts: { at?: Date } & WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return this.inTx(opts.tx).send(tenantId, id, { ...opts, tx: undefined });
    const row = await this.store.get(tenantId, id);
    if (!EDITABLE.includes(row.state as CampaignState)) throw stateError(row, 'be sent');
    this.store.check(tenantId, row);
    const now = this.store.clock.date();
    if (opts.at !== undefined && opts.at.getTime() > now.getTime()) {
      const [scheduled] = await this.store.db
        .update(campaigns)
        .set({ state: 'scheduled', sendAt: opts.at })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
        .returning();
      if (!scheduled) throw stateError(await this.store.get(tenantId, id), 'be sent');
      return this.store.changed(campaignStateChanged, scheduled);
    }
    const sending = await this.store.db.transaction(async (tx) => {
      const [started] = await tx
        .update(campaigns)
        .set({ state: 'sending', sendAt: now, startedAt: now })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
        .returning();
      if (!started) throw stateError(row, 'be sent');
      await this.store.deps.dispatchPage(tx, id, null, tenantId);
      return started;
    });
    return this.store.changed(campaignStateChanged, sending);
  }

  /**
   * Moves each scheduled campaign whose time came to `sending` and queues its first page. One
   * UPDATE per campaign takes it, so two runs of the job start it once. Gives the campaigns started.
   */
  async startDue(): Promise<number> {
    const now = this.store.clock.date();
    const due = await this.store.db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.state, 'scheduled'), lt(campaigns.sendAt, new Date(now.getTime() + 1))));
    let started = 0;
    for (const { id } of due) {
      const startedRow = await this.store.db.transaction(async (tx) => {
        const [row] = await tx
          .update(campaigns)
          .set({ state: 'sending', startedAt: now })
          .where(and(eq(campaigns.id, id), eq(campaigns.state, 'scheduled')))
          .returning();
        if (!row) return undefined;
        await this.store.deps.dispatchPage(tx, id, null, row.tenantId);
        return row;
      });
      if (startedRow === undefined) continue;
      await this.store.changed(campaignStateChanged, startedRow);
      started += 1;
    }
    return started;
  }

  /** Stops a sending campaign. Its pending rows wait, held, and no page job runs until `resume`. */
  async pause(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return this.inTx(opts.tx).pause(tenantId, id);
    const row = await this.store.get(tenantId, id);
    const pausedRow = await this.store.db.transaction(async (tx) => {
      const [paused] = await tx
        .update(campaigns)
        .set({ state: 'paused', pausedAt: this.store.clock.date() })
        .where(and(eq(campaigns.id, id), eq(campaigns.state, 'sending')))
        .returning();
      if (!paused) throw stateError(row, 'pause');
      await this.store.deps.notify().campaigns.hold(id, tx);
      return paused;
    });
    return this.store.changed(campaignStateChanged, pausedRow);
  }

  /**
   * Sends a paused campaign again: the held rows go back to the queue, and the page job continues
   * after the cursor. A person of a page that was written before the pause gets no second row.
   */
  async resume(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return this.inTx(opts.tx).resume(tenantId, id);
    const row = await this.store.get(tenantId, id);
    const resumedRow = await this.store.db.transaction(async (tx) => {
      const [resumed] = await tx
        .update(campaigns)
        .set({ state: 'sending', pausedAt: null, nextAt: null })
        .where(and(eq(campaigns.id, id), eq(campaigns.state, 'paused')))
        .returning();
      if (!resumed) throw stateError(row, 'resume');
      await this.store.deps.notify().campaigns.release(id, { tx });
      if (resumed.expandedAt === null) await this.store.deps.dispatchPage(tx, id, resumed.cursor, tenantId);
      return resumed;
    });
    return this.store.changed(campaignStateChanged, resumedRow);
  }

  /** Ends a campaign for good. Its pending rows end as failed with reason `broadcasts.cancelled`. */
  async cancel(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return this.inTx(opts.tx).cancel(tenantId, id);
    const row = await this.store.get(tenantId, id);
    const cancelledRow = await this.store.db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(campaigns)
        .set({ state: 'cancelled', finishedAt: this.store.clock.date() })
        .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...CANCELLABLE])))
        .returning();
      if (!cancelled) throw stateError(row, 'be cancelled');
      await this.store.deps.notify().campaigns.drop(id, CANCELLED, tx);
      return cancelled;
    });
    return this.store.changed(campaignStateChanged, cancelledRow);
  }

  /**
   * Ends a sending campaign whose scope said no at a page: state `cancelled`, `last_error`
   * `broadcasts.scope.closed`, and its pending rows end as cancelled. Gives `stopped`.
   */
  private async closeScope(row: CampaignRow): Promise<ExpandOutcome> {
    const closed = await this.store.db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(campaigns)
        .set({ state: 'cancelled', finishedAt: this.store.clock.date(), lastError: SCOPE_CLOSED })
        .where(and(eq(campaigns.id, row.id), eq(campaigns.state, 'sending')))
        .returning();
      if (cancelled !== undefined) await this.store.deps.notify().campaigns.drop(row.id, CANCELLED, tx);
      return cancelled;
    });
    if (closed === undefined) return 'stopped';
    this.store.deps.log?.warn(SCOPE_CLOSED, { id: row.id });
    await this.store.changed(campaignStateChanged, closed);
    return 'stopped';
  }

  /**
   * Writes the page of a sending campaign after `cursor` (job `broadcasts.expand`). The delivery
   * rows, the recipient rows, the writes of the page steps, the new cursor and the next job commit
   * together. A cursor that is not
   * the cursor of the campaign gives `stale` and writes nothing.
   */
  async expand(campaignId: string, cursor: string | null): Promise<ExpandOutcome> {
    const [row] = await this.store.db.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!row || row.state !== 'sending') return 'stopped';
    if (row.cursor !== cursor || row.expandedAt !== null) return 'stale';
    if (!(await this.store.deps.criteria.live(this.store.db, row.audience, row.tenantId))) return this.closeScope(row);
    const now = this.store.clock.date();
    const members = await this.store.deps.criteria.page(this.store.db, row.audience, row.tenantId, cursor, this.store.deps.settings.pageSize, now);
    if (members.length === 0) {
      await this.store.db
        .update(campaigns)
        .set({ expandedAt: now })
        .where(and(eq(campaigns.id, campaignId), eq(campaigns.state, 'sending'), cursor === null ? isNull(campaigns.cursor) : eq(campaigns.cursor, cursor)));
      await this.finishIfDone(campaignId);
      return 'end';
    }
    const groups = row.abtest === null ? undefined : this.store.deps.groups();
    if (row.abtest !== null && groups === undefined) {
      throw new LaunchwrightError('broadcasts.abtest.unavailable', `Campaign ${campaignId} names A/B test "${row.abtest}", and no BROADCAST_GROUPS is bound.`, { context: { id: campaignId } });
    }
    const picks: Array<{ userId: string; locale: string; group: string | null; message: Message }> = [];
    for (const m of members) {
      const group = groups === undefined || row.abtest === null ? null : await groups.groupOf(row.abtest, { tenantId: row.tenantId, userId: m.userId });
      const picked = pickMessage(wordsOfGroup(row.words, row.groupWords, group), m.locale);
      picks.push({ userId: m.userId, locale: picked.locale, group, message: picked.message });
    }
    const markup = this.store.deps.markup;
    const filled = markup === undefined ? picks.map((p) => p.message) : await markup.fill(this.store.db, row.tenantId, picks);
    const sender = row.sender === null ? {} : { sender: row.sender };
    const people = picks.map((p, i) => ({ ...p, payload: { campaignId, group: p.group, message: filled[i] as Message, ...sender } satisfies MessagePayload }));
    const last = (members.at(-1) as { userId: string }).userId;
    const notify = this.store.deps.notify();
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
            .returning({ userId: recipients.userId });
          // A person whose row exists already (two accounts that became one) had the steps on an earlier page.
          const fresh = new Set(added.map((r) => r.userId));
          const stepped = people.filter((p) => fresh.has(p.userId)).map((p) => ({ userId: p.userId, locale: p.locale, group: p.group, reached: reached.has(p.userId) }));
          if (stepped.length > 0) await this.store.deps.steps?.run({ tx, campaign: locked, recipients: stepped });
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
          const wait = result.endsAt.getTime() - this.store.deps.settings.pageLeadMs - now.getTime();
          await this.store.deps.dispatchPage(tx, campaignId, last, row.tenantId, wait > 0 ? new Date(this.store.clock.now() + wait) : undefined);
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
    if (await this.store.deps.notify().campaigns.hasPending(campaignId)) return false;
    const [done] = await this.store.db
      .update(campaigns)
      .set({ state: 'done', finishedAt: this.store.clock.date() })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.state, 'sending'), isNotNull(campaigns.expandedAt)))
      .returning();
    if (done === undefined) return false;
    this.store.deps.log?.info('broadcasts.campaign.done', { id: campaignId });
    await this.store.changed(campaignStateChanged, done);
    return true;
  }

  /**
   * The repair pass of job `broadcasts.resume`: a sending campaign whose next page is overdue by
   * `staleMs` gets its page job again, its rows whose job a queue lost go back to the queue, and a
   * campaign with no pending row after its last page becomes `done`.
   */
  async repair(): Promise<{ pages: number; rows: number; done: number }> {
    const now = this.store.clock.date();
    const staleBefore = new Date(now.getTime() - this.store.deps.settings.staleMs);
    const sending = await this.store.db.select().from(campaigns).where(eq(campaigns.state, 'sending'));
    const out = { pages: 0, rows: 0, done: 0 };
    for (const c of sending) {
      out.rows += await this.store.deps.notify().campaigns.release(c.id, { staleBefore });
      if (c.expandedAt === null) {
        const due = c.nextAt ?? c.startedAt ?? c.updatedAt;
        if (due.getTime() < staleBefore.getTime()) {
          await this.store.db.transaction((tx) => this.store.deps.dispatchPage(tx, c.id, c.cursor, c.tenantId));
          out.pages += 1;
        }
      } else if (await this.finishIfDone(c.id)) out.done += 1;
    }
    return out;
  }
}
