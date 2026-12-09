import type { Driver } from '@launchwrighthq/kernel';

/** The version of the AdPixelDriver interface. A breaking change bumps it. */
export const PIXEL_SPEC_VERSION = '1';

/**
 * Optional abilities of an ad pixel driver.
 * - `test-events`: a `testCode` in the driver config sends events to the test screen of the network.
 * - `user-data`: the driver sends hashed email and phone, so the network can match the user.
 */
export type PixelCapability = 'test-events' | 'user-data';

/**
 * What a server event knows about the user. The driver hashes `email`, `phone` and `externalId`
 * with SHA-256 before they leave the process. The other values go as they are.
 */
export interface PixelUser {
  /** A plain email. The driver trims it, lowercases it and hashes it. */
  email?: string;
  /** A plain phone number with the country code. The driver keeps the digits and hashes them. */
  phone?: string;
  /** The user id of the project. The driver hashes it. */
  externalId?: string;
  ip?: string;
  userAgent?: string;
  /** Meta: the `_fbc` cookie or the `fbclid` click. TikTok: `ttclid`. Google: `gclid`. */
  clickId?: string;
  /** Meta: the `_fbp` cookie. TikTok: the `_ttp` cookie. */
  browserId?: string;
  /** Google: the GA4 client id of the browser tag (`_ga` cookie). */
  clientId?: string;
}

/** One server event for an ad network. */
export interface PixelEvent {
  /**
   * The id that the browser pixel sends for the same event. The network keeps one of the two.
   * 1 to 100 characters.
   */
  eventId: string;
  /** The event name. The `names` map of the driver config turns it into the network name. */
  name: string;
  at: Date;
  user: PixelUser;
  /** The page of the event. */
  sourceUrl?: string;
  /** A money value in major units, for example 9.99. */
  value?: number;
  /** ISO 4217, for example `EUR`. Required with `value`. */
  currency?: string | undefined;
  /** More event parameters, sent as the network takes them (`custom_data`, `properties`, `params`). */
  properties?: Record<string, unknown>;
}

/** The HTTP request a driver sends for one event. `prepare()` gives it without sending it. */
export interface PixelRequest {
  method: 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * The outcome of one send. A driver never throws for an answer of the network.
 * - `ok`: the network took the event.
 * - `retry`: a later send can succeed (no answer, 429, 5xx, or a rate-limit code).
 * - `skipped`: the manager did not send, because this driver already took the event id.
 */
export interface PixelResult {
  driver: string;
  eventId: string;
  ok: boolean;
  retry: boolean;
  status: number | null;
  /** The status and a short reason. It never holds a token or a secret. */
  error?: string;
  skipped?: 'duplicate';
}

/** An ad network's server event API. */
export interface AdPixelDriver extends Driver {
  /**
   * The request for one event, with the user values hashed. Throws
   * `LaunchwrightError('analytics.pixel.invalid')` for an event that the driver cannot send.
   */
  prepare(event: PixelEvent): PixelRequest;
  /** Sends one event. Throws only for an invalid event, like `prepare`. */
  send(event: PixelEvent): Promise<PixelResult>;
}
