import { BaseDriver, z } from '@launchwrighthq/kernel';
import {
  checkEvent,
  compact,
  hashed,
  networkName,
  normalEmail,
  phoneDigits,
  postPixel,
  unixSeconds,
} from '../../services/pixel-wire.mts';
import { type AdPixelDriver, PIXEL_SPEC_VERSION, type PixelEvent, type PixelRequest, type PixelResult } from './contract.mts';

/** Config of the `meta-capi` driver (Meta Conversions API). */
export const metaCapiConfig = z.strictObject({
  /** The pixel (dataset) id. */
  pixelId: z.string().regex(/^\d{5,20}$/, 'must be the numeric pixel id'),
  /** A system user access token. It goes only into the request body, never into the URL or a log. */
  accessToken: z.string().min(1),
  /** The Graph API version. */
  apiVersion: z.string().regex(/^v\d+\.\d+$/).default('v21.0'),
  /** A code from Events Manager. While it is set, events go to the Test Events screen only. */
  testCode: z.string().min(1).optional(),
  /** `website`, `app`, `email`, `chat`, `system_generated` and so on. */
  actionSource: z.string().min(1).default('website'),
  /** Event names: `{ purchase: 'Purchase' }`. A name without an entry goes as it is. */
  names: z.record(z.string(), z.string().min(1)).default({}),
  endpoint: z.url().default('https://graph.facebook.com'),
});
export type MetaCapiConfig = z.infer<typeof metaCapiConfig>;

/**
 * Meta Conversions API: `POST <endpoint>/<apiVersion>/<pixelId>/events`. `user_data` holds the
 * SHA-256 of the email (trimmed, lower case), of the phone (digits only) and of the external id.
 * `event_id` is the dedupe key that the browser pixel sends too.
 */
export class MetaCapiPixelDriver extends BaseDriver implements AdPixelDriver {
  readonly config: MetaCapiConfig;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('meta-capi', PIXEL_SPEC_VERSION, ['test-events', 'user-data']);
    this.config = metaCapiConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  prepare(e: PixelEvent): PixelRequest {
    checkEvent(this.name, e);
    const c = this.config;
    const u = e.user;
    const em = hashed(normalEmail(u.email));
    const ph = hashed(phoneDigits(u.phone));
    const ext = hashed(u.externalId);
    const userData = compact({
      em: em ? [em] : undefined,
      ph: ph ? [ph] : undefined,
      external_id: ext ? [ext] : undefined,
      client_ip_address: u.ip,
      client_user_agent: u.userAgent,
      fbc: u.clickId,
      fbp: u.browserId,
    });
    const customData = compact({ value: e.value, currency: e.currency, ...e.properties });
    const event = compact({
      event_name: networkName(c.names, e.name),
      event_time: unixSeconds(e.at),
      event_id: e.eventId,
      action_source: c.actionSource,
      event_source_url: e.sourceUrl,
      user_data: userData,
      custom_data: Object.keys(customData).length > 0 ? customData : undefined,
    });
    return {
      method: 'POST',
      url: `${c.endpoint.replace(/\/+$/, '')}/${c.apiVersion}/${encodeURIComponent(c.pixelId)}/events`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(compact({ data: [event], access_token: c.accessToken, test_event_code: c.testCode })),
    };
  }

  async send(e: PixelEvent): Promise<PixelResult> {
    return postPixel(this.fetch, this.name, e.eventId, this.prepare(e));
  }
}
