// The pixel types of an integration: Meta, TikTok, and Google Ads with GA4. Each type gives its
// vendor ids, its event map rows and its drivers of the kind `partners.pixel`. This file checks the
// settings of a write, builds the server event of a fact, and joins the outcomes of the drivers of
// one type into the outcome of one attempt.
import { z } from '@launchwrighthq/kernel';
import type { PixelCall, PixelDriver, PixelEvent, PixelIdentity, PixelOutcome } from '../drivers/pixel/contract.mts';
import { sha256 } from '../drivers/pixel/contract.mts';
import { GA4_EVENTS } from '../drivers/pixel/ga4-measurement.mts';
import { googleSettings } from '../drivers/pixel/google-data-manager.mts';
import { META_EVENTS, metaSettings } from '../drivers/pixel/meta-capi.mts';
import { TIKTOK_EVENTS, tiktokSettings } from '../drivers/pixel/tiktok-events.mts';
import type { FactRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { defaultRows, type MapRow, PAGEVIEW, type RawMapRow, type RowShape } from './event-map.mts';

export const PIXEL_TYPES = ['meta', 'tiktok', 'google'] as const;
export type PixelType = (typeof PIXEL_TYPES)[number];
export const isPixelType = (type: string): type is PixelType => (PIXEL_TYPES as readonly string[]).includes(type);

/** The fact kinds of a payment, a started checkout included: its payload holds the amount. A payment kind leaves only for a partner with the payments switch. */
export const PAYMENT_KINDS: readonly string[] = ['checkout.started', 'user.paid_first', 'user.paid', 'user.refunded'];

/** The drivers of each vendor, bound with their fetch and clock. */
export interface PixelDrivers {
  meta: PixelDriver;
  tiktok: PixelDriver;
  googleAds: PixelDriver;
  ga4: PixelDriver;
}

export interface PixelTypeDef {
  readonly type: PixelType;
  /** The row field of the vendor event, and the events that the vendor takes in it. */
  readonly eventField: 'fbEvent' | 'ttEvent' | 'gaEvent';
  readonly events: readonly string[];
  readonly settings: z.ZodType<Record<string, unknown>>;
  /** `required`: no send without it. `optional`: a driver that needs it closes its half. */
  readonly credential: 'required' | 'optional';
  readonly rows: RowShape<MapRow>;
  readonly drivers: readonly PixelDriver[];
}

type EnumDefaults = Readonly<Record<string, [string, boolean]>>;

/** A map with one vendor event per row, from a list of the events that the vendor takes. */
function enumRows(field: string, events: readonly string[], defaults: EnumDefaults, other: string, goal: string, accepts: (key: string, event: string) => boolean): RowShape<MapRow> {
  const row = (key: string, event: string, on: boolean): MapRow => ({ key, on, [field]: event }) as MapRow;
  return {
    fixed: (key) => {
      const [event, on] = defaults[key] ?? [other, false];
      return row(key, event, on);
    },
    goalRow: (key, opts) => row(key, goal, opts.on),
    read: (key, raw) => {
      const event = raw[field];
      const foreign = Object.keys(raw).some((k) => k !== 'key' && k !== 'on' && k !== field);
      if (typeof event !== 'string' || foreign || !events.includes(event) || !accepts(key, event)) return null;
      return row(key, event, raw.on);
    },
  };
}

const META_DEFAULTS: EnumDefaults = {
  [PAGEVIEW]: ['PageView', true],
  'link.clicked': ['PageView', false],
  'bot.started': ['Contact', false],
  'user.registered': ['CompleteRegistration', true],
  'user.returning': ['ViewContent', false],
  'content.started_first': ['ViewContent', true],
  'content.completed': ['ViewContent', false],
  'checkout.started': ['InitiateCheckout', true],
  'user.paid_first': ['Purchase', true],
  'user.paid': ['Subscribe', true],
};

const TIKTOK_DEFAULTS: EnumDefaults = { ...META_DEFAULTS, [PAGEVIEW]: ['Pageview', true], 'link.clicked': ['ClickButton', false] };

const GA_DEFAULTS: Readonly<Record<string, string>> = {
  [PAGEVIEW]: 'page_view',
  'link.clicked': 'select_content',
  'bot.started': 'select_content',
  'user.registered': 'sign_up',
  'user.returning': 'view_item',
  'content.started_first': 'view_item',
  'content.completed': 'view_item',
  'checkout.started': 'begin_checkout',
  'user.paid_first': 'purchase',
  'user.paid': 'purchase',
};

const ACTION_ID = /^\d{1,20}$/;
const LABEL = /^[A-Za-z0-9_-]{1,64}$/;
const blank = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : typeof v === 'string' ? v : '\u0000');

/** Google rows: an Ads conversion action and label, and a GA4 event. Every default row is off. */
const GOOGLE_ROWS: RowShape<MapRow> = {
  fixed: (key) => ({ key, on: false, actionId: null, label: null, gaEvent: GA_DEFAULTS[key] ?? 'select_content' }) as MapRow,
  goalRow: (key) => ({ key, on: false, actionId: null, label: null, gaEvent: 'generate_lead' }) as MapRow,
  read: (key, raw) => {
    if (Object.keys(raw).some((k) => !['key', 'on', 'actionId', 'label', 'gaEvent'].includes(k))) return null;
    const actionId = blank(raw.actionId);
    const label = blank(raw.label);
    const gaEvent = blank(raw.gaEvent);
    if ((actionId !== null && !ACTION_ID.test(actionId)) || (label !== null && !LABEL.test(label))) return null;
    if (gaEvent !== null && (!(GA4_EVENTS as readonly string[]).includes(gaEvent) || (key === PAGEVIEW) !== (gaEvent === 'page_view'))) return null;
    if (key === PAGEVIEW && (actionId !== null || label !== null)) return null;
    if (raw.on && actionId === null && gaEvent === null) return null;
    return { key, on: raw.on, actionId, label, gaEvent } as MapRow;
  },
};

/** The pixel types with their drivers. */
export function pixelTypes(d: PixelDrivers): Record<PixelType, PixelTypeDef> {
  return {
    meta: { type: 'meta', eventField: 'fbEvent', events: META_EVENTS, settings: metaSettings, credential: 'required', rows: enumRows('fbEvent', META_EVENTS, META_DEFAULTS, 'ViewContent', 'Lead', () => true), drivers: [d.meta] },
    tiktok: {
      type: 'tiktok',
      eventField: 'ttEvent',
      events: TIKTOK_EVENTS,
      settings: tiktokSettings,
      credential: 'required',
      rows: enumRows('ttEvent', TIKTOK_EVENTS, TIKTOK_DEFAULTS, 'ViewContent', 'Lead', (key, event) => (key === PAGEVIEW) === (event === 'Pageview')),
      drivers: [d.tiktok],
    },
    google: { type: 'google', eventField: 'gaEvent', events: GA4_EVENTS, settings: googleSettings, credential: 'optional', rows: GOOGLE_ROWS, drivers: [d.googleAds, d.ga4] },
  };
}

/** The vendor ids of a write, merged over the stored ones. A bad id is 400 `partners.integration.settings`. */
export function checkSettings(def: PixelTypeDef, input: Record<string, unknown> | undefined, current: Record<string, unknown> | null): Record<string, unknown> {
  const parsed = def.settings.safeParse({ ...(current ?? {}), ...(input ?? {}) });
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.map(String).join('.') ?? '(root)';
  throw partnerError(400, 'partners.integration.settings', `The ${def.type} setting ${field} is not valid.`, { type: def.type, field });
}

/** What a product adds to the identity of a user, such as the browser ids it keeps. */
export type IdentitySource = (fact: FactRow) => Promise<Partial<PixelIdentity>>;

const CLICK_NAMES = ['ttclid', 'ttp', 'fbp', 'fbc', 'gclid', 'gbraid', 'wbraid', 'ga_client_id'] as const;

/** The identity of a fact from what the fact holds: the hashed user id and the click ids of the arrival. */
export function factIdentity(fact: FactRow, params: Readonly<Record<string, string>>): PixelIdentity {
  const clickIds: Record<string, string> = {};
  for (const name of CLICK_NAMES) if (typeof params[name] === 'string' && params[name] !== '') clickIds[name] = params[name];
  const fbclid = params.fbclid;
  if (clickIds.fbc === undefined && typeof fbclid === 'string' && fbclid !== '') clickIds.fbc = `fb.1.${fact.createdAt.getTime()}.${fbclid}`;
  return { externalId: sha256(fact.userId ?? `visitor:${fact.subject}`), clickIds };
}

const fractionDigits = (currency: string): number => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** The server event of a fact. A payment carries its value in major units. */
export function pixelEvent(fact: FactRow, key: string, identity: PixelIdentity, opts: { sourceUrl?: string; test?: boolean } = {}): PixelEvent {
  const p = fact.payload;
  const minor = typeof p.amountMinor === 'number' ? p.amountMinor : null;
  const currency = typeof p.currency === 'string' ? p.currency : null;
  const value = minor !== null && currency !== null && PAYMENT_KINDS.includes(fact.kind) ? { amount: minor / 10 ** fractionDigits(currency), currency } : undefined;
  const content = fact.kind.startsWith('content.') && fact.subject !== '' ? [fact.subject] : undefined;
  return {
    key,
    eventId: fact.id,
    at: fact.createdAt,
    identity,
    test: opts.test === true,
    ...(opts.sourceUrl !== undefined ? { sourceUrl: opts.sourceUrl } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(content !== undefined ? { contentIds: content } : {}),
  };
}

/** One driver call: the driver, and the vendor event of its row field, or null when the row sends nothing to it. */
function callsOf(def: PixelTypeDef, row: MapRow): Array<{ driver: PixelDriver; vendorEvent: string }> {
  return def.drivers.flatMap((driver) => {
    const value = (row as unknown as Record<string, unknown>)[driver.field];
    return typeof value === 'string' && value !== '' ? [{ driver, vendorEvent: value }] : [];
  });
}

/**
 * Sends one event through each driver of the type that its row names, one after another, and
 * joins the outcomes: a retry first, then a failure with an answer, then a delivery. When every
 * driver sent nothing, the outcome is closed with their reasons.
 */
export async function sendPixel(def: PixelTypeDef, base: Omit<PixelCall, 'vendorEvent'>, row: MapRow): Promise<PixelOutcome> {
  const calls = callsOf(def, row);
  if (calls.length === 0) return { kind: 'permanent', status: null, error: 'kind withdrawn', tookMs: 0, closedReason: 'kind withdrawn' };
  const outs: Array<{ name: string; out: PixelOutcome }> = [];
  for (const c of calls) outs.push({ name: c.driver.name, out: await c.driver.send({ ...base, vendorEvent: c.vendorEvent }) });
  const pick =
    outs.find((o) => o.out.kind === 'retry') ??
    outs.find((o) => o.out.kind === 'permanent' && o.out.closedReason === undefined) ??
    outs.find((o) => o.out.kind === 'delivered');
  if (pick === undefined) {
    const reasons = outs.map((o) => (o.out.kind === 'permanent' ? (o.out.closedReason ?? o.out.error) : ''));
    return { kind: 'permanent', status: null, error: reasons.join('; '), tookMs: 0, closedReason: reasons[0] ?? 'kind withdrawn' };
  }
  if (outs.length === 1) return pick.out;
  const request = Object.fromEntries(outs.map((o) => [o.name, o.out.request ?? null]));
  const tookMs = outs.reduce((n, o) => n + o.out.tookMs, 0);
  return { ...pick.out, request, tookMs } as PixelOutcome;
}

/** What the pixel step of the wizard offers for one type: the vendor events and the default map. */
export interface PixelOptions {
  eventField: PixelTypeDef['eventField'];
  events: string[];
  /** The default row of `pageview`, of each fact kind and of each goal of `goals`. */
  defaults: MapRow[];
}

/** The pixel step options of each type for the fact kinds of the app and the live goals of the partner. */
export function pixelOptions(types: Record<PixelType, PixelTypeDef>, kinds: readonly string[], goals: readonly number[]): Record<PixelType, PixelOptions> {
  const one = (def: PixelTypeDef): PixelOptions => ({ eventField: def.eventField, events: [...def.events], defaults: defaultRows(def.rows, kinds, goals) });
  return { meta: one(types.meta), tiktok: one(types.tiktok), google: one(types.google) };
}

/** Reads the stored rows of an integration. */
export const storedRows = (settings: Record<string, unknown>): MapRow[] => (Array.isArray(settings.events) ? (settings.events as MapRow[]) : []);

/** Splits the input of a write into the vendor ids and the event map rows. */
export function splitInput(input: Record<string, unknown> | undefined): { ids: Record<string, unknown> | undefined; rows: RawMapRow[] | undefined } {
  if (input === undefined) return { ids: undefined, rows: undefined };
  const { events, ...ids } = input;
  return { ids, rows: Array.isArray(events) ? (events as RawMapRow[]) : undefined };
}
