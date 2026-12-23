// The notification catalog: one definition per type.
import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import type { Rendered } from '../drivers/channel/contract.mts';
import type { DeliveryMode } from '../schema.mts';

/** What a renderer gets besides the payload. */
export interface RenderContext {
  /** The recipient locale. */
  locale: string;
  userId: string;
  tenantId: string | null;
  /** The channel that the message is for. */
  channel: string;
  /**
   * An ICU message of the `i18n` module in the recipient locale. The namespaces of the definition
   * are loaded first. Without the `i18n` module it throws `notify.i18n.missing`.
   */
  t(key: string, values?: Record<string, unknown>): string;
  /**
   * Adds the open mark of the delivery to a link (`lw_n=<mark>`), so the open beacon of the client
   * records the open. A digest and a render outside a delivery give the link as it is.
   */
  track(url: string): string;
  /** The unsubscribe link of the type, when the type has one and `notify.unsubscribe.secret` is set. */
  unsubscribeUrl?: string;
}

/**
 * Renders a payload for one channel. It has no side effects: it can run again for a retry. Null
 * says that the message no longer applies at send time: nothing goes out and the row ends `skipped`.
 */
export type ChannelRenderer<P> = (payload: P, ctx: RenderContext) => Rendered | null | Promise<Rendered | null>;

export interface NotificationDefinition<P> {
  /** `<module>.<name>` in dotted snake case, for example `billing.invoice_paid`. */
  type: string;
  /**
   * The payload schema. `notify()`, the router and the renderer each parse the payload with it.
   * The payload is stored as JSON between them, so the schema must accept its JSON form: use
   * `z.coerce.date()` for a date.
   */
  schema: z.ZodType<P>;
  /** One renderer per channel. A channel that is absent here is never used for this type. */
  channels: Record<string, ChannelRenderer<P>>;
  /** The mode of a user without a preference row. A channel without an entry is `instant`. */
  defaults: Partial<Record<string, DeliveryMode>>;
  /** False for a type that makes no sense in a digest. Its `hourly` and `daily` modes send at once. */
  digestible: boolean;
  /**
   * The id that the notification is about, for the dedupe key `(type, subject, user, channel)`. It
   * must be the same for a repeat of the same fact: an id from the same transaction as the domain
   * row, never a time or a counter. Absent: no dedupe.
   */
  dedupSubject?: (payload: P) => string;
  /** A permission leaf that each recipient must hold, in the tenant of the notification. */
  permission?: string;
  /** Sends inside a quiet window, for example a sign-in code. Default false. */
  urgent?: boolean;
  /**
   * What a quiet window does to a send of this type: `delay` (the default) waits for the window end,
   * `drop` writes no delivery row, as for a message that is stale by morning.
   */
  quiet?: 'delay' | 'drop';
  /** `i18n` namespaces that the renderers read with `ctx.t`. */
  namespaces?: string[];
  /**
   * `auto`: an automatic type, such as a reminder that no user action sent. It waits for the send
   * window of the reader and obeys the cap across automatic types. `instant` (the default): a type
   * that a user action or a fact sends at once.
   */
  source?: 'auto' | 'instant';
  /** False: an automatic type that neither counts for nor obeys the cap. Default true. */
  cap?: boolean;
  /** False: an automatic type that sends outside the send window too. Default true. */
  sendWindow?: boolean;
  /** The message carries an unsubscribe link (`ctx.unsubscribeUrl`, `List-Unsubscribe`). Default: true for `auto`. */
  unsubscribe?: boolean;
  /**
   * The action that this type asks for, for example `purchase`. `notify.convert(userId, event)`
   * marks the newest sent delivery of such a type within `withinHours` (default 24) converted.
   * `subject` gives the id that the action is about, for `convert(..., { subject })`.
   */
  conversion?: { event: string; withinHours?: number; subject?: (payload: P) => string };
}

/** Any definition, whatever its payload. */
export type AnyNotification = NotificationDefinition<any>;

/** The type of a digest delivery. No definition can use it. */
export const DIGEST_TYPE = 'notify.digest';

const TYPE = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;
const MODES: readonly DeliveryMode[] = ['off', 'instant', 'hourly', 'daily'];

/** True for `off`, `instant`, `hourly` and `daily`. */
export function isMode(v: unknown): v is DeliveryMode {
  return typeof v === 'string' && (MODES as readonly string[]).includes(v);
}

function invalid(def: { type: string }, why: string): never {
  throw new LaunchwrightError('notify.definition.invalid', `Notification "${def.type}": ${why}.`, { context: { type: def.type } });
}

/**
 * Checks a definition and returns it. Throws `notify.definition.invalid` for a bad type name, no
 * channel, a default for a channel without a renderer, or an unknown mode.
 */
export function defineNotification<P>(def: NotificationDefinition<P>): NotificationDefinition<P> {
  if (!TYPE.test(def.type)) invalid(def, 'the type is not <module>.<name> in dotted snake or kebab case');
  if (def.conversion !== undefined && !/^[a-z][a-z0-9_.-]{0,63}$/.test(def.conversion.event)) invalid(def, 'the conversion event is not a lower-case name');
  if (def.type === DIGEST_TYPE) invalid(def, `the type "${DIGEST_TYPE}" is reserved`);
  if (def.quiet !== undefined && def.quiet !== 'delay' && def.quiet !== 'drop') invalid(def, 'quiet is not delay or drop');
  const channels = Object.keys(def.channels);
  if (channels.length === 0) invalid(def, 'it has no channel');
  for (const [channel, mode] of Object.entries(def.defaults)) {
    if (!channels.includes(channel)) invalid(def, `the default for channel "${channel}" has no renderer`);
    if (!isMode(mode)) invalid(def, `the default for channel "${channel}" is not off, instant, hourly or daily`);
  }
  return def;
}

/** The definitions of one app, by type. */
export class NotificationCatalog {
  private readonly defs = new Map<string, AnyNotification>();

  /**
   * Adds a definition. The same object twice is not an error. Another definition with the same type
   * throws `notify.type.exists`.
   */
  register(def: AnyNotification): void {
    defineNotification(def);
    const known = this.defs.get(def.type);
    if (known && known !== def) {
      throw new LaunchwrightError('notify.type.exists', `Two notification definitions use type "${def.type}". Give each its own type.`, {
        context: { type: def.type },
      });
    }
    this.defs.set(def.type, def);
  }

  /** The definition of `type`. Throws `notify.type.unknown`. */
  get(type: string): AnyNotification {
    const def = this.defs.get(type);
    if (!def) throw new LaunchwrightError('notify.type.unknown', `No notification type "${type}" is registered.`, { context: { type } });
    return def;
  }

  has(type: string): boolean {
    return this.defs.has(type);
  }

  all(): AnyNotification[] {
    return [...this.defs.values()];
  }

  /** True for an automatic type. */
  isAuto(def: AnyNotification): boolean {
    return def.source === 'auto';
  }

  /** True when the type carries an unsubscribe link. */
  hasUnsubscribe(def: AnyNotification): boolean {
    return def.unsubscribe ?? def.source === 'auto';
  }

  /** The mode of a channel without a preference row. */
  defaultMode(def: AnyNotification, channel: string): DeliveryMode {
    return def.defaults[channel] ?? 'instant';
  }
}
