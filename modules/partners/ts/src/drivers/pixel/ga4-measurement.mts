// The GA4 Measurement Protocol: one event per fact to the property of the partner. The API secret
// is the credential of the integration and rides in the address, so the attempt log keeps the
// address with `[redacted]` in its place. A test send goes to `/debug/mp/collect`, which answers
// 200 either way and names the verdict in `validationMessages`.
import { BaseDriver, systemClock } from '@launchwrighthq/kernel';
import { type AnswerJudge, jsonOf, type PixelCall, type PixelDeps, type PixelDriver, type PixelEvent, type PixelOutcome, postEvent, statusKind, unsent, PIXEL_SPEC_VERSION } from './contract.mts';
import { googleSettings } from './google-data-manager.mts';

export const GA4_ORIGIN = 'https://www.google-analytics.com';
/** GA4 refuses an event older than 72 hours. */
export const GA4_MAX_AGE_MS = 72 * 3_600_000;

export const GA4_EVENTS = ['page_view', 'select_content', 'sign_up', 'login', 'view_item', 'generate_lead', 'begin_checkout', 'add_payment_info', 'purchase'] as const;

/** The validation answer of `/debug/mp/collect`: no message is delivered, a message is permanent. */
export const judgeGa4Debug: AnswerJudge = (status, body) => {
  const answer = jsonOf(body) as { validationMessages?: Array<{ validationCode?: unknown }> } | null;
  const first = Array.isArray(answer?.validationMessages) ? answer.validationMessages[0] : undefined;
  const code = typeof first?.validationCode === 'string' ? first.validationCode : 'none';
  const error = `HTTP ${status} ${code} from ${new URL(GA4_ORIGIN).host}`;
  if (status < 200 || status >= 300) return { kind: statusKind(status), error };
  return { kind: first === undefined ? 'delivered' : 'permanent', error };
};

export function ga4Url(measurementId: string, secret: string, opts: { debug: boolean }): string {
  return `${GA4_ORIGIN}/${opts.debug ? 'debug/mp' : 'mp'}/collect?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(secret)}`;
}

/** The request body: the client id of the tag, consent granted, one event. Never the API secret. */
export function ga4Body(vendorEvent: string, clientId: string, e: PixelEvent): Record<string, unknown> {
  const id = e.identity;
  return {
    client_id: clientId,
    user_id: id.externalId,
    timestamp_micros: e.at.getTime() * 1000,
    ...(id.ip !== undefined ? { ip_override: id.ip } : {}),
    ...(id.userAgent !== undefined ? { user_agent: id.userAgent } : {}),
    consent: { ad_user_data: 'GRANTED', ad_personalization: 'GRANTED' },
    events: [{ name: vendorEvent, params: { transaction_id: e.eventId, ...(e.value !== undefined ? { value: e.value.amount, currency: e.value.currency } : {}) } }],
  };
}

export class Ga4MeasurementPixel extends BaseDriver implements PixelDriver {
  readonly host = new URL(GA4_ORIGIN).host;
  readonly field = 'gaEvent';

  constructor(private readonly deps: PixelDeps) {
    super('ga4-measurement', PIXEL_SPEC_VERSION, ['test']);
  }

  async send(call: PixelCall): Promise<PixelOutcome> {
    const settings = googleSettings.parse(call.settings);
    if (settings.measurementId === null || call.credential === null) return unsent('no ga api secret');
    const e = call.event;
    if ((this.deps.clock ?? systemClock).now() - e.at.getTime() > GA4_MAX_AGE_MS) return unsent('too old for ga4');
    const clientId = e.identity.clickIds.ga_client_id;
    if (clientId === undefined) return unsent('no ga client id');
    const body = ga4Body(call.vendorEvent, clientId, e);
    return postEvent(this.deps, {
      supplier: 'Google Analytics',
      url: ga4Url(settings.measurementId, call.credential, { debug: e.test }),
      shownUrl: ga4Url(settings.measurementId, '[redacted]', { debug: e.test }),
      json: body,
      shown: body,
      ...(e.test ? { judge: judgeGa4Debug } : {}),
    });
  }
}
