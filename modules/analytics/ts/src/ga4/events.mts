// The GA4 recommended events with typed params. Each schema refuses an unknown param: extend
// one with `.safeExtend({...})` and `defineGa4Event` under the same name to add a custom param.
import '@launchwrighthq/kernel/zod-mode';
import { z } from 'zod';
import { defineGa4Event } from './services/catalogue.mts';

const text = z.string().min(1);
const money = z.number().finite();
/** An ISO 4217 code, such as `USD`. GA4 needs it beside every `value`. */
const currency = z.string().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code such as "USD"');

/** One GA4 ecommerce item. GA4 needs `item_id` or `item_name`. */
export const ga4Item = z
  .strictObject({
    item_id: text.optional(),
    item_name: text.optional(),
    affiliation: text.optional(),
    coupon: text.optional(),
    discount: money.optional(),
    index: z.number().int().min(0).optional(),
    item_brand: text.optional(),
    item_category: text.optional(),
    item_category2: text.optional(),
    item_category3: text.optional(),
    item_category4: text.optional(),
    item_category5: text.optional(),
    item_list_id: text.optional(),
    item_list_name: text.optional(),
    item_variant: text.optional(),
    location_id: text.optional(),
    price: money.optional(),
    quantity: z.number().int().positive().optional(),
    creative_name: text.optional(),
    creative_slot: text.optional(),
    promotion_id: text.optional(),
    promotion_name: text.optional(),
  })
  .refine((item) => item.item_id !== undefined || item.item_name !== undefined, { message: 'needs item_id or item_name', path: ['item_id'] });
export type Ga4Item = z.input<typeof ga4Item>;

const items = z.array(ga4Item).min(1);

/** Refuses a `value` without `currency`, as GA4 drops the revenue of such an event. */
function valueNeedsCurrency(params: { value?: number | undefined; currency?: string | undefined }): boolean {
  return params.value === undefined || params.currency !== undefined;
}
const CURRENCY_RULE = { message: 'is required when value is set', path: ['currency'] };

const commerce = { currency: currency.optional(), value: money.optional() };

export const ga4Events = Object.freeze({
  page_view: defineGa4Event('page_view', z.strictObject({ page_location: text.optional(), page_title: z.string().optional(), page_referrer: z.string().optional() })),
  login: defineGa4Event('login', z.strictObject({ method: text.optional() })),
  sign_up: defineGa4Event('sign_up', z.strictObject({ method: text.optional() })),
  search: defineGa4Event('search', z.strictObject({ search_term: text })),
  share: defineGa4Event('share', z.strictObject({ method: text.optional(), content_type: text.optional(), item_id: text.optional() })),
  select_content: defineGa4Event('select_content', z.strictObject({ content_type: text.optional(), content_id: text.optional() })),
  view_item: defineGa4Event('view_item', z.strictObject({ ...commerce, items }).refine(valueNeedsCurrency, CURRENCY_RULE)),
  add_to_cart: defineGa4Event('add_to_cart', z.strictObject({ ...commerce, items }).refine(valueNeedsCurrency, CURRENCY_RULE)),
  begin_checkout: defineGa4Event('begin_checkout', z.strictObject({ ...commerce, coupon: text.optional(), items }).refine(valueNeedsCurrency, CURRENCY_RULE)),
  add_payment_info: defineGa4Event(
    'add_payment_info',
    z.strictObject({ ...commerce, coupon: text.optional(), payment_type: text.optional(), items }).refine(valueNeedsCurrency, CURRENCY_RULE),
  ),
  purchase: defineGa4Event(
    'purchase',
    z
      .strictObject({ ...commerce, transaction_id: text, coupon: text.optional(), shipping: money.optional(), tax: money.optional(), items })
      .refine(valueNeedsCurrency, CURRENCY_RULE),
  ),
  refund: defineGa4Event(
    'refund',
    z
      .strictObject({ ...commerce, transaction_id: text, coupon: text.optional(), shipping: money.optional(), tax: money.optional(), items: items.optional() })
      .refine(valueNeedsCurrency, CURRENCY_RULE),
  ),
  generate_lead: defineGa4Event('generate_lead', z.strictObject(commerce).refine(valueNeedsCurrency, CURRENCY_RULE)),
  tutorial_begin: defineGa4Event('tutorial_begin', z.strictObject({})),
  tutorial_complete: defineGa4Event('tutorial_complete', z.strictObject({})),
});
export type Ga4RecommendedEvents = typeof ga4Events;

/** The names that web-vitals 6 gives its metrics. */
export const WEB_VITALS_METRICS = Object.freeze(['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const);

/** One field measurement of `analytics.ga4.vitals`, one event per metric. */
export const ga4WebVitals = defineGa4Event(
  'web_vitals',
  z.strictObject({
    metric_name: z.enum(WEB_VITALS_METRICS),
    value: z.number().finite().min(0),
    rating: z.enum(['good', 'needs-improvement', 'poor']),
    metric_id: text,
    navigation_type: text,
  }),
);
