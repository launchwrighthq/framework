import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { checkEvent, compact, hashed, networkName, normalEmail, phoneE164, postPixel, sha256 } from '../../services/pixel-wire.mts';
import { type AdPixelDriver, PIXEL_SPEC_VERSION, type PixelEvent, type PixelRequest, type PixelResult } from './contract.mts';

/** Config of the `google` driver (GA4 Measurement Protocol). */
export const googleConfig = z.strictObject({
  /** The web stream measurement id, for example `G-ABC123XYZ9`. */
  measurementId: z.string().regex(/^G-[A-Z0-9]{4,16}$/, 'must be a GA4 measurement id such as G-ABC123'),
  /** The Measurement Protocol API secret of the stream. Google takes it only in the URL query. */
  apiSecret: z.string().min(1),
  /** Event names: `{ purchase: 'purchase' }`. A name without an entry goes as it is. */
  names: z.record(z.string(), z.string().min(1)).default({}),
  endpoint: z.url().default('https://www.google-analytics.com'),
});
export type GoogleConfig = z.infer<typeof googleConfig>;

/** A GA4 event name: a letter, then letters, digits and `_`, 40 characters at most. */
const GA4_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * GA4 Measurement Protocol: `POST <endpoint>/mp/collect?measurement_id=..&api_secret=..`.
 * `client_id` is the `clientId` of the user, or `lw.<16 hex of SHA-256(externalId)>` when the
 * browser gave none. `user_id` and `user_data` hold SHA-256 values only. Google has no event id
 * dedupe, so the event id goes in the params as `event_id`, and as `transaction_id` for an event
 * with a value.
 */
export class GooglePixelDriver extends BaseDriver implements AdPixelDriver {
  readonly config: GoogleConfig;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('google', PIXEL_SPEC_VERSION, ['user-data']);
    this.config = googleConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  prepare(e: PixelEvent): PixelRequest {
    checkEvent(this.name, e);
    const c = this.config;
    const u = e.user;
    const name = networkName(c.names, e.name);
    if (!GA4_NAME.test(name)) {
      throw new LaunchwrightError('analytics.pixel.invalid', `The google pixel cannot send event "${name}": a GA4 name is a letter, then letters, digits and _, 40 at most.`, {
        context: { driver: this.name, field: 'name' },
      });
    }
    const clientId = u.clientId ?? (u.externalId !== undefined ? `lw.${sha256(u.externalId).slice(0, 16)}` : undefined);
    if (clientId === undefined) {
      throw new LaunchwrightError('analytics.pixel.invalid', 'The google pixel needs "user.clientId" or "user.externalId" for the GA4 client_id.', {
        context: { driver: this.name, field: 'user.clientId' },
      });
    }
    const em = hashed(normalEmail(u.email));
    const ph = hashed(phoneE164(u.phone));
    const userData = compact({ sha256_email_address: em ? [em] : undefined, sha256_phone_number: ph ? [ph] : undefined });
    const params = compact({
      ...e.properties,
      event_id: e.eventId,
      transaction_id: e.value !== undefined ? e.eventId : undefined,
      value: e.value,
      currency: e.currency,
      page_location: e.sourceUrl,
      gclid: u.clickId,
    });
    const body = compact({
      client_id: clientId,
      user_id: hashed(u.externalId),
      timestamp_micros: e.at.getTime() * 1000,
      ip_override: u.ip,
      user_agent: u.userAgent,
      user_data: Object.keys(userData).length > 0 ? userData : undefined,
      events: [{ name, params }],
    });
    const url = new URL('/mp/collect', c.endpoint);
    url.searchParams.set('measurement_id', c.measurementId);
    url.searchParams.set('api_secret', c.apiSecret);
    return { method: 'POST', url: url.toString(), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  async send(e: PixelEvent): Promise<PixelResult> {
    return postPixel(this.fetch, this.name, e.eventId, this.prepare(e));
  }
}
