// Device addresses of the subscription channels (webpush, expo).
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { pushSubscription, type PushSubscriptionJson } from '../drivers/channel/webpush.mts';
import { type SubscriptionPayload, subscriptionRemoved, subscriptionSaved } from '../events.mts';
import { subscriptions } from '../schema.mts';

export interface Subscription {
  id: string;
  /** Null for a visitor's row. */
  userId: string | null;
  visitorId: string | null;
  deviceId: string | null;
  tenantId: string | null;
  channel: string;
  /** The address that the channel gets: the subscription JSON (webpush) or the token (expo). */
  address: string;
  createdAt: Date;
  lastSentAt: Date | null;
}

type Row = typeof subscriptions.$inferSelect;

/** The delivery address of a row: webpush gets the subscription JSON with its keys. */
function addressOf(row: Pick<Row, 'channel' | 'address' | 'keys'>): string {
  return row.channel === 'webpush' ? JSON.stringify({ endpoint: row.address, keys: row.keys ?? {} }) : row.address;
}

/** The row key of a delivery address: the endpoint of a webpush subscription JSON, else the address. */
export function subscriptionKey(channel: string, address: string): string {
  if (channel !== 'webpush') return address;
  const parsed = pushSubscription.safeParse(safeJson(address));
  return parsed.success ? parsed.data.endpoint : address;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch (cause) {
    // An address that is not JSON is a plain endpoint, not a push subscription.
    if (!(cause instanceof SyntaxError)) throw cause;
    return undefined;
  }
}

/** Who owns a subscription: a signed-in user, or a visitor before sign-in. */
export type SubscriptionOwner = { userId: string } | { visitorId: string };

export interface SubscribeOptions {
  tenantId?: string | null;
  userAgent?: string;
  /** The `auth` device that subscribes. Forgetting the device drops the row. */
  deviceId?: string | null;
  /**
   * The visitor of the request of a signed-in user. A row of this visitor moves to the user, as
   * the fold hook does at sign-in. A row of any other owner stays.
   */
  adoptVisitorId?: string;
  /**
   * The `auth` device of the session that asks, from the server (never from the request body). A
   * row of another owner on this device moves to the caller: the browser is the same.
   */
  provenDeviceId?: string;
}

/**
 * The rows of `notify_subscriptions`. A device has one row per channel and address. A second
 * `subscribe` of the same address refreshes the keys, the user agent and the device, and moves the
 * row to the caller, only when the caller holds the row or proves that it has the browser:
 * - the caller owns the row, or the row is the visitor row of the caller's own visitor;
 * - or the request presents the same webpush keys (`p256dh` and `auth`) as the row;
 * - or the session device of the caller (`provenDeviceId`) is the device of the row.
 * Any other caller gets `notify.subscription.taken` and nothing changes, so a caller who knows only
 * the push endpoint of another user cannot take over that user's notifications. The tenant of a
 * row never changes: a match in another tenant is `taken` too.
 */
export class Subscriptions {
  constructor(
    private readonly db: () => Db,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  private async removed(rows: Row[], tx: Db): Promise<void> {
    for (const row of rows) await this.events()?.emit(subscriptionRemoved, payloadOf(row), { tx });
  }

  /**
   * Adds or moves a device. `webpush` takes the browser `PushSubscription` (object or JSON); `expo`
   * takes the Expo push token. Throws `notify.subscription.invalid`.
   */
  async subscribe(userId: string, channel: string, device: string | PushSubscriptionJson, opts: SubscribeOptions = {}): Promise<Subscription> {
    return this.subscribeAs({ userId }, channel, device, opts);
  }

  /** Adds or moves a device of a visitor before sign-in. The fold hook moves it to the user at sign-in. */
  async subscribeVisitor(visitorId: string, channel: string, device: string | PushSubscriptionJson, opts: SubscribeOptions = {}): Promise<Subscription> {
    return this.subscribeAs({ visitorId }, channel, device, opts);
  }

  /**
   * Adds a device of `owner`, or refreshes the row that `owner` holds for the address. Throws
   * `notify.subscription.invalid` for a bad address and `notify.subscription.taken` for an address
   * of another owner.
   */
  async subscribeAs(owner: SubscriptionOwner, channel: string, device: string | PushSubscriptionJson, opts: SubscribeOptions & WriteOptions = {}): Promise<Subscription> {
    if (opts.tx) return withTx(this, opts.tx).subscribeAs(owner, channel, device, { ...opts, tx: undefined });
    let address: string;
    let keys: Record<string, string> | null = null;
    if (channel === 'webpush') {
      const parsed = pushSubscription.safeParse(typeof device === 'string' ? safeJson(device) : device);
      if (!parsed.success) {
        throw new LaunchwrightError('notify.subscription.invalid', 'A webpush subscription needs an https endpoint and the keys p256dh and auth.', {
          cause: parsed.error,
          context: { channel },
        });
      }
      address = parsed.data.endpoint;
      keys = parsed.data.keys;
    } else {
      if (typeof device !== 'string' || device === '' || device.length > 512) {
        throw new LaunchwrightError('notify.subscription.invalid', `A ${channel} subscription is a token of 1 to 512 characters.`, { context: { channel } });
      }
      address = device;
    }
    const who = 'userId' in owner ? { userId: owner.userId, visitorId: null } : { userId: null, visitorId: owner.visitorId };
    const values = { ...who, deviceId: opts.deviceId ?? null, tenantId: opts.tenantId ?? null, channel, address, keys, userAgent: opts.userAgent ?? null };
    // The existing row belongs to this owner, or to the visitor that this user is.
    const owned =
      'userId' in owner
        ? opts.adoptVisitorId !== undefined
          ? sql`(${subscriptions.userId} = ${owner.userId} or (${subscriptions.userId} is null and ${subscriptions.visitorId} = ${opts.adoptVisitorId}))`
          : sql`${subscriptions.userId} = ${owner.userId}`
        : sql`(${subscriptions.userId} is null and ${subscriptions.visitorId} = ${owner.visitorId})`;
    // Proof of the browser: the same push keys, or the same session device.
    const keysMatch = keys !== null ? sql`${subscriptions.keys} = ${JSON.stringify(keys)}::jsonb` : sql`false`;
    const deviceMatch = opts.provenDeviceId !== undefined ? sql`${subscriptions.deviceId} = ${opts.provenDeviceId}` : sql`false`;
    const mine = sql`(${owned}) or ((${keysMatch} or ${deviceMatch}) and ${subscriptions.tenantId} is not distinct from ${values.tenantId})`;
    const [row] = await this.db()
      .insert(subscriptions)
      .values(values)
      .onConflictDoUpdate({
        target: [subscriptions.channel, subscriptions.address],
        set: { ...who, deviceId: sql`coalesce(excluded.device_id, ${subscriptions.deviceId})`, keys, userAgent: values.userAgent },
        setWhere: mine,
      })
      .returning();
    if (row === undefined) {
      throw new LaunchwrightError('notify.subscription.taken', `This ${channel} address belongs to another user.`, { context: { channel } });
    }
    await this.events()?.emit(subscriptionSaved, payloadOf(row), { tx: this.db() });
    return toSubscription(row);
  }

  /**
   * Deletes a device of `owner` by its delivery address or its row key. A row of another owner
   * stays. Returns true when a row went.
   */
  async unsubscribeOwned(owner: SubscriptionOwner, channel: string, address: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).unsubscribeOwned(owner, channel, address);
    const mine = 'userId' in owner ? eq(subscriptions.userId, owner.userId) : eq(subscriptions.visitorId, owner.visitorId);
    const gone = await this.db()
      .delete(subscriptions)
      .where(and(eq(subscriptions.channel, channel), eq(subscriptions.address, subscriptionKey(channel, address)), mine))
      .returning();
    await this.removed(gone, this.db());
    return gone.length > 0;
  }

  /** Deletes a device by its delivery address or its row key. Returns true when a row went. */
  async unsubscribe(channel: string, address: string, db: Db = this.db()): Promise<boolean> {
    const gone = await db
      .delete(subscriptions)
      .where(and(eq(subscriptions.channel, channel), eq(subscriptions.address, subscriptionKey(channel, address))))
      .returning();
    await this.removed(gone, db);
    return gone.length > 0;
  }

  /**
   * Deletes the rows of a user on one device: the user signed out there, so the next user of the
   * browser gets none of the user's messages. Returns the count.
   */
  async dropDevice(userId: string, deviceId: string, db: Db = this.db()): Promise<number> {
    const gone = await db
      .delete(subscriptions)
      .where(and(eq(subscriptions.userId, userId), eq(subscriptions.deviceId, deviceId)))
      .returning();
    await this.removed(gone, db);
    return gone.length;
  }

  /** The devices of a user, on one channel or on all. */
  async list(userId: string, channel?: string): Promise<Subscription[]> {
    const where = channel ? and(eq(subscriptions.userId, userId), eq(subscriptions.channel, channel)) : eq(subscriptions.userId, userId);
    return (await this.db().select().from(subscriptions).where(where)).map(toSubscription);
  }

  /** The delivery addresses of some users on some channels: user id to channel to addresses. */
  async addresses(db: Db, userIds: string[], channels: string[]): Promise<Map<string, Record<string, string[]>>> {
    const out = new Map<string, Record<string, string[]>>();
    if (userIds.length === 0 || channels.length === 0) return out;
    const rows = await db
      .select()
      .from(subscriptions)
      .where(and(inArray(subscriptions.userId, userIds), inArray(subscriptions.channel, channels)));
    for (const r of rows) {
      if (r.userId === null) continue;
      const byChannel = out.get(r.userId) ?? {};
      (byChannel[r.channel] ??= []).push(addressOf(r));
      out.set(r.userId, byChannel);
    }
    return out;
  }

  /** Stamps `last_sent_at` after a send that worked. */
  async touch(channel: string, address: string, at: Date, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).touch(channel, address, at);
    await this.db()
      .update(subscriptions)
      .set({ lastSentAt: at })
      .where(and(eq(subscriptions.channel, channel), eq(subscriptions.address, subscriptionKey(channel, address))));
  }
}

function payloadOf(r: Row): SubscriptionPayload {
  return { subscriptionId: r.id, userId: r.userId, visitorId: r.visitorId, tenantId: r.tenantId, channel: r.channel };
}

function toSubscription(r: Row): Subscription {
  return {
    id: r.id,
    userId: r.userId,
    visitorId: r.visitorId,
    deviceId: r.deviceId,
    tenantId: r.tenantId,
    channel: r.channel,
    address: addressOf(r),
    createdAt: r.createdAt,
    lastSentAt: r.lastSentAt,
  };
}
