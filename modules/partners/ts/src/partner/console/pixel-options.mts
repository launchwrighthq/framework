// The pixel step of the integration wizard: the vendor ids, the access token, the vendor events
// that a map row may name, and the default map of a new integration. The server checks each value
// again; `tests/unit/partner/console/pixel-options.test.mts` holds these lists equal to the drivers.
import type { IntegrationType } from './integrations-data.tsx';

export type PixelKind = Extract<IntegrationType, 'meta' | 'tiktok' | 'google'>;

export const PIXEL_KINDS: readonly PixelKind[] = ['meta', 'tiktok', 'google'];
export const isPixelKind = (t: IntegrationType): t is PixelKind => (PIXEL_KINDS as readonly string[]).includes(t);

/** The key of the page call of the browser pixel. */
export const PAGEVIEW = 'pageview';

export const META_EVENTS = ['PageView', 'ViewContent', 'CompleteRegistration', 'Lead', 'StartTrial', 'Subscribe', 'Purchase', 'InitiateCheckout', 'AddPaymentInfo', 'Contact'] as const;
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
export const GA4_EVENTS = ['page_view', 'select_content', 'sign_up', 'login', 'view_item', 'generate_lead', 'begin_checkout', 'add_payment_info', 'purchase'] as const;

/** The fact kinds of a payment: a row of one is on only with the payments switch of the partner. */
export const PAYMENT_KINDS: readonly string[] = ['user.paid_first', 'user.paid'];

export interface IdField {
  key: string;
  label: string;
  placeholder: string;
  optional: boolean;
}

export interface PixelForm {
  title: string;
  ids: readonly IdField[];
  /** The label of the write-only credential. */
  credential: string;
  /** The row field of the vendor event of a meta or tiktok row. */
  eventField?: 'fbEvent' | 'ttEvent';
  events?: readonly string[];
  vendor: string;
}

export const PIXEL_FORMS: Record<PixelKind, PixelForm> = {
  meta: {
    title: 'Meta Pixel + Conversions API',
    ids: [
      { key: 'pixelId', label: 'Pixel id', placeholder: '15 or 16 digits', optional: false },
      { key: 'testCode', label: 'Test event code (optional)', placeholder: 'TEST12345', optional: true },
    ],
    credential: 'Conversions API access token',
    eventField: 'fbEvent',
    events: META_EVENTS,
    vendor: 'Meta event',
  },
  tiktok: {
    title: 'TikTok Pixel + Events API',
    ids: [
      { key: 'pixelCode', label: 'Pixel code', placeholder: 'C9K3V1Q8T7RMN2PX', optional: false },
      { key: 'testCode', label: 'Test event code (optional)', placeholder: 'TEST12345', optional: true },
    ],
    credential: 'Events API access token',
    eventField: 'ttEvent',
    events: TIKTOK_EVENTS,
    vendor: 'TikTok event',
  },
  google: {
    title: 'Google Ads + GA4',
    ids: [
      { key: 'customerId', label: 'Google Ads customer id', placeholder: '10 digits', optional: true },
      { key: 'loginId', label: 'Manager account id (optional)', placeholder: '10 digits', optional: true },
      { key: 'tagId', label: 'Google tag id (optional)', placeholder: 'AW-11290374', optional: true },
      { key: 'measurementId', label: 'GA4 measurement id', placeholder: 'G-7QK2M9XH4D', optional: true },
    ],
    credential: 'GA4 Measurement Protocol API secret',
    vendor: 'GA4 event',
  },
};

/** One row of an event map, as the server keeps it. */
export type MapRow = { key: string; on: boolean } & Record<string, unknown>;

const META_DEFAULTS: Readonly<Record<string, [string, boolean]>> = {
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
const TIKTOK_DEFAULTS: Readonly<Record<string, [string, boolean]>> = { ...META_DEFAULTS, [PAGEVIEW]: ['Pageview', true], 'link.clicked': ['ClickButton', false] };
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

const isGoal = (key: string): boolean => /^goal\.\d+$/.test(key);

/** The default row of one key: goal 1 on, a later goal off; every Google row off. */
export function defaultRow(type: PixelKind, key: string): MapRow {
  const goal = isGoal(key);
  if (type === 'google') return { key, on: false, actionId: null, label: null, gaEvent: goal ? 'generate_lead' : (GA_DEFAULTS[key] ?? 'select_content') };
  const field = PIXEL_FORMS[type].eventField as string;
  if (goal) return { key, on: key === 'goal.1', [field]: 'Lead' };
  const [event, on] = (type === 'meta' ? META_DEFAULTS : TIKTOK_DEFAULTS)[key] ?? ['ViewContent', false];
  return { key, on, [field]: event };
}

/**
 * The rows of the map: `pageview`, the fact kinds that are not goals, then the goals in ascending
 * order. A stored row keeps its values; a key with no stored row gets its default.
 */
export function mapRows(type: PixelKind, kinds: readonly string[], goals: readonly number[], stored: readonly MapRow[] | null): MapRow[] {
  const numbers = [...new Set(goals)].sort((a, b) => a - b);
  const keys = [PAGEVIEW, ...kinds.filter((k) => !isGoal(k)), ...numbers.map((n) => `goal.${n}`)];
  return keys.map((key) => stored?.find((r) => r.key === key) ?? defaultRow(type, key));
}
