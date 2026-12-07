// The GA4 Measurement Protocol wire: the request body and the address of one request. The
// AdPixel driver `google` and the `ga4` drivers build their requests here.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { GA4_LIMITS } from '../ga4/services/catalogue.mts';
import { compact } from './pixel-wire.mts';

/** One event of a Measurement Protocol request. */
export interface MpEvent {
  name: string;
  params: Record<string, unknown>;
}

/** A user property as GA4 takes it: `{ value }`. */
export interface MpUserProperty {
  value: string | number | boolean;
}

/** The consent field of a request. GA4 reads the two ad signals. */
export interface MpConsent {
  ad_user_data: 'GRANTED' | 'DENIED';
  ad_personalization: 'GRANTED' | 'DENIED';
}

/** The JSON body of one Measurement Protocol request. */
export interface MpBody {
  client_id: string;
  user_id?: string;
  timestamp_micros?: number;
  user_properties?: Record<string, MpUserProperty>;
  consent?: MpConsent;
  ip_override?: string;
  user_agent?: string;
  user_data?: Record<string, unknown>;
  events: MpEvent[];
}

/** The parts of a body. An undefined part stays out of the JSON. */
export interface MpBodyParts {
  clientId: string;
  userId?: string | undefined;
  timestampMicros?: number | undefined;
  userProperties?: Record<string, MpUserProperty> | undefined;
  consent?: MpConsent | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
  userData?: Record<string, unknown> | undefined;
  events: MpEvent[];
}

/** The body of one request, with its keys in one fixed order. */
export function mpBody(p: MpBodyParts): MpBody {
  const userData = p.userData !== undefined && Object.keys(p.userData).length > 0 ? p.userData : undefined;
  const props = p.userProperties !== undefined && Object.keys(p.userProperties).length > 0 ? p.userProperties : undefined;
  return compact({
    client_id: p.clientId,
    user_id: p.userId,
    timestamp_micros: p.timestampMicros,
    user_properties: props,
    consent: p.consent,
    ip_override: p.ip,
    user_agent: p.userAgent,
    user_data: userData,
    events: p.events,
  }) as MpBody;
}

/** The path of the collect endpoint, and of the validation endpoint that sends nothing to reports. */
export const MP_COLLECT_PATH = '/mp/collect';
export const MP_DEBUG_PATH = '/debug/mp/collect';

/**
 * The address of one request. Google takes the API secret only in the query, so this address
 * never goes into a log line or an error. `safeUrl` of the kernel strips the query.
 */
export function mpUrl(endpoint: string, measurementId: string, apiSecret: string, path: string = MP_COLLECT_PATH): string {
  const url = new URL(path, endpoint);
  url.searchParams.set('measurement_id', measurementId);
  url.searchParams.set('api_secret', apiSecret);
  return url.toString();
}

const STREAM_ID = /^G-[A-Z0-9]+$/;

function invalid(field: string, message: string): LaunchwrightError {
  return new LaunchwrightError('analytics.ga4.invalid', `GA4 ${field}: ${message}`, { context: { field } });
}

/** Throws `analytics.ga4.invalid` with the field for a request that GA4 cannot take. */
export function checkMpRequest(measurementId: string, apiSecret: string, body: MpBody): void {
  if (typeof measurementId !== 'string' || !STREAM_ID.test(measurementId)) throw invalid('measurementId', 'must be a GA4 stream id "G-..."');
  if (typeof apiSecret !== 'string' || apiSecret === '') throw invalid('apiSecret', 'is required');
  if (typeof body?.client_id !== 'string' || body.client_id === '') throw invalid('client_id', 'is required');
  const events = body.events;
  if (!Array.isArray(events) || events.length === 0) throw invalid('events', 'needs one event or more');
  if (events.length > GA4_LIMITS.eventsPerRequest) throw invalid('events', `${events.length} events; the limit of one request is ${GA4_LIMITS.eventsPerRequest}`);
}
