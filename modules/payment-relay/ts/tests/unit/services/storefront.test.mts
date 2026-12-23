import { describe, expect, it } from 'vitest';
import { checkoutAttributes } from '../../../src/services/browser.mts';
import { storefrontResponse } from '../../../src/services/storefront.mts';

const origin = 'https://store.example.test';
const action = origin + '/checkout/5d8a5169-6324-443f-8daf-992961be2734.' + 'a'.repeat(64);
const plan = { key: 'plan', title: 'Basic', minor: '12345678901234567', currency: 'USD', billing: { kind: 'one_time' } } as const;
const product = { key: 'sample', title: '<title>', plans: [plan] };
const base = { displayName: 'Sample & Store', origin, action, product, plan };

describe('checkoutAttributes', () => {
  it('uses a signed form with no opener or referrer', () => {
    expect(checkoutAttributes(action, origin)).toEqual({ action, method: 'post', target: '_blank', rel: 'noopener noreferrer' });
  });
  it('keeps the app origin on a cross-origin form', () => {
    expect(checkoutAttributes(action, origin, 'https://app.example.test')).toEqual({ action, method: 'post', target: '_blank', rel: 'noopener' });
  });
  it.each([action + '?q=1', action + '#extra', action.replace(origin, origin + '.test'), action.replace('checkout', 'other/../checkout'), action.slice(1)])('refuses an unsafe action %s', (url) => {
    expect(() => checkoutAttributes(url, origin)).toThrow('Invalid checkout action');
  });
});

describe('storefrontResponse', () => {
  it('renders the translated billing period and consent together', async () => {
    const recurring = { ...plan, billing: { kind: 'recurring', unit: 'day', count: 30 } } as const;
    const labels = { days: 'tous les {count} jours', renewal: 'Votre forfait se renouvelle {period}.' };
    const response = storefrontResponse({ ...base, plan: recurring, locale: 'fr', labels, state: 'review' });
    expect(await response.text()).toContain('Votre forfait se renouvelle tous les 30 jours.');
  });
  it('escapes store copy and formats integer minor units exactly', async () => {
    const response = storefrontResponse({ ...base, state: 'listing' });
    const text = await response.text();
    expect(text).toContain('Sample &amp; Store');
    expect(text).toContain('&lt;title&gt;');
    expect(text).toContain('USD 123456789012345.67');
    expect(text).toContain('One-time payment');
    expect(text).not.toContain(action);
  });
  it('keeps unusable links free of order data and destinations', async () => {
    const response = storefrontResponse({ ...base, state: 'invalid', returnUrl: 'https://app.example.test/' });
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const text = await response.text();
    expect(text).toContain('Link unavailable');
    expect(text).not.toContain('USD');
    expect(text).not.toContain('app.example.test');
    expect(text).not.toContain(action);
  });
  it('refuses cross-origin status endpoints before rendering', () => {
    expect(() => storefrontResponse({ ...base, state: 'review', statusUrl: '//other.example.test/status' })).toThrow();
  });
  it('shows only the configured destination on the paid receipt', async () => {
    const response = storefrontResponse({ ...base, state: 'paid', returnUrl: 'https://app.example.test/start' });
    expect(await response.text()).toContain('href="https://app.example.test/start"');
    expect(() => storefrontResponse({ ...base, state: 'paid', returnUrl: 'javascript:alert(1)' })).toThrow();
  });
});
