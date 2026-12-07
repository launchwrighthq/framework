// The consent store in jsdom: defaults, a stored choice, subscribers, the cookie mirror and the
// Google signals.
import { afterEach, describe, expect, it } from 'vitest';
import { CONSENT_COOKIE, createConsentStore, formatConsentCookie, googleConsent } from '../../../../src/browser/index.mts';

afterEach(() => {
  localStorage.clear();
  document.cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0`;
});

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

describe('the lw_consent cookie', () => {
  /** 13 months, in seconds. */
  const maxAge = 395 * 24 * 60 * 60;

  it('mirrors each choice with path, SameSite, Secure and a 13 month age', () => {
    const written: string[] = [];
    const doc = {
      set cookie(value: string) {
        written.push(value);
      },
      get cookie() {
        return '';
      },
    };
    const store = createConsentStore({ storage: null, cookie: { document: doc, secure: true } });
    store.set({ analytics: 'granted' });
    store.set({ ads: 'denied' });
    expect(written).toEqual([
      `${CONSENT_COOKIE}=a:g,d:u; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure`,
      `${CONSENT_COOKIE}=a:g,d:d; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure`,
    ]);
  });

  it('deletes the cookie on reset, so the server applies its default', () => {
    const store = createConsentStore({ storage: null });
    store.set({ analytics: 'denied', ads: 'granted' });
    expect(document.cookie).toContain(`${CONSENT_COOKIE}=${formatConsentCookie({ analytics: 'denied', ads: 'granted' })}`);
    store.reset();
    expect(document.cookie).not.toContain(CONSENT_COOKIE);
  });

  it('writes the cookie at creation from a choice that an earlier page stored', () => {
    localStorage.setItem('lw.consent', JSON.stringify({ analytics: 'granted' }));
    createConsentStore();
    expect(document.cookie).toContain(`${CONSENT_COOKIE}=a:g,d:u`);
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
