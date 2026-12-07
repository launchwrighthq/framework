// The Measurement Protocol bodies of one server send: per tag, the session of its stream, the
// events that the tag takes, and batches of at most 25 events with one timestamp each.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ConsentState } from '../browser/services/consent.mts';
import type { Ga4Tag } from '../ga4/config.mts';
import { GA4_LIMITS } from '../ga4/services/catalogue.mts';
import { type CookieSource, parseStreamCookie, requestCookie, type StreamSession, streamCookieName } from './ga4-cookies.mts';
import { type MpBody, type MpConsent, type MpEvent, type MpUserProperty, mpBody } from './ga4-wire.mts';

/** One checked event of a send. `atMs` is the event time in Unix milliseconds. */
export interface CheckedEvent {
  name: string;
  params: Record<string, unknown>;
  atMs: number;
}

/** What a body knows about the visitor. */
export interface Ga4Visitor {
  clientId: string;
  userId?: string | undefined;
  userProperties?: Record<string, MpUserProperty> | undefined;
  consent: MpConsent;
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/** One request of a send: the tag it goes to and its body. */
export interface TagBody {
  tag: Ga4Tag;
  body: MpBody;
}

const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;

/** The user properties in the GA4 form. Throws `analytics.ga4.invalid` over 25 properties or for a bad name. */
export function userPropertiesOf(props: Record<string, string | number | boolean> | undefined): Record<string, MpUserProperty> | undefined {
  if (props === undefined) return undefined;
  const names = Object.keys(props);
  if (names.length > GA4_LIMITS.userProperties) {
    throw new LaunchwrightError('analytics.ga4.invalid', `GA4 user_properties: ${names.length} properties; the limit is ${GA4_LIMITS.userProperties}`, {
      context: { field: 'user_properties', count: names.length },
    });
  }
  const bad = names.find((n) => !PROPERTY_NAME.test(n));
  if (bad !== undefined) {
    throw new LaunchwrightError('analytics.ga4.invalid', `GA4 user_properties.${bad}: a name is a letter, then letters, digits and "_", 24 characters at most`, {
      context: { field: `user_properties.${bad}` },
    });
  }
  return Object.fromEntries(names.map((n) => [n, { value: props[n] as string | number | boolean }]));
}

/** The consent field: both ad signals follow the `ads` purpose. */
export function adConsent(state: ConsentState): MpConsent {
  const v = state.ads === 'granted' ? 'GRANTED' : 'DENIED';
  return { ad_user_data: v, ad_personalization: v };
}

/** Runs of events with one timestamp, each of at most 25 events, in the order of `events`. */
export function batches(events: readonly CheckedEvent[]): CheckedEvent[][] {
  const out: CheckedEvent[][] = [];
  for (const e of events) {
    const last = out.at(-1);
    if (last !== undefined && last.length < GA4_LIMITS.eventsPerRequest && last[0]?.atMs === e.atMs) last.push(e);
    else out.push([e]);
  }
  return out;
}

/**
 * The params of an event in a session: `session_id`, and `engagement_time_msec` 1 when the event
 * has none, so GA4 counts the session as active. Without a session, the params stay.
 */
export function sessionParams(params: Record<string, unknown>, session: StreamSession | undefined): Record<string, unknown> {
  if (session === undefined) return params;
  return { ...params, session_id: session.id, engagement_time_msec: params.engagement_time_msec ?? 1 };
}

/** The session of a tag: its `_ga_<stream>` cookie, else `fallback` (the cache session of server mode). */
export function tagSession(tag: Ga4Tag, request: CookieSource | undefined, fallback: StreamSession | undefined): StreamSession | undefined {
  return parseStreamCookie(requestCookie(request, streamCookieName(tag.measurementId))) ?? fallback;
}

/** The bodies of each tag: the events that it takes, in batches. A tag that takes none gets no body. */
export function tagBodies(tags: readonly Ga4Tag[], events: readonly CheckedEvent[], visitor: Ga4Visitor, session: (tag: Ga4Tag) => StreamSession | undefined): TagBody[] {
  const out: TagBody[] = [];
  for (const tag of tags) {
    const own = tag.events === undefined ? events : events.filter((e) => tag.events?.includes(e.name));
    const s = session(tag);
    for (const batch of batches(own)) {
      const mp: MpEvent[] = batch.map((e) => ({ name: e.name, params: sessionParams(e.params, s) }));
      out.push({ tag, body: mpBody({ ...visitor, timestampMicros: (batch[0] as CheckedEvent).atMs * 1000, events: mp }) });
    }
  }
  return out;
}
