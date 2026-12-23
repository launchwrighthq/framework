// The campaign rows of `notify_deliveries`. The `broadcasts` module writes one page
// of recipients at a time, holds the pending rows of a paused campaign and puts them back on
// resume. Each row has `source` `broadcast:<campaign id>`, so the unique index on source, user,
// channel and address keeps one row per recipient address however often a page runs.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, inArray, lt, ne, type SQL, sql } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import { deliveries } from '../schema.mts';
import type { NotificationCatalog } from './catalog.mts';
import type { ChannelManager } from './channels.mts';
import type { DeliveryDraft, DeliveryWriter } from './delivery-writer.mts';
import type { Mutes } from './mutes.mts';
import type { Preferences } from './preferences.mts';
import { mergeProfiles, type RecipientProfile, type RecipientResolver } from './recipients.mts';
import type { Subscriptions } from './subscriptions.mts';

/** The send time of a held row. `release` gives the row a real time again. */
export const HELD_UNTIL = new Date(Date.UTC(9999, 0, 1));

/** The default rows per transaction of `release` (config `notify.campaigns.releaseChunk`). */
export const RELEASE_CHUNK = 1_000;

/** The state of one `release` across its chunks: the spacing per channel and the last id read. */
interface ReleaseRun {
  campaignId: string;
  due: SQL;
  now: Date;
  next: Map<string, number>;
  after: string | undefined;
}

/** One recipient of a campaign page. */
export interface CampaignRecipient {
  userId: string;
  /** The locale of the words in `payload`. Default: the resolver locale, then `notify.defaultLocale`. */
  locale?: string;
  /** The payload of the campaign type for this recipient. */
  payload: unknown;
}

export interface CampaignPage {
  campaignId: string;
  tenantId: string | null;
  /** A registered notification type with a renderer for each channel of the page. */
  type: string;
  channels: string[];
  recipients: CampaignRecipient[];
  /** The send time of the first row of each channel. Default: now. */
  startAt?: Date;
}

export interface CampaignPageResult {
  /** Delivery rows written. A row that a run before wrote is not counted again. */
  queued: number;
  /** The users with at least one address on a channel of the page that is not off and not muted. */
  reached: string[];
  /** Recipient channels with mode `off`. */
  off: number;
  /** Recipients that muted the type. */
  muted: number;
  /** Recipient channels without an address. */
  unreachable: number;
  /** The send time of the last row of the page. The next page starts there. */
  endsAt: Date;
}

export interface CampaignDeps {
  db: () => Db;
  settings: NotifyConfig;
  catalog: NotificationCatalog;
  channels: ChannelManager;
  preferences: Preferences;
  subscriptions: Subscriptions;
  mutes: Mutes;
  resolver: () => RecipientResolver;
  clock: () => Clock;
  /** The one path of a delivery row and its `notify.deliver` job. */
  writer: DeliveryWriter;
}

/** One address of a recipient on one channel of a page. */
interface Addressed {
  recipient: CampaignRecipient;
  locale: string;
  channel: string;
  address: string;
}

/** The `source` of the rows of a campaign. */
export const campaignSource = (campaignId: string): string => `broadcast:${campaignId}`;

/**
 * The campaign path of `notify` (`notify.campaigns`). Rows keep `source_kind` `broadcast`, so they
 * are outside the cap and the send window. A channel with `limits.perSecond` gets its rows spaced
 * by `1000 / perSecond` ms, so a page does not flood the queue or the provider.
 */
export class CampaignDeliveries {
  constructor(private readonly deps: CampaignDeps) {}

  /** The gap in ms between two rows of `channel`: from its driver `limits`, else 0. */
  spacingMs(channel: string): number {
    const per = this.deps.channels.driver(channel).limits?.perSecond;
    return per === undefined ? 0 : Math.ceil(1000 / per);
  }

  /**
   * Writes the rows of one page and their `notify.deliver` jobs in one transaction. It reads the
   * addresses (the resolver, the subscriptions, the in-app feed), the preferences and the mutes of
   * the type. `inTx` runs in the same transaction after the rows, so the caller commits its cursor
   * with them. A second run of a page writes no row twice.
   */
  async enqueue(page: CampaignPage, inTx?: (tx: Db, result: CampaignPageResult) => Promise<void>): Promise<CampaignPageResult> {
    const def = this.deps.catalog.get(page.type);
    for (const channel of page.channels) {
      if (def.channels[channel] === undefined) {
        throw new LaunchwrightError('notify.campaign.channel', `Notification "${page.type}" has no renderer for channel "${channel}".`, { context: { type: page.type, channel } });
      }
    }
    const now = this.deps.clock().date();
    const start = page.startAt !== undefined && page.startAt.getTime() > now.getTime() ? page.startAt : now;
    const result: CampaignPageResult = { queued: 0, reached: [], off: 0, muted: 0, unreachable: 0, endsAt: start };
    if (page.recipients.length === 0) {
      await this.deps.db().transaction(async (tx) => inTx?.(tx, result));
      return result;
    }
    const ids = page.recipients.map((r) => r.userId);
    const resolved = new Map((await this.deps.resolver().resolve(ids, { tenantId: page.tenantId, channels: page.channels })).map((p) => [p.userId, p]));
    return this.deps.db().transaction(async (tx) => {
      const addressed = await this.addressed(tx, page, resolved, now, result);
      const drafts = await this.drafts(tx, page, addressed, start, now);
      const written = await this.deps.writer.writeDelivery(tx, drafts, now);
      result.queued = written.length;
      result.endsAt = new Date(written.reduce((end, w) => Math.max(end, w.availableAt.getTime()), start.getTime()));
      await inTx?.(tx, result);
      return result;
    });
  }

  /** The address list of each recipient and channel that is not off and not muted. Counts the rest in `result`. */
  private async addressed(tx: Db, page: CampaignPage, resolved: Map<string, RecipientProfile>, now: Date, result: CampaignPageResult): Promise<Addressed[]> {
    const def = this.deps.catalog.get(page.type);
    const ids = page.recipients.map((r) => r.userId);
    const subChannels = page.channels.filter((c) => this.deps.channels.driver(c).supports('subscriptions'));
    const modes = await this.deps.preferences.modes(tx, ids, page.tenantId, page.type);
    const subs = await this.deps.subscriptions.addresses(tx, ids, subChannels);
    const muted = await this.deps.mutes.active(tx, ids, page.type, now);
    const out: Addressed[] = [];
    for (const r of page.recipients) {
      if (muted.get(r.userId)?.has('') === true) {
        result.muted += 1;
        continue;
      }
      const profile = mergeProfiles(r.userId, [resolved.get(r.userId), { userId: r.userId, addresses: subs.get(r.userId) ?? {} } satisfies RecipientProfile]);
      const locale = r.locale ?? profile.locale ?? this.deps.settings.defaultLocale;
      let reached = false;
      for (const channel of page.channels) {
        const mode = modes.get(r.userId)?.get(channel) ?? this.deps.catalog.defaultMode(def, channel);
        if (mode === 'off') {
          result.off += 1;
          continue;
        }
        const addresses = channel === 'in-app' ? [r.userId] : (profile.addresses?.[channel] ?? []);
        if (addresses.length === 0) {
          result.unreachable += 1;
          continue;
        }
        reached = true;
        for (const address of addresses) out.push({ recipient: r, locale, channel, address });
      }
      if (reached) result.reached.push(r.userId);
    }
    return out;
  }

  /**
   * The rows of the page that a run before did not write, spaced per channel from `start`. One read
   * finds the rows of the page that exist, so a second run keeps the spacing of the new rows.
   */
  private async drafts(tx: Db, page: CampaignPage, addressed: Addressed[], start: Date, now: Date): Promise<DeliveryDraft[]> {
    const source = campaignSource(page.campaignId);
    const existing = await tx
      .select({ userId: deliveries.userId, channel: deliveries.channel, address: deliveries.address })
      .from(deliveries)
      .where(and(eq(deliveries.source, source), inArray(deliveries.userId, [...new Set(addressed.map((a) => a.recipient.userId))])));
    const written = new Set(existing.map((e) => `${e.userId}\n${e.channel}\n${e.address}`));
    const def = this.deps.catalog.get(page.type);
    const conversion = def.conversion?.event ?? null;
    const next = new Map<string, number>();
    const out: DeliveryDraft[] = [];
    for (const { recipient, locale, channel, address } of addressed) {
      if (written.has(`${recipient.userId}\n${channel}\n${address}`)) continue;
      const index = next.get(channel) ?? 0;
      next.set(channel, index + 1);
      out.push({
        tenantId: page.tenantId,
        source,
        type: page.type,
        userId: recipient.userId,
        channel,
        address,
        locale,
        payload: recipient.payload,
        availableAt: new Date(start.getTime() + index * this.spacingMs(channel)),
        sourceKind: 'broadcast',
        capped: false,
        campaignId: page.campaignId,
        tracked: true,
        conversion,
        conversionSubject: def.conversion?.subject?.(def.schema.parse(recipient.payload)) ?? null,
        createdAt: now,
      });
    }
    return out;
  }

  /**
   * Holds the pending rows of a campaign: each gets the next job number and the time `HELD_UNTIL`,
   * so no job of it sends. A send in flight ends as it would. One statement holds every row. Gives
   * the rows held. Runs in `tx` when given.
   */
  async hold(campaignId: string, tx?: Db): Promise<number> {
    const db = tx ?? this.deps.db();
    const held = await db
      .update(deliveries)
      .set({ seq: sql`${deliveries.seq} + 1`, availableAt: HELD_UNTIL })
      .where(and(eq(deliveries.campaignId, campaignId), eq(deliveries.state, 'pending'), ne(deliveries.availableAt, HELD_UNTIL)))
      .returning({ id: deliveries.id });
    return held.length;
  }

  /**
   * Puts pending rows of a campaign back in the queue, spaced per channel from now: the held rows,
   * and with `staleBefore` also the rows due before it (a job that a queue lost). Each row gets the
   * next job number, so an older job of it sends nothing. The rows go in chunks of config
   * `notify.campaigns.releaseChunk` (default `RELEASE_CHUNK`) by id: one transaction per chunk (or
   * `tx` for all), one update statement and one bulk job dispatch per chunk. A row that changed
   * since the read keeps its place in the spacing and is not queued.
   * Gives the rows queued again.
   */
  async release(campaignId: string, opts: { staleBefore?: Date; tx?: Db } = {}): Promise<number> {
    const due = opts.staleBefore === undefined ? eq(deliveries.availableAt, HELD_UNTIL) : lt(deliveries.availableAt, opts.staleBefore);
    const run: ReleaseRun = { campaignId, due, now: this.deps.clock().date(), next: new Map(), after: undefined };
    let released = 0;
    for (;;) {
      const step = (tx: Db) => this.releaseChunk(tx, run);
      const chunk = opts.tx === undefined ? await this.deps.db().transaction(step) : await step(opts.tx);
      released += chunk.released;
      if (!chunk.more) return released;
    }
  }

  /** Moves the next chunk of rows after `run.after` and adds their jobs. `more` is true when rows follow the chunk. */
  private async releaseChunk(tx: Db, run: ReleaseRun): Promise<{ more: boolean; released: number }> {
    const read = await tx
      .select({ id: deliveries.id, seq: deliveries.seq, channel: deliveries.channel })
      .from(deliveries)
      .where(and(eq(deliveries.campaignId, run.campaignId), eq(deliveries.state, 'pending'), run.due, run.after === undefined ? undefined : gt(deliveries.id, run.after)))
      .orderBy(asc(deliveries.id))
      .limit(this.deps.settings.campaigns.releaseChunk + 1);
    const rows = read.slice(0, this.deps.settings.campaigns.releaseChunk);
    if (rows.length === 0) return { more: false, released: 0 };
    run.after = rows.at(-1)?.id;
    const planned = rows.map((r) => {
      const index = run.next.get(r.channel) ?? 0;
      run.next.set(r.channel, index + 1);
      return { ...r, at: new Date(run.now.getTime() + index * this.spacingMs(r.channel)) };
    });
    const moved = await tx
      .update(deliveries)
      .set({
        seq: sql`${deliveries.seq} + 1`,
        availableAt: sql`(case ${deliveries.id} ${sql.join(planned.map((p) => sql`when ${p.id}::uuid then ${p.at.toISOString()}::timestamptz`), sql` `)} end)`,
      })
      .where(and(eq(deliveries.state, 'pending'), sql`(${deliveries.id}, ${deliveries.seq}) in (${sql.join(planned.map((p) => sql`(${p.id}::uuid, ${p.seq}::integer)`), sql`, `)})`))
      .returning({ id: deliveries.id, seq: deliveries.seq, tenantId: deliveries.tenantId, availableAt: deliveries.availableAt });
    await this.deps.writer.dispatchMany(tx, moved, run.now);
    return { more: read.length > rows.length, released: moved.length };
  }

  /** Ends the pending rows of a campaign as `failed` with `reason`, for a cancel. Gives the rows ended. */
  async drop(campaignId: string, reason: string, tx?: Db): Promise<number> {
    const db = tx ?? this.deps.db();
    const rows = await db
      .update(deliveries)
      .set({ state: 'failed', lastError: reason })
      .where(and(eq(deliveries.campaignId, campaignId), eq(deliveries.state, 'pending')))
      .returning({ id: deliveries.id });
    return rows.length;
  }

  /** True while a row of the campaign is pending, held or not. False: every queued row ended. */
  async hasPending(campaignId: string, tx?: Db): Promise<boolean> {
    const db = tx ?? this.deps.db();
    const rows = await db
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(and(eq(deliveries.campaignId, campaignId), eq(deliveries.state, 'pending')))
      .limit(1);
    return rows.length > 0;
  }
}
