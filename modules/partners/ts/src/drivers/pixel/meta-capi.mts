// The Meta Conversions API: one server event per fact to the pixel of the partner. The access
// token rides in the body, never in the address, and the attempt log shows it as `[redacted]`.
// `user_data` holds the hashed user id, the browser ids `fbp` and `fbc`, the device and the hashed
// country and email when the identity has them, and nothing else.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type PixelCall, type PixelDeps, type PixelDriver, type PixelEvent, type PixelOutcome, postEvent, sha256, unsent, PIXEL_SPEC_VERSION } from './contract.mts';

export const META_ORIGIN = 'https://graph.facebook.com';
/** The Graph API version this driver speaks. A project pins another with the `version` option. */
export const META_GRAPH_VERSION = 'v21.0';

/** The vendor ids of a Meta integration. */
export const metaSettings = z.strictObject({
  pixelId: z.string().regex(/^\d{15,16}$/),
  /** The code of the Test Events screen. Set: every event goes there. */
  testCode: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().default(null),
});
export type MetaSettings = z.infer<typeof metaSettings>;

/** The standard events that a map row may name. */
export const META_EVENTS = ['PageView', 'ViewContent', 'CompleteRegistration', 'Lead', 'StartTrial', 'Subscribe', 'Purchase', 'InitiateCheckout', 'AddPaymentInfo', 'Contact'] as const;

/** The `user_data` of one event: only the allowed keys. */
export function metaUserData(e: PixelEvent): Record<string, string> {
  const id = e.identity;
  return {
    external_id: id.externalId,
    ...(id.emailHash !== undefined ? { em: id.emailHash } : {}),
    ...(id.clickIds.fbp !== undefined ? { fbp: id.clickIds.fbp } : {}),
    ...(id.clickIds.fbc !== undefined ? { fbc: id.clickIds.fbc } : {}),
    ...(id.userAgent !== undefined ? { client_user_agent: id.userAgent } : {}),
    ...(id.ip !== undefined ? { client_ip_address: id.ip } : {}),
    ...(id.country !== undefined ? { country: sha256(id.country.toLowerCase()) } : {}),
  };
}

/** The event of the request body. */
export function metaEvent(vendorEvent: string, e: PixelEvent): Record<string, unknown> {
  const custom = {
    ...(e.value !== undefined ? { value: e.value.amount, currency: e.value.currency } : {}),
    ...(e.contentIds !== undefined && e.contentIds.length > 0 ? { content_ids: [...e.contentIds], content_type: 'product' } : {}),
  };
  return {
    event_name: vendorEvent,
    event_time: Math.floor(e.at.getTime() / 1000),
    event_id: e.eventId,
    action_source: 'website',
    ...(e.sourceUrl !== undefined ? { event_source_url: e.sourceUrl } : {}),
    user_data: metaUserData(e),
    ...(Object.keys(custom).length > 0 ? { custom_data: custom } : {}),
  };
}

export class MetaCapiPixel extends BaseDriver implements PixelDriver {
  readonly host = new URL(META_ORIGIN).host;
  readonly field = 'fbEvent';

  constructor(
    private readonly deps: PixelDeps,
    private readonly opts: { version?: string } = {},
  ) {
    super('meta-capi', PIXEL_SPEC_VERSION, ['test']);
  }

  async send(call: PixelCall): Promise<PixelOutcome> {
    const settings = metaSettings.parse(call.settings);
    if (call.credential === null) return unsent('no access token');
    const base = { data: [metaEvent(call.vendorEvent, call.event)], ...(settings.testCode !== null ? { test_event_code: settings.testCode } : {}) };
    return postEvent(this.deps, {
      supplier: 'Meta',
      url: `${META_ORIGIN}/${this.opts.version ?? META_GRAPH_VERSION}/${settings.pixelId}/events`,
      json: { ...base, access_token: call.credential },
      shown: { ...base, access_token: '[redacted]' },
    });
  }
}
