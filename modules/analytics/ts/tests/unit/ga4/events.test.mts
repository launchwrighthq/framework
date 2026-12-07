import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { checkGa4Params, ga4Events, ga4Registry, ga4WebVitals } from '../../../src/ga4/index.mts';

const RECOMMENDED = [
  'page_view',
  'login',
  'sign_up',
  'search',
  'share',
  'select_content',
  'view_item',
  'add_to_cart',
  'begin_checkout',
  'add_payment_info',
  'purchase',
  'refund',
  'generate_lead',
  'tutorial_begin',
  'tutorial_complete',
];

function fieldOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    if (error instanceof LaunchwrightError) return error.context.field;
    throw error;
  }
  return undefined;
}

describe('ga4Events', () => {
  it('holds the fifteen GA4 recommended events under their names', () => {
    expect(Object.keys(ga4Events)).toEqual(RECOMMENDED);
    expect(Object.values(ga4Events).map((e) => e.name)).toEqual(RECOMMENDED);
  });

  it('registers each recommended event for strict mode', () => {
    for (const name of RECOMMENDED) expect(ga4Registry.get(name)?.name).toBe(name);
  });

  it('accepts a purchase with items and a currency', () => {
    const purchase = { transaction_id: 'T-1', currency: 'EUR', value: 9.99, items: [{ item_id: 'pro', price: 9.99, quantity: 1 }] };
    expect(checkGa4Params(ga4Events.purchase, purchase)).toEqual(purchase);
  });

  it('refuses a value without a currency', () => {
    expect(fieldOf(() => checkGa4Params(ga4Events.purchase, { transaction_id: 'T-1', value: 5, items: [{ item_id: 'pro' }] }))).toBe('params.currency');
  });

  it('refuses an item without an id or a name', () => {
    expect(fieldOf(() => checkGa4Params(ga4Events.add_to_cart, { items: [{ price: 2 }] }))).toBe('params.items.0.item_id');
  });

  it('refuses a param that the event does not define', () => {
    expect(fieldOf(() => checkGa4Params(ga4Events.login, { method: 'telegram', plan: 'pro' }))).toBe('params');
  });

  it('refuses a search without a search term', () => {
    expect(fieldOf(() => checkGa4Params(ga4Events.search, {}))).toBe('params.search_term');
  });

  it('gives a recommended event another via through with', () => {
    const purchase = ga4Events.purchase.with({ via: 'server' });
    expect([purchase.name, purchase.via, purchase.schema]).toEqual(['purchase', 'server', ga4Events.purchase.schema]);
  });
});

describe('ga4WebVitals', () => {
  it('accepts one web vitals metric with its rating', () => {
    const lcp = { metric_name: 'LCP', value: 1820, rating: 'good', metric_id: 'v5-1-2', navigation_type: 'navigate' };
    expect(checkGa4Params('web_vitals', lcp, { strict: true })).toEqual(lcp);
    expect(ga4WebVitals.name).toBe('web_vitals');
  });
});
