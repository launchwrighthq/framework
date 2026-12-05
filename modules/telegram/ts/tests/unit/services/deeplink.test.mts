// The startapp-first deep link and the referral payload parser.
import { describe, expect, it } from 'vitest';
import { parseReferral, referralPayload, startappLink } from '../../../src/services/deeplink.mts';

describe('startappLink', () => {
  it('builds a startapp link with the app short name', () => {
    expect(startappLink({ bot: '@brand_bot', app: 'shop', payload: 'ref-abc' })).toBe('https://t.me/brand_bot/shop?startapp=ref-abc');
  });

  it('builds a startapp link for the main mini app', () => {
    expect(startappLink({ bot: 'brand_bot', payload: 'spring2026' })).toBe('https://t.me/brand_bot?startapp=spring2026');
  });

  it('refuses a payload with a character outside the startapp set', () => {
    expect(() => startappLink({ bot: 'brand_bot', payload: 'has space' })).toThrow('startapp payload');
  });
});

describe('referralPayload', () => {
  it('joins the source and the code into one payload', () => {
    expect(referralPayload({ source: 'web', code: 'ada' })).toBe('web_ada');
  });
});

describe('parseReferral', () => {
  it('parses the source and the code from a referral payload', () => {
    expect(parseReferral('web_ada')).toEqual({ source: 'web', code: 'ada' });
  });

  it('returns undefined for a payload that is not two segments', () => {
    expect(parseReferral('plain')).toBeUndefined();
  });
});
