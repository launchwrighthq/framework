import { BaseDriver, z } from '@launchwrighthq/kernel';
import {
  type BodyJudge,
  checkEvent,
  compact,
  hashed,
  networkName,
  normalEmail,
  phoneE164,
  postPixel,
  unixSeconds,
} from '../../services/pixel-wire.mts';
import { type AdPixelDriver, PIXEL_SPEC_VERSION, type PixelEvent, type PixelRequest, type PixelResult } from './contract.mts';

/** Config of the `tiktok` driver (TikTok Events API). */
export const tiktokConfig = z.strictObject({
  /** The pixel code from TikTok Events Manager. */
  pixelCode: z.string().regex(/^[A-Z0-9]{10,40}$/, 'must be the TikTok pixel code'),
  /** The Events API access token. It goes only into the `Access-Token` header. */
  accessToken: z.string().min(1),
  apiVersion: z.string().regex(/^v\d+\.\d+$/).default('v1.3'),
  /** A code from Events Manager. While it is set, events go to the Test Events screen only. */
  testCode: z.string().min(1).optional(),
  /** Event names: `{ purchase: 'CompletePayment' }`. A name without an entry goes as it is. */
  names: z.record(z.string(), z.string().min(1)).default({}),
  endpoint: z.url().default('https://business-api.tiktok.com'),
});
export type TiktokConfig = z.infer<typeof tiktokConfig>;

/** TikTok return codes: 0 is OK, 40100 is too many requests, 50000 and above is a fault of TikTok. */
const OK = 0;
const RATE_LIMITED = 40100;
const SERVER_FAULT = 50000;

/** TikTok answers 200 for most errors. The `code` of the body decides. */
export const judgeTiktok: BodyJudge = (text) => {
  let code: unknown;
  let message: unknown;
  try {
    const parsed = JSON.parse(text ?? '') as { code?: unknown; message?: unknown };
    code = parsed.code;
    message = parsed.message;
  } catch {
    // A 2xx answer that is not JSON has no code. It is not a delivery, and a retry will not fix it.
    return { ok: false, retry: false, reason: 'answer is not JSON' };
  }
  if (code === OK) return { ok: true, retry: false };
  const reason = `code ${typeof code === 'number' ? code : 'none'}${typeof message === 'string' ? ` ${message.slice(0, 100)}` : ''}`;
  const retry = code === RATE_LIMITED || (typeof code === 'number' && code >= SERVER_FAULT);
  return { ok: false, retry, reason };
};

/**
 * TikTok Events API: `POST <endpoint>/open_api/<apiVersion>/event/track/` with the token in the
 * `Access-Token` header. `user` holds the SHA-256 of the email (trimmed, lower case), of the phone
 * (E.164) and of the external id. `event_id` is the dedupe key that the browser pixel sends too.
 */
export class TiktokPixelDriver extends BaseDriver implements AdPixelDriver {
  readonly config: TiktokConfig;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('tiktok', PIXEL_SPEC_VERSION, ['test-events', 'user-data']);
    this.config = tiktokConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  prepare(e: PixelEvent): PixelRequest {
    checkEvent(this.name, e);
    const c = this.config;
    const u = e.user;
    const user = compact({
      email: hashed(normalEmail(u.email)),
      phone: hashed(phoneE164(u.phone)),
      external_id: hashed(u.externalId),
      ttclid: u.clickId,
      ttp: u.browserId,
      ip: u.ip,
      user_agent: u.userAgent,
    });
    const properties = compact({ value: e.value, currency: e.currency, ...e.properties });
    const event = compact({
      event: networkName(c.names, e.name),
      event_time: unixSeconds(e.at),
      event_id: e.eventId,
      user,
      properties: Object.keys(properties).length > 0 ? properties : undefined,
      page: e.sourceUrl !== undefined ? { url: e.sourceUrl } : undefined,
    });
    return {
      method: 'POST',
      url: `${c.endpoint.replace(/\/+$/, '')}/open_api/${c.apiVersion}/event/track/`,
      headers: { 'content-type': 'application/json', 'Access-Token': c.accessToken },
      body: JSON.stringify(compact({ event_source: 'web', event_source_id: c.pixelCode, test_event_code: c.testCode, data: [event] })),
    };
  }

  async send(e: PixelEvent): Promise<PixelResult> {
    return postPixel(this.fetch, this.name, e.eventId, this.prepare(e), judgeTiktok);
  }
}
