// The TikTok Events API: one web event per fact to the pixel of the partner. The access token
// rides in the `Access-Token` header, never in the address or the body. TikTok answers 200 with a
// `code` in the body: 0 is delivered, 40100 and 50000 or more retry, any other code is permanent.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type AnswerJudge, jsonOf, type PixelCall, type PixelDeps, type PixelDriver, type PixelEvent, type PixelOutcome, postEvent, statusKind, unsent, PIXEL_SPEC_VERSION } from './contract.mts';

export const TIKTOK_ORIGIN = 'https://business-api.tiktok.com';
/** The Business API version this driver speaks. */
export const TIKTOK_API_VERSION = 'v1.3';

/** The vendor ids of a TikTok integration. */
export const tiktokSettings = z.strictObject({
  pixelCode: z.string().regex(/^[A-Z0-9]{10,32}$/),
  testCode: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().default(null),
});
export type TiktokSettings = z.infer<typeof tiktokSettings>;

export const TIKTOK_EVENTS = [
  'Pageview',
  'ViewContent',
  'ClickButton',
  'CompleteRegistration',
  'Lead',
  'SubmitForm',
  'Contact',
  'StartTrial',
  'InitiateCheckout',
  'AddPaymentInfo',
  'PlaceAnOrder',
  'Purchase',
  'CompletePayment',
  'Subscribe',
] as const;

const OK = 0;
const RATE_LIMITED = 40100;
const SERVER_FAULT = 50000;

/** Reads the `code` of a 2xx answer; any other status by the status rule. */
export const judgeTiktok: AnswerJudge = (status, body) => {
  const answer = jsonOf(body);
  const code = typeof answer === 'object' && answer !== null && typeof (answer as { code?: unknown }).code === 'number' ? (answer as { code: number }).code : null;
  const error = `HTTP ${status} code ${code ?? 'none'} from ${new URL(TIKTOK_ORIGIN).host}`;
  if (status < 200 || status >= 300) return { kind: statusKind(status), error };
  if (code === OK) return { kind: 'delivered', error };
  if (code === RATE_LIMITED || (code !== null && code >= SERVER_FAULT)) return { kind: 'retry', error };
  return { kind: 'permanent', error };
};

/** The `user` of one event: only the allowed keys. */
export function tiktokUser(e: PixelEvent): Record<string, string> {
  const id = e.identity;
  return {
    external_id: id.externalId,
    ...(id.emailHash !== undefined ? { email: id.emailHash } : {}),
    ...(id.clickIds.ttclid !== undefined ? { ttclid: id.clickIds.ttclid } : {}),
    ...(id.clickIds.ttp !== undefined ? { ttp: id.clickIds.ttp } : {}),
    ...(id.userAgent !== undefined ? { user_agent: id.userAgent } : {}),
    ...(id.ip !== undefined ? { ip: id.ip } : {}),
  };
}

export function tiktokBody(settings: TiktokSettings, vendorEvent: string, e: PixelEvent): Record<string, unknown> {
  const properties = {
    ...(e.value !== undefined ? { value: e.value.amount, currency: e.value.currency } : {}),
    ...(e.contentIds !== undefined && e.contentIds.length > 0 ? { content_ids: [...e.contentIds], content_type: 'product' } : {}),
  };
  return {
    event_source: 'web',
    event_source_id: settings.pixelCode,
    ...(settings.testCode !== null ? { test_event_code: settings.testCode } : {}),
    data: [
      {
        event: vendorEvent,
        event_time: Math.floor(e.at.getTime() / 1000),
        event_id: e.eventId,
        user: tiktokUser(e),
        ...(Object.keys(properties).length > 0 ? { properties } : {}),
        ...(e.sourceUrl !== undefined ? { page: { url: e.sourceUrl } } : {}),
      },
    ],
  };
}

export class TiktokEventsPixel extends BaseDriver implements PixelDriver {
  readonly host = new URL(TIKTOK_ORIGIN).host;
  readonly field = 'ttEvent';

  constructor(
    private readonly deps: PixelDeps,
    private readonly opts: { version?: string } = {},
  ) {
    super('tiktok-events', PIXEL_SPEC_VERSION, ['test']);
  }

  async send(call: PixelCall): Promise<PixelOutcome> {
    const settings = tiktokSettings.parse(call.settings);
    if (call.credential === null) return unsent('no access token');
    const body = tiktokBody(settings, call.vendorEvent, call.event);
    return postEvent(this.deps, {
      supplier: 'TikTok',
      url: `${TIKTOK_ORIGIN}/open_api/${this.opts.version ?? TIKTOK_API_VERSION}/event/track/`,
      headers: { 'Access-Token': call.credential },
      json: body,
      shown: body,
      judge: judgeTiktok,
    });
  }
}
