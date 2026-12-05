// The consent store in jsdom: defaults, a stored choice, subscribers and the Google signals.
import { afterEach, describe, expect, it } from 'vitest';
import { createConsentStore, googleConsent } from '../../../../src/browser/index.mts';

afterEach(() => localStorage.clear());

describe('createConsentStore', () => {
  it('starts unset and keeps a choice in localStorage for the next page', () => {
    const first = createConsentStore();
    expect(first.get()).toEqual({ analytics: 'unset', ads: 'unset' });
    first.set({ analytics: 'granted' });
    expect(first.allowed('analytics')).toBe(true);
    expect(first.allowed('ads')).toBe(false);
    expect(createConsentStore().get()).toEqual({ analytics: 'granted', ads: 'unset' });
  });

  it('tells subscribers once per change and runs whenGranted at the granting change', () => {
    const store = createConsentStore({ storage: null });
    const seen: string[] = [];
    store.subscribe((s) => seen.push(`${s.analytics}/${s.ads}`));
    let granted = 0;
    store.whenGranted('ads', () => granted++);
    store.set({ analytics: 'denied' });
    store.set({ analytics: 'denied' });
    store.set({ ads: 'granted' });
    store.set({ ads: 'denied' });
    store.set({ ads: 'granted' });
    expect(seen).toEqual(['denied/unset', 'denied/granted', 'denied/denied', 'denied/granted']);
    expect(granted).toBe(1);
  });

  it('goes back to the defaults on reset and ignores a stored value it cannot read', () => {
    localStorage.setItem('lw.consent', '{broken');
    const store = createConsentStore({ defaults: { analytics: 'granted' } });
    expect(store.get()).toEqual({ analytics: 'granted', ads: 'unset' });
    store.set({ analytics: 'denied' });
    store.reset();
    expect(store.get().analytics).toBe('granted');
    expect(localStorage.getItem('lw.consent')).toBeNull();
  });
});

describe('googleConsent', () => {
  it('maps analytics to analytics_storage and ads to the three ad signals', () => {
    expect(googleConsent({ analytics: 'granted', ads: 'unset' })).toEqual({
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  });
});
