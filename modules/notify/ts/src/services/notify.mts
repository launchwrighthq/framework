// The notify service: the facade over the catalog, routing, sending, rendering,
// tracking, digests and retention. Each concern lives in its own file.
import { type Db, uuidv7 } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { NotifyConfig } from '../config.mts';
import { type RouteRequest, routeJob } from '../jobs/route.job.mts';
import { checkChannels } from './boot-check.mts';
import { CampaignDeliveries } from './campaigns.mts';
import { type AnyNotification, NotificationCatalog, type NotificationDefinition } from './catalog.mts';
import type { ChannelManager } from './channels.mts';
import { Deliveries } from './deliveries.mts';
import { DeliveryWriter } from './delivery-writer.mts';
import { DigestSweep } from './digest.mts';
import { Inbox } from './inbox.mts';
import { Mutes } from './mutes.mts';
import type { NotifyDeps } from './notify-deps.mts';
import { Preferences, QuietWindows } from './preferences.mts';
import { normalizeRecipients, type RecipientInput } from './recipients.mts';
import { ReceiptReader, type ReceiptsRead } from './receipts.mts';
import { type DigestRenderer, MessageRenderer } from './rendering.mts';
import { pruneNotify } from './retention.mts';
import { type RouteResult, Router } from './routing.mts';
import { type DeliverOutcome, DeliverySender } from './sending.mts';
import { Subscriptions } from './subscriptions.mts';
import { DeliveryTracking, type PeriodFigures, type TypeRates } from './tracking.mts';

export { CAP_LOCK, DEDUPE_LOCK, SUBSCRIPTION_LOCK } from './locks.mts';
export { type NotifyDeps, notifyDeps } from './notify-deps.mts';
export { defaultDigest, type DigestEntry, type DigestRenderer } from './rendering.mts';
export type { ReceiptsRead } from './receipts.mts';
export type { RouteResult } from './routing.mts';
export type { DeliverOutcome } from './sending.mts';
export type { PeriodFigures, TypeRates } from './tracking.mts';

export interface NotifyOptions {
  /** The caller's transaction. The request commits with the caller's state change. Default: its own commit. */
  tx?: Db;
  /** The tenant of the notification. Null or absent: a system notification. */
  tenantId?: string | null;
  /** The channels of the type to use for this call. Default: every channel of the definition. */
  channels?: string[];
}

/**
 * The `notify` module. `register()` adds definitions; `notify()` sends. Also `preferences`, `quiet`,
 * `subscriptions`, `inbox` and `channels`.
 *
 * The path of a notification:
 * 1. `notify()` checks the payload and dispatches a `notify.route` job in the caller's transaction.
 *    With the `postgres` queue driver the job row is in that transaction. With another driver the
 *    queue writes a `queue.dispatch` outbox row in it, and the relay enqueues the job after the commit.
 * 2. The `notify.route` job calls `route()` (`Router`). It drops the recipients without the
 *    permission and the muted ones, reads the preferences, quiet windows and dedupe keys of every
 *    recipient at once, and writes the delivery rows (with their `notify.deliver` jobs) and digest
 *    rows. A row inside a quiet window waits for the window end.
 * 3. `deliver()` (`DeliverySender`) claims the row, takes the send budget of the user and channel
 *    under a lock, renders, sends, and acts on the channel result: sent, a retry, or failed.
 * 4. `sweep()` (`DigestSweep`) rolls due digest rows into one digest delivery per user, channel and address.
 */
export class NotifyService {
  readonly catalog = new NotificationCatalog();
  readonly channels: ChannelManager;
  readonly preferences: Preferences;
  readonly quiet: QuietWindows;
  readonly subscriptions: Subscriptions;
  readonly inbox: Inbox;
  /** Reads of the delivery log, for a console view. */
  readonly deliveries: Deliveries;
  readonly mutes: Mutes;
  /** The campaign rows of the `broadcasts` module: one page at a time, hold, release and drop. */
  readonly campaigns: CampaignDeliveries;
  private readonly router: Router;
  private readonly sender: DeliverySender;
  private readonly renderer: MessageRenderer;
  private readonly tracking: DeliveryTracking;
  private readonly digests: DigestSweep;
  private readonly receipts: ReceiptReader;

  constructor(
    readonly settings: NotifyConfig,
    private readonly deps: NotifyDeps,
  ) {
    const { db, clock, resolver } = deps;
    const events = deps.events ?? (() => undefined);
    this.channels = deps.channels;
    this.preferences = new Preferences(db, this.catalog, clock, events);
    this.quiet = new QuietWindows(db, clock, events);
    this.subscriptions = new Subscriptions(db, events, settings.subscriptions.owners, clock);
    this.inbox = new Inbox(db, clock);
    this.deliveries = new Deliveries(db);
    this.mutes = new Mutes(db, this.catalog, events);
    const writer = new DeliveryWriter(deps.queue, clock);
    const { catalog, channels, preferences, quiet, subscriptions, mutes } = this;
    this.campaigns = new CampaignDeliveries({ db, settings, catalog, channels, preferences, subscriptions, mutes, resolver, clock, writer });
    this.router = new Router({ settings, deps, catalog, preferences, quiet, subscriptions, mutes, writer });
    this.renderer = new MessageRenderer({ settings, catalog, messages: deps.messages, log: deps.log });
    this.sender = new DeliverySender({ settings, deps, subscriptions, renderer: this.renderer, writer });
    this.tracking = new DeliveryTracking(db, catalog);
    this.digests = new DigestSweep({ db, settings, quiet, writer });
    this.receipts = new ReceiptReader({ db, settings, catalog, channels, subscriptions, log: deps.log });
  }

  private now(): Date {
    return this.deps.clock().date();
  }

  /** Adds definitions. Throws `notify.definition.invalid` and `notify.type.exists`. */
  register(...defs: AnyNotification[]): this {
    for (const def of defs) this.catalog.register(def);
    return this;
  }

  /** Replaces the function that joins the items of a digest into one message. */
  setDigestRenderer(fn: DigestRenderer): this {
    this.renderer.digestRenderer = fn;
    return this;
  }

  /**
   * Requests a notification. It checks the type (`notify.type.unknown`), the payload
   * (`notify.payload.invalid`), the channels of the call (`notify.channels.invalid`) and the
   * recipients (`notify.recipient.invalid`), and dispatches one `notify.route` job in `opts.tx`, so
   * the notification exists only when the caller's transaction commits. Returns the request id, or
   * null for no recipients.
   */
  async notify<P>(type: string | NotificationDefinition<P>, payload: P, recipients: RecipientInput[], opts: NotifyOptions = {}): Promise<string | null> {
    const def = this.catalog.get(typeof type === 'string' ? type : type.type);
    const parsed = def.schema.safeParse(payload);
    if (!parsed.success) {
      throw new LaunchwrightError('notify.payload.invalid', `The payload of notification "${def.type}" fails its schema: ${parsed.error.message}`, {
        cause: parsed.error,
        context: { type: def.type },
      });
    }
    const { channels } = opts;
    const unknown = channels?.find((c) => !Object.hasOwn(def.channels, c));
    if (channels !== undefined && (channels.length === 0 || unknown !== undefined)) {
      throw new LaunchwrightError('notify.channels.invalid', unknown === undefined ? `The channel list of notification "${def.type}" is empty.` : `Notification "${def.type}" has no channel "${unknown}".`, {
        context: { type: def.type, ...(unknown !== undefined ? { channel: unknown } : {}) },
      });
    }
    const list = normalizeRecipients(recipients);
    if (list.length === 0) return null;
    const requestId = uuidv7();
    await this.deps
      .queue()
      .dispatch(routeJob, { requestId, type: def.type, payload, recipients: list, ...(channels !== undefined ? { channels } : {}) }, { tenantId: opts.tenantId ?? null, ...(opts.tx ? { tx: opts.tx } : {}) });
    return requestId;
  }

  /**
   * Routes one request of `notify()`. A second run of the same request adds no row. An unknown type
   * or a payload that fails its schema throws `PermanentJobError`, so the job goes to `dead`.
   */
  route(request: RouteRequest, tenantId: string | null, now = this.now()): Promise<RouteResult> {
    return this.router.route(request, tenantId, now);
  }

  /**
   * Sends one delivery row. `seq` is the job number of the row. A stale job, a row that is not
   * pending, or a row that is not due yet sends nothing.
   */
  deliver(deliveryId: string, seq: number, now = this.now()): Promise<DeliverOutcome> {
    return this.sender.deliver(deliveryId, seq, now);
  }

  /** `url` with the open mark in the query (`lw_n=<mark>`). A relative URL stays relative. */
  track(url: string, mark: string): string {
    return this.renderer.track(url, mark);
  }

  /**
   * The unsubscribe link of a type for a user, or undefined when the type has none, or config
   * `notify.unsubscribe.secret` or `baseUrl` is not set.
   */
  unsubscribeUrl(userId: string, tenantId: string | null, type: string): string | undefined {
    return this.renderer.unsubscribeUrl(userId, tenantId, type);
  }

  /**
   * Turns off every channel of `type` for the user in the tenant: the effect of an unsubscribe
   * link. Gives the channels that changed.
   */
  async unsubscribe(userId: string, tenantId: string | null, type: string): Promise<string[]> {
    const channels = Object.keys(this.catalog.get(type).channels);
    for (const channel of channels) await this.preferences.set(userId, tenantId, type, channel, 'off');
    return channels;
  }

  /**
   * Records the open of the delivery with `mark`, once. Gives false for an unknown mark or a second
   * open. The open report of the client calls it.
   */
  opened(mark: string, at = this.now()): Promise<boolean> {
    return this.tracking.opened(mark, at);
  }

  /** Marks the in-app deliveries of read inbox items opened. The inbox row id is the delivery id. */
  openedInbox(userId: string, ids: string[], at = this.now()): Promise<void> {
    return this.tracking.openedInbox(userId, ids, at);
  }

  /**
   * Records a conversion `event` of a user: the newest sent delivery whose type names this event,
   * sent within the type's `withinHours`, and not yet converted, gets `converted_at`. Gives true
   * when a delivery took it. With `subject`, only a delivery whose `conversion.subject` gave that id
   * can take it.
   */
  convert(userId: string, event: string, at = this.now(), opts: { subject?: string } = {}): Promise<boolean> {
    return this.tracking.convert(userId, event, at, opts);
  }

  /** Sent, opened and converted counts per type, of rows created in `[from, to)`, in one tenant or all. */
  rates(opts: { tenantId?: string; from: Date; to: Date }): Promise<TypeRates[]> {
    return this.tracking.rates(opts);
  }

  /** Sent, opened, converted and failed counts over every type, of rows created in `[from, to)`, in one tenant or all. */
  figures(opts: { tenantId?: string; from: Date; to: Date }): Promise<PeriodFigures> {
    return this.tracking.figures(opts);
  }

  /**
   * Deletes the delivery rows that ended (sent, failed or skipped) and are older than `retention.deliveryDays`, the
   * read inbox rows older than `retention.inboxReadDays`, and the digest items of deleted
   * deliveries. A pending row and an unread item stay. Gives the counts.
   */
  prune(now = this.now()): Promise<{ deliveries: number; inbox: number; digestItems: number }> {
    return pruneNotify(this.deps.db(), this.settings.retention, now);
  }

  /** The channels in use whose push service gives receipts. */
  receiptChannels(): string[] {
    return this.receipts.channels();
  }

  /**
   * Reads the push receipts of the messages sent in the last day (job `notify.push_receipts`). A
   * token that the push service reports as gone is deleted, and `notify.address_gone` is written.
   */
  readReceipts(now = this.now()): Promise<ReceiptsRead> {
    return this.receipts.read(now);
  }

  /**
   * Rolls each due group of `mode` (one user, tenant, channel and address) into one digest delivery
   * with at most `digest.maxItems` items. A group inside the user's quiet window waits for a later
   * sweep. Returns the number of digests.
   */
  sweep(mode: 'hourly' | 'daily', now = this.now()): Promise<number> {
    return this.digests.sweep(mode, now);
  }

  /**
   * The boot check. Builds every configured channel and every channel that a definition names.
   * Throws `BootError` that names the key: an unknown channel, a missing driver key, an email channel
   * without the `mail` module, or a definition permission that no module registers.
   */
  checkChannels(): void {
    checkChannels(this.settings, this.catalog, this.deps);
  }
}
