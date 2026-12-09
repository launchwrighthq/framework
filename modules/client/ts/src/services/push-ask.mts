// The push ask: the rule of when to ask for Web Push, and the ask itself. The server says when a
// user may be asked; the client checks what the browser allows and the cool-off after a "not now".
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import type { FetchFn } from './fetch.mts';
import { isIos } from './install.mts';
import { isStandalone } from './platform.mts';
import { type PushOptions, subscribePush } from './pwa.mts';

/** The `notify` route that stores a Web Push subscription. */
export const NOTIFY_PUSH_PATH = '/v1/notifications/push-subscriptions';
/** The `localStorage` key of the last "not now". */
export const PUSH_DISMISSED_KEY = 'lw.push.dismissedAt';
/** The cool-off after a "not now": 14 days. */
export const PUSH_COOLOFF_MS = 14 * 24 * 60 * 60 * 1000;

export interface PushAskOptions {
  /** The VAPID public key, base64url (config `client.push.vapidPublicKey`). */
  vapidPublicKey: string;
  /** Default `NOTIFY_PUSH_PATH`. */
  path?: string;
  baseUrl?: string;
  fetch?: FetchFn;
  clock?: Clock;
  /** The cool-off after a "not now". Pass `pushCooloffMs` of the client settings (config `client.push.cooloffMs`). Default `PUSH_COOLOFF_MS`. */
  cooloffMs?: number;
  /** The browser parts. Tests pass their own. */
  env?: PushAskEnv;
}

export interface PushAskEnv {
  /** `Notification.permission`, or undefined without the Notification API. */
  permission: NotificationPermission | undefined;
  ios: boolean;
  standalone: boolean;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** The objects of `subscribePush`. */
  push?: PushOptions['env'];
}

export interface PushAsk {
  /**
   * True when the screen may draw the ask: the server allows it (`serverAllows`), the permission
   * is not answered yet, iOS runs as the installed app (Web Push reaches only that), and the last
   * "not now" is older than the cool-off.
   */
  shouldAsk(serverAllows: boolean): boolean;
  /** Subscribes and posts the subscription to the notify route. See `subscribePush` for the errors. */
  accept(): Promise<PushSubscriptionJSON>;
  /** Records a "not now", which starts the cool-off. */
  dismiss(): void;
}

function browserEnv(): PushAskEnv {
  const g = globalThis as unknown as { Notification?: { permission: NotificationPermission } };
  return {
    permission: g.Notification?.permission,
    ios: isIos(),
    standalone: isStandalone(globalThis),
    ...(typeof localStorage === 'undefined' ? {} : { storage: localStorage }),
  };
}

/** The push ask over the `notify` route `POST /v1/notifications/push-subscriptions`. */
export function pushAsk(opts: PushAskOptions): PushAsk {
  const env = opts.env ?? browserEnv();
  const clock = opts.clock ?? systemClock;
  const cooloff = opts.cooloffMs ?? PUSH_COOLOFF_MS;
  const dismissedAt = (): number | undefined => {
    let raw: string | null | undefined;
    try {
      raw = env.storage?.getItem(PUSH_DISMISSED_KEY);
    } catch (err) {
      if (err instanceof DOMException) return undefined;
      throw err;
    }
    const n = raw === null || raw === undefined ? Number.NaN : Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    shouldAsk(serverAllows) {
      if (!serverAllows || env.permission !== 'default') return false;
      if (env.ios && !env.standalone) return false;
      const at = dismissedAt();
      return at === undefined || clock.now() - at >= cooloff;
    },
    accept() {
      return subscribePush({
        vapidPublicKey: opts.vapidPublicKey,
        path: opts.path ?? NOTIFY_PUSH_PATH,
        ...(opts.baseUrl !== undefined ? { baseUrl: opts.baseUrl } : {}),
        ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
        ...(env.push !== undefined ? { env: env.push } : {}),
      });
    },
    dismiss() {
      try {
        env.storage?.setItem(PUSH_DISMISSED_KEY, String(clock.now()));
      } catch (err) {
        // A private window refuses the write; the ask comes back on the next visit.
        if (!(err instanceof DOMException)) throw err;
      }
    },
  };
}
